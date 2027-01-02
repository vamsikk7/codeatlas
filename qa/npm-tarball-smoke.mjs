#!/usr/bin/env node
// Smoke-test the packed @codeatlas/mcp tarball the way a user gets it: installed
// from the .tgz into an empty folder, outside this repo, so nothing resolves
// from the repo's node_modules. Every other QA tool runs the bundle inside the
// repo, which is how 5.3.0 shipped without chokidar (2026-12-30).
//
// Usage: node qa/npm-tarball-smoke.mjs <package.tgz | mcp-package dir> [port] [report.json]
//
// The install runs with --ignore-scripts and every child gets a throwaway HOME
// plus CODEATLAS_NO_POSTINSTALL=1: the package's postinstall writes MCP client
// configs and starts a login daemon, which a QA run must never do to the
// machine it runs on.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

const [target, portArg, reportFile] = process.argv.slice(2);
if (!target) {
    console.error('usage: node qa/npm-tarball-smoke.mjs <package.tgz | mcp-package dir> [port] [report.json]');
    process.exit(2);
}
const PORT = Number(portArg ?? 7796);
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'qa-npm-smoke-'));
const home = path.join(work, 'home');
fs.mkdirSync(home);
const env = { ...process.env, HOME: home, USERPROFILE: home, CODEATLAS_NO_POSTINSTALL: '1', CODEATLAS_TELEMETRY: '0', DO_NOT_TRACK: '1', npm_config_cache: path.join(work, 'npm-cache') };
const results = [];
const check = (name, ok, detail = '') => {
    results.push({ name, ok, detail });
    console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
    // Job logs need a GitHub login; annotations are public (the CI failure of 2027-01-02 showed only "exit code 1").
    if (!ok && process.env.GITHUB_ACTIONS) {
        const msg = `${name}${detail ? `: ${detail}` : ''}`.replace(/%/g, '%25').replace(/\r/g, '').replace(/\n/g, '%0A').slice(0, 900);
        console.log(`::error title=npm tarball smoke (${process.version})::${msg}`);
    }
};
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';

// 1. The tarball: given, or packed from the package directory.
let tgz = path.resolve(target);
if (fs.statSync(tgz).isDirectory()) {
    // Some npm versions still run `prepare` (which rebuilds the package) and
    // print its output on stdout, so find the .tgz on disk instead of parsing.
    const r = spawnSync(npm, ['pack', '--ignore-scripts', '--pack-destination', work], { cwd: tgz, env, encoding: 'utf-8' });
    if (r.status !== 0) { console.error(r.stderr); process.exit(1); }
    const packed = fs.readdirSync(work).filter((f) => f.endsWith('.tgz'));
    if (packed.length !== 1) { console.error(`expected one .tgz in ${work}, found ${packed.length}`); process.exit(1); }
    tgz = path.join(work, packed[0]);
}
const pkgVersion = JSON.parse(spawnSync('tar', ['-xzOf', tgz, 'package/package.json'], { encoding: 'utf-8' }).stdout).version;
console.log(`tarball: ${tgz} (version ${pkgVersion}), node ${process.version}`);

// 2. Install it into an empty folder, scripts off.
const prefix = path.join(work, 'install');
fs.mkdirSync(prefix);
fs.writeFileSync(path.join(prefix, 'package.json'), '{"name":"qa-npm-smoke","private":true}\n');
const inst = spawnSync(npm, ['install', '--ignore-scripts', '--no-audit', '--no-fund', tgz], { cwd: prefix, env, encoding: 'utf-8' });
check('npm install (scripts off)', inst.status === 0, inst.status === 0 ? '' : inst.stderr.slice(-400));
const pkgDir = path.join(prefix, 'node_modules', '@codeatlas', 'mcp');
const bundle = path.join(pkgDir, 'dist', 'mcp-server.js');
for (const rel of ['dist/mcp-server.js', 'dist/review-pr-cli.js', 'dist/routes-cli.js', 'dist/run-review.js', 'dist/sql-wasm.wasm', 'dist/tree-sitter.wasm', 'dist/webview-ui/dist/index.html']) {
    check(`installed ${rel}`, fs.existsSync(path.join(pkgDir, rel)));
}
check('installed chokidar (browser-mode file watcher)', fs.existsSync(path.join(prefix, 'node_modules', 'chokidar', 'package.json')));

// A tiny Express workspace, written fresh so the smoke needs no corpus.
const ws = path.join(work, 'ws');
fs.mkdirSync(path.join(ws, 'src'), { recursive: true });
fs.writeFileSync(path.join(ws, 'package.json'), '{"name":"smoke-app","dependencies":{"express":"^4.19.0"}}\n');
const appFile = path.join(ws, 'src', 'app.js');
fs.writeFileSync(appFile, [
    "const express = require('express');",
    'const app = express();',
    "app.get('/health', (req, res) => res.send('ok'));",
    "app.post('/users', (req, res) => res.json({ id: 1 }));",
    'module.exports = app;',
    '',
].join('\n'));

const run = (args, timeout = 60_000) => spawnSync(process.execPath, [bundle, ...args], { cwd: prefix, env, encoding: 'utf-8', timeout });

// 3. --version
const ver = run(['--version']);
check('--version', ver.status === 0 && ver.stdout.trim().startsWith(pkgVersion), ver.stdout.trim() || ver.stderr.trim().slice(-200));

// 4. review-pr loads its sibling bundle: with no arguments it must stop at
//    argument parsing (exit 2), not at "Cannot find module" (exit 1).
const rp = run(['review-pr']);
check('review-pr loads review-pr-cli.js', rp.status === 2 && /review-pr:/.test(rp.stderr) && !/Cannot find module/.test(rp.stderr), `exit ${rp.status}: ${rp.stderr.trim().split('\n')[0] ?? ''}`);

