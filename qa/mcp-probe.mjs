#!/usr/bin/env node
// qa/mcp-probe.mjs: drive the built MCP server over stdio against real workspaces,
// the way an AI assistant would, and report what works.
//
// Usage: node qa/mcp-probe.mjs <outDir> <workspace> [<workspace> ...]
//   <workspace>: a path, or fixture:<name> for a fresh copy of qa/fixtures/<name>
//   env: QA_MCP_BUNDLE (default mcp-package/dist/mcp-server.js)
//
// Per workspace it spawns a fresh server (throwaway HOME and storage dir, no browser),
// waits for the index, then runs the core agent journey: workspace status → list_repos
// → list_entrypoints_paged → get_entrypoint_pack for a real entry → search_workspace
// → get_function_source → get_impact_analysis → pre_edit_brief → get_health_report
// → query_snapshot. Every call must succeed (no JSON-RPC error, no isError result).
// Writes <outDir>/mcp-report.json and exits 1 on any failure.
//
// Part of the QA harness (ops/decisions.md D-3): "ensure that mcp server is working
// correctly across projects, mono repo etc."

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolveWorkspace } from './fixtures/materialize.mjs';

const [outDir, ...workspaces] = process.argv.slice(2);
if (!outDir || workspaces.length === 0) {
    console.error('usage: node qa/mcp-probe.mjs <outDir> <workspace> [<workspace> ...]');
    process.exit(2);
}
const BUNDLE = path.resolve(process.env.QA_MCP_BUNDLE ?? 'mcp-package/dist/mcp-server.js');
const READY_TIMEOUT_MS = Number(process.env.QA_MCP_READY_MS ?? 240_000);
const CALL_TIMEOUT_MS = Number(process.env.QA_MCP_CALL_MS ?? 60_000);

function startServer(workspace) {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'qa-mcp-home-'));
    const child = spawn(process.execPath, [BUNDLE, workspace, '--no-browser', '--storage-dir', path.join(home, 'store')], {
        stdio: ['pipe', 'pipe', 'pipe'],
        env: { ...process.env, HOME: home, CODEATLAS_TELEMETRY: '0', DO_NOT_TRACK: '1' },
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
    child.stderr.on('data', (d) => { stderr = (stderr + d).slice(-20_000); });
    const rpc = (method, params = {}) => new Promise((resolve) => {
        const id = ++nextId;
        const timer = setTimeout(() => { pending.delete(id); resolve({ error: { message: `timeout after ${CALL_TIMEOUT_MS}ms` } }); }, CALL_TIMEOUT_MS);
        pending.set(id, (m) => { clearTimeout(timer); resolve(m); });
        child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });
    const notify = (method) => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method }) + '\n');
    return { child, rpc, notify, stderr: () => stderr };
}

/** Text of the first content block; parsed as JSON when possible. */
function payloadOf(res) {
    const text = res?.result?.content?.find?.((c) => c.type === 'text')?.text ?? '';
    try { return { text, json: JSON.parse(text) }; } catch { return { text, json: null }; }
}

