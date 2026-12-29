#!/usr/bin/env node
// qa/upgrade-check.mjs: prove that upgrading the MCP server rebuilds an index made by an
// older release, instead of serving the older release's routes.
//
// Usage: node qa/upgrade-check.mjs <oldBundle> <newBundle> <workspace> [<outFile>]
//   <workspace>  a path, or fixture:<name> for a copy of qa/fixtures/<name>
//   <oldBundle>  e.g. an extracted mcp 5.3.0 tarball: <dir>/package/dist/mcp-server.js
//   <newBundle>  the bundle under test (best: the one inside `npm pack` output)
//
// Steps:
//   1. Copy <workspace> twice into a temp dir, leaving out .codeatlas* and node_modules.
//   2. Copy A: index with the old bundle and read every entry point ("old"). Then start the new
//      bundle on the same storage dir and read them again ("upgraded").
//   3. Copy B: index with the new bundle from scratch ("fresh").
// Pass when upgraded == fresh, compared by `METHOD route` and by apiId. "old" vs "fresh" is the
// control: when they are equal this workspace proves nothing, and the check says so.
//
// Each server gets a throwaway HOME, telemetry off, no browser, and qa/egress-preload.cjs. Any
// connection to a non-loopback host fails the check (old releases sent telemetry by default).
// Storage stays at the default relative dir (.codeatlas-sa) inside the copy, because releases
// before F19 nest an absolute --storage-dir inside the workspace.
// Every server is started, used and stopped inside this script; nothing is left running.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveWorkspace } from './fixtures/materialize.mjs';

const [oldBundleArg, newBundleArg, workspaceArg, outFile] = process.argv.slice(2);
if (!oldBundleArg || !newBundleArg || !workspaceArg) {
    console.error('usage: node qa/upgrade-check.mjs <oldBundle> <newBundle> <workspace> [<outFile>]');
    process.exit(2);
}
const OLD = path.resolve(oldBundleArg);
const NEW = path.resolve(newBundleArg);
const WS = path.resolve(resolveWorkspace(workspaceArg));
const PRELOAD = path.join(path.dirname(fileURLToPath(import.meta.url)), 'egress-preload.cjs');
const READY_TIMEOUT_MS = Number(process.env.QA_MCP_READY_MS ?? 240_000);
const CALL_TIMEOUT_MS = Number(process.env.QA_MCP_CALL_MS ?? 60_000);

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qa-upgrade-'));
const SKIP = /(^|[\\/])(\.codeatlas[^\\/]*|node_modules)([\\/]|$)/;
function copyWorkspace(name) {
    const dst = path.join(root, name);
    fs.cpSync(WS, dst, { recursive: true, filter: (p) => !SKIP.test(path.relative(WS, p)) });
    return dst;
}