// 4b. routes (F69) loads its sibling bundle and lists the workspace's routes without writing into it.
const rt = run(['routes', ws], 120_000);
check('routes lists the workspace routes', rt.status === 0 && /GET\s+\/health/.test(rt.stdout) && /POST\s+\/users/.test(rt.stdout) && !/Cannot find module/.test(rt.stderr),
    `exit ${rt.status}: ${(rt.stdout + rt.stderr).trim().split('\n').slice(0, 2).join(' | ')}`);
check('routes writes nothing into the project', !fs.readdirSync(ws).some((f) => f.startsWith('.codeatlas')));

// 5. run_review's engine loads.
const rr = spawnSync(process.execPath, ['-e', `const m = require(${JSON.stringify(path.join(pkgDir, 'dist', 'run-review.js'))}); process.exit(typeof m.runReviewOnSnapshot === 'function' ? 0 : 3)`], { cwd: prefix, env, encoding: 'utf-8', timeout: 60_000 });
check('run-review.js loads', rr.status === 0, rr.status === 0 ? '' : rr.stderr.trim().slice(-300));

// 6. stdio MCP: initialize, tools/list, index the workspace.
async function stdioCheck() {
    const child = spawn(process.execPath, [bundle, ws, '--no-browser', '--storage-dir', path.join(work, 'store-stdio')], { cwd: prefix, env, stdio: ['pipe', 'pipe', 'pipe'] });
    let buf = '';
    const pending = new Map();
    let id = 0;
    child.stdout.on('data', (d) => {
        buf += d;
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {
            const line = buf.slice(0, i); buf = buf.slice(i + 1);
            try { const m = JSON.parse(line); pending.get(m.id)?.(m); pending.delete(m.id); } catch { /* not JSON-RPC */ }
        }
    });
    child.stderr.on('data', () => {});
    const rpc = (method, params = {}) => new Promise((resolve) => {
        const n = ++id;
        const t = setTimeout(() => { pending.delete(n); resolve({ error: { message: 'timeout' } }); }, 60_000);
        pending.set(n, (m) => { clearTimeout(t); resolve(m); });
        child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: n, method, params }) + '\n');
    });
    try {
        const init = await rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'qa-npm-smoke', version: '1' } });
        child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
        const reported = init.result?.serverInfo?.version ?? '';
        check('stdio initialize reports the package version', !init.error && reported.startsWith(pkgVersion), init.error?.message ?? `serverInfo.version ${reported}`);
        const list = await rpc('tools/list');
        const n = list.result?.tools?.length ?? 0;
        check('stdio tools/list', n > 0, `${n} tools`);
        let status = null;
        const t0 = Date.now();
        while (Date.now() - t0 < 120_000) {
            const r = await rpc('tools/call', { name: 'get_workspace_status', arguments: {} });
            try { status = JSON.parse(r.result?.content?.[0]?.text ?? 'null'); } catch { status = null; }
            if ((status?.fileCount ?? 0) > 0 && status?.initializing !== true) break;
            await new Promise((r2) => setTimeout(r2, 1000));
        }
        check('stdio indexes the workspace', (status?.fileCount ?? 0) > 0 && (status?.apiCount ?? 0) >= 2, `files=${status?.fileCount} apis=${status?.apiCount}`);
    } finally {
        child.kill();
    }
}

// 7. --browser: the page is served, browser mode starts, and an edit reaches
//    the file watcher (chokidar).
function httpStatus(url) {
    return new Promise((resolve) => {
        http.get(url, (res) => { res.resume(); resolve(res.statusCode); }).on('error', () => resolve(0));
    });
}
async function browserCheck() {
    const child = spawn(process.execPath, [bundle, ws, '--browser', '--no-open', '--no-stdio', '--port', String(PORT), '--storage-dir', path.join(work, 'store-browser')], { cwd: prefix, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let log = '';
    child.stdout.on('data', (d) => { log += d; });
    child.stderr.on('data', (d) => { log += d; });
    const wait = async (pred, ms) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (pred()) return true; await new Promise((r) => setTimeout(r, 250)); } return pred(); };
    try {
        await wait(() => /CodeAtlas browser ready|browser mode failed to start/.test(log) || child.exitCode !== null, 120_000);
        const failed = /browser mode failed to start: ([^\n]*)/.exec(log);
        check('--browser starts', /CodeAtlas browser ready/.test(log) && !failed, failed ? failed[1] : (child.exitCode !== null ? `exited ${child.exitCode}` : ''));
        const code = await httpStatus(`http://127.0.0.1:${PORT}/`);
        check('--browser serves the page', code === 200, `HTTP ${code}`);
        await new Promise((r) => setTimeout(r, 2000));
        fs.appendFileSync(appFile, "app.get('/version', (req, res) => res.send('1'));\n");
        const seen = await wait(() => /\[fileWatcher\] change: .*app\.js/.test(log), 20_000);
        check('--browser sees a file edit', seen);
    } finally {
        child.kill();
    }
}

try {
    await stdioCheck();
    await browserCheck();
} finally {
    const failed = results.filter((r) => !r.ok);
    if (reportFile) fs.writeFileSync(reportFile, JSON.stringify({ tarball: tgz, version: pkgVersion, node: process.version, results }, null, 2) + '\n');
    fs.rmSync(work, { recursive: true, force: true });
    console.log(failed.length === 0 ? `PASS npm-tarball-smoke: ${results.length}/${results.length}` : `FAIL npm-tarball-smoke: ${failed.length} of ${results.length} failed`);
    process.exitCode = failed.length === 0 ? 0 : 1;
}