async function probe(workspace) {
    const ws = path.resolve(workspace);
    const s = startServer(ws);
    const calls = [];
    const call = async (name, args = {}) => {
        const t0 = Date.now();
        const res = await s.rpc('tools/call', { name, arguments: args });
        const ms = Date.now() - t0;
        const { text, json } = payloadOf(res);
        const ok = !res.error && res.result?.isError !== true;
        calls.push({ tool: name, args, ok, ms, error: res.error?.message ?? (ok ? undefined : text.slice(0, 300)), bytes: text.length });
        return { ok, text, json };
    };

    const init = await s.rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'codeatlas-qa', version: '1' } });
    s.notify('notifications/initialized');
    if (init.error) {
        s.child.kill();
        return { workspace: ws, fatal: `initialize failed: ${init.error.message}`, calls };
    }

    // Wait for the index: poll get_workspace_status until it reports files.
    const tReady = Date.now();
    let status = null;
    while (Date.now() - tReady < READY_TIMEOUT_MS) {
        const r = await s.rpc('tools/call', { name: 'get_workspace_status', arguments: {} });
        status = payloadOf(r).json;
        const files = status?.fileCount ?? status?.files ?? status?.stats?.files ?? 0;
        const busy = status?.initializing === true || status?.status === 'initializing';
        if (files > 0 && !busy) break;
        await new Promise((r2) => setTimeout(r2, 1000));
    }
    const readyMs = Date.now() - tReady;

    await call('get_workspace_status');
    const repos = await call('list_repos');
    // F28: in a multi-repo workspace every detected repo must have its own index,
    // reachable by repoId. A repo with no files is the old bug (the primary repo
    // indexed everything, the others stayed empty but "ready").
    const repoRows = repos.json?.repos ?? [];
    if (repoRows.length > 1) {
        for (const row of repoRows) {
            const t0 = Date.now();
            const res = await s.rpc('tools/call', { name: 'list_entrypoints_paged', arguments: { repoId: row.repoId, limit: 5 } });
            const page = payloadOf(res);
            const total = page.json?.total ?? 0;
            const ok = !res.error && res.result?.isError !== true && (row.fileCount ?? 0) > 0;
            calls.push({
                tool: `list_entrypoints_paged[${row.name}]`, args: { repoId: row.repoId }, ok, ms: Date.now() - t0,
                error: ok ? undefined : `repo ${row.name}: ${row.fileCount ?? 0} files, ${total} entry points`,
                bytes: page.text.length, files: row.fileCount ?? 0, entrypoints: total,
            });
        }
    }
    const eps = await call('list_entrypoints_paged', { limit: 50 });
    const list = eps.json?.entrypoints ?? eps.json?.items ?? eps.json?.results ?? [];
    const total = eps.json?.total ?? eps.json?.totalCount ?? list.length;
    const first = list.find((e) => e?.route && e?.method && /^(GET|POST|PUT|PATCH|DELETE)$/i.test(e.method)) ?? list[0];
    if (first) {
        await call('get_entrypoint_pack', { method: first.method, route: first.route });
        const fp = first.filePath ?? first.file ?? first.anchor?.filePath;
        const fn = first.handlerName ?? first.handler ?? first.symbol;
        if (fp && fn) {
            const src = await call('get_function_source', { filePath: fp, symbolName: String(fn).split('.').pop() });
            const last = calls[calls.length - 1];
            last.resolvedVia = src.json?.resolvedVia ?? (src.ok ? 'exact' : undefined);
            last.resolvedFile = src.json?.filePath;
            last.firstLine = String(src.json?.source ?? '').split('\n')[0].slice(0, 100);
        }
        if (fp) {
            await call('get_impact_analysis', { filePaths: [fp] });
            await call('pre_edit_brief', { filePath: fp });
        }
        const term = String(fn ?? first.route).split(/[./:]/).filter(Boolean).pop() ?? 'main';
        await call('search_workspace', { query: term });
    } else {
        await call('search_workspace', { query: 'main' });
    }
    await call('get_health_report');
    await call('query_snapshot', { sql: 'SELECT COUNT(*) AS n FROM files' });

    s.child.kill();
    // With an empty --storage-dir the server may fall back to an index another
    // run left in the workspace (`.codeatlas/`, UX-55) and serve it read-only,
    // "as is". Results from it say nothing about this build (2026-12-30: a
    // stale js-express index without mount prefixes passed the probe). Probe a
    // clean copy instead.
    const foreign = /served as is|belongs to another process|mode=read_only/.exec(s.stderr());
    return {
        workspace: ws,
        fatal: foreign ? `served another process's index (${foreign[0]}); probe a copy without .codeatlas*` : undefined,
        readyMs,
        status: status ? { fileCount: status.fileCount ?? status.files, apiCount: status.apiCount ?? status.apis } : null,
        repoCount: repos.json?.repos?.length ?? repos.json?.length ?? null,
        entrypoints: total,
        sampleEntry: first ? `${first.method} ${first.route}` : null,
        sampleEntryRaw: first ?? null,
        calls,
        stderrTail: calls.some((c) => !c.ok) ? s.stderr().slice(-2000) : undefined,
    };
}

fs.mkdirSync(outDir, { recursive: true });
const results = [];
for (const w of workspaces) {
    const r = await probe(resolveWorkspace(w));
    r.label = w.startsWith('fixture:') ? w : path.basename(r.workspace);
    results.push(r);
    const failed = (r.calls ?? []).filter((c) => !c.ok);
    const tag = r.fatal || failed.length ? 'FAIL' : 'OK  ';
    console.log(`${tag} ${r.label} ready=${r.readyMs}ms files=${r.status?.fileCount ?? '?'} entrypoints=${r.entrypoints ?? '?'} repos=${r.repoCount ?? '?'} sample="${r.sampleEntry ?? '-'}" calls=${(r.calls ?? []).length - failed.length}/${(r.calls ?? []).length}${r.fatal ? ` fatal=${r.fatal}` : ''}`);
    for (const f of failed) console.log(`       ✗ ${f.tool}: ${f.error}`);
}
fs.writeFileSync(path.join(outDir, 'mcp-report.json'), JSON.stringify(results, null, 2));
const bad = results.filter((r) => r.fatal || r.calls.some((c) => !c.ok));
console.log(`${bad.length ? 'FAIL' : 'PASS'} qa/mcp-probe: ${results.length - bad.length}/${results.length} workspaces OK`);
process.exit(bad.length ? 1 : 0);
