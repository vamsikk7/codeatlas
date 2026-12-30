#!/usr/bin/env node
// qa/egress-mcp.mjs: run the MCP server over stdio in the DEFAULT environment
// (CODEATLAS_TELEMETRY and DO_NOT_TRACK unset) under qa/egress-preload.cjs, make a
// few tool calls, and leave every outbound attempt in <log>.
//
// Usage: node qa/egress-mcp.mjs <bundle> <workspace> qa/egress-preload.cjs <log>
//   OPT_IN=1 sets CODEATLAS_TELEMETRY=1, the old opt-in. Since D-15 (no analytics
//   code) it must log nothing either; it is no longer a positive control.
// Verifies D-1/D-2/D-15: the server makes no outbound connection. The log file
// is only created on an attempt. Positive control for the hook itself:
//   EGRESS_LOG=<log> node -r ./qa/egress-preload.cjs -e "require('net').connect(9,'203.0.113.7').on('error',()=>{})"
// must leave one line (checked 2026-12-30).
import { spawn } from 'node:child_process'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const [bundle, ws, preloadArg, log] = process.argv.slice(2);
// `-r qa/…` is resolved like a package name from node_modules; make it a path.
const preload = path.resolve(preloadArg);
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'qa-egress-'));
const env = { ...process.env, HOME: home, EGRESS_LOG: log }; delete env.CODEATLAS_TELEMETRY; delete env.DO_NOT_TRACK;
if (process.env.OPT_IN === '1') env.CODEATLAS_TELEMETRY = '1';
const child = spawn(process.execPath, ['-r', preload, bundle, ws, '--no-browser', '--storage-dir', path.join(home, 's')], { stdio: ['pipe', 'pipe', 'ignore'], env });
let buf = ''; const pending = new Map(); let id = 0;
child.stdout.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); try { const m = JSON.parse(l); pending.get(m.id)?.(m); } catch {} } });
const rpc = (method, params = {}) => new Promise((res) => { const n = ++id; pending.set(n, res); child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: n, method, params }) + '\n'); });
await rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'qa', version: '0' } });
child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
for (const [name, args] of [['get_workspace_status', {}], ['list_entrypoints_paged', {}], ['search_workspace', { query: 'user' }], ['get_health_report', {}]]) await rpc('tools/call', { name, arguments: args });
await new Promise((r) => setTimeout(r, 4000));
child.stdin.end(); await new Promise((r) => setTimeout(r, 3000)); child.kill();
console.log('mcp calls done');