/** Start `bundle` on `ws`, wait for the index, read every entry point, stop. */
async function readEntrypoints(bundle, ws, label) {
    const home = fs.mkdtempSync(path.join(root, `home-${label}-`));
    const egressLog = path.join(root, `egress-${label}.log`);
    const child = spawn(process.execPath, ['-r', PRELOAD, bundle, ws, '--no-browser'], {
        stdio: ['pipe', 'pipe', 'pipe'],
        env: { ...process.env, HOME: home, EGRESS_LOG: egressLog, CODEATLAS_TELEMETRY: '0', DO_NOT_TRACK: '1' },
    });
    let buf = '';
    let stderr = '';
    const pending = new Map();
    let nextId = 0;
    child.stdout.on('data', (d) => {
        buf += d;
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {
            const line = buf.slice(0, i);
            buf = buf.slice(i + 1);
            let msg;
            try { msg = JSON.parse(line); } catch { continue; }
            const p = pending.get(msg.id);
            if (p) { pending.delete(msg.id); p(msg); }
        }
    });
    child.stderr.on('data', (d) => { stderr += d; });
    // A server that dies (bad bundle path, crash on load) must fail the check at once with
    // its own error, not as a 60 s RPC timeout.
    let exited = null;
    child.once('exit', (code, signal) => {
        exited = `${label}: server exited (code ${code}, signal ${signal}): ${stderr.trim().split('\n').slice(-3).join(' | ')}`;
        for (const [, p] of pending) p({ error: { message: exited } });
        pending.clear();
    });
    const rpc = (method, params = {}) => new Promise((resolve) => {
        if (exited) { resolve({ error: { message: exited } }); return; }
        const id = ++nextId;
        const timer = setTimeout(() => { pending.delete(id); resolve({ error: { message: `timeout after ${CALL_TIMEOUT_MS}ms` } }); }, CALL_TIMEOUT_MS);
        pending.set(id, (m) => { clearTimeout(timer); resolve(m); });
        child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });
    const json = (res) => {
        const text = res?.result?.content?.find?.((c) => c.type === 'text')?.text ?? '';
        try { return JSON.parse(text); } catch { return null; }
    };
    try {
        const init = await rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'codeatlas-qa', version: '1' } });
        if (init.error) throw new Error(`${label}: initialize failed: ${init.error.message}`);
        child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
        const t0 = Date.now();
        let ready = false;
        while (Date.now() - t0 < READY_TIMEOUT_MS) {
            const st = json(await rpc('tools/call', { name: 'get_workspace_status', arguments: {} }));
            const files = st?.fileCount ?? st?.files ?? st?.stats?.files ?? 0;
            const busy = st?.initializing === true || st?.status === 'initializing';
            if (files > 0 && !busy) { ready = true; break; }
            await new Promise((r) => setTimeout(r, 1000));
        }
        if (!ready) throw new Error(`${label}: index not ready after ${READY_TIMEOUT_MS}ms`);
        const items = [];
        let cursor = 0;
        for (let page = 0; page < 1000 && cursor !== null && cursor !== undefined; page++) {
            const r = json(await rpc('tools/call', { name: 'list_entrypoints_paged', arguments: { cursor, limit: 500 } }));
            if (!r) throw new Error(`${label}: list_entrypoints_paged returned no JSON`);
            items.push(...(r.items ?? r.entrypoints ?? []));
            cursor = r.nextCursor;
        }
        return { items, readyMs: Date.now() - t0, stderr };
    } finally {
        child.kill();
        await new Promise((r) => { if (child.exitCode !== null) r(); else child.once('exit', r); });
        const egress = fs.existsSync(egressLog) ? fs.readFileSync(egressLog, 'utf8').trim() : '';
        if (egress) {
            console.error(`${label}: outbound connection attempts:\n${egress}`);
            process.exitCode = 1;
        }
    }
}

const routeKey = (e) => `${String(e.method ?? '').toUpperCase()} ${e.route ?? e.path ?? ''}`;
const idKey = (e) => String(e.apiId ?? e.id ?? '');
function diff(a, b) {
    const sa = new Set(a);
    const sb = new Set(b);
    return { onlyA: [...sa].filter((x) => !sb.has(x)).sort(), onlyB: [...sb].filter((x) => !sa.has(x)).sort() };
}

const a = copyWorkspace('a');
const b = copyWorkspace('b');
const old = await readEntrypoints(OLD, a, 'old');
const upgraded = await readEntrypoints(NEW, a, 'upgraded');
const fresh = await readEntrypoints(NEW, b, 'fresh');

const control = diff(old.items.map(routeKey), fresh.items.map(routeKey));
const routes = diff(upgraded.items.map(routeKey), fresh.items.map(routeKey));
const ids = diff(upgraded.items.map(idKey), fresh.items.map(idKey));
const rebuiltLog = upgraded.stderr.split('\n').find((l) => /built by analyzer/.test(l)) ?? null;
const pass = routes.onlyA.length === 0 && routes.onlyB.length === 0 && ids.onlyA.length === 0 && ids.onlyB.length === 0;
const controlDiffers = control.onlyA.length + control.onlyB.length > 0;

const report = {
    workspace: WS,
    oldBundle: OLD,
    newBundle: NEW,
    counts: { old: old.items.length, upgraded: upgraded.items.length, fresh: fresh.items.length },
    readyMs: { old: old.readyMs, upgraded: upgraded.readyMs, fresh: fresh.readyMs },
    rebuiltLog,
    control: { oldDiffersFromFresh: controlDiffers, onlyOld: control.onlyA, onlyFresh: control.onlyB },
    upgradedVsFresh: { routesOnlyUpgraded: routes.onlyA, routesOnlyFresh: routes.onlyB, idsOnlyUpgraded: ids.onlyA, idsOnlyFresh: ids.onlyB },
    pass,
};
if (outFile) fs.writeFileSync(outFile, JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
if (!controlDiffers) console.error('note: old and fresh agree on this workspace, so it cannot show a stale index');
fs.rmSync(root, { recursive: true, force: true });
if (!pass) process.exitCode = 1;
