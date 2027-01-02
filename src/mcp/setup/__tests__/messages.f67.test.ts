/**
 * F67 / F68 (2027-01-02, found running the website's commands as written in a throwaway HOME):
 * - F67: with no MCP client found, setup listed the clients it looks for without Gemini CLI, which it supports.
 * - F68: setup's closing lines told an npx user to run `codeatlas-mcp doctor` and `codeatlas-mcp <repo>`, commands
 *   that do not exist unless the package is installed; doctor reported VS Code's `.vscode/mcp.json` as "not created
 *   yet" although setup had written it, and the daemon port as "(unknown)" because setup's marker left it out.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

// Setting process.env.HOME does not change os.homedir() inside a Vitest worker (the 2027-01-02 incident), so the
// sandbox mocks os.homedir itself; it throws rather than fall back to the real home. The setup writers' test guard
// (testGuard.ts) refuses any write outside the temp dir as a second layer.
const h = vi.hoisted(() => ({ home: '' }));
vi.mock('os', async (orig) => {
    const real: any = await orig();
    const homedir = () => {
        if (!h.home) throw new Error('test home not set');
        return h.home;
    };
    return { ...real, homedir, default: { ...real, homedir } };
});

vi.mock('../daemonManager', async (orig) => {
    const real: any = await orig();
    return { ...real, status: () => 'stopped' };
});

import { cliCommand } from '../cliName';
import { runSetup } from '../setup';
import { runDoctor } from '../doctor';
import { detectClients } from '../clientDetectors';
import { setupMarkerPath } from '../platformPaths';

let tmp: string;
let ws: string;
const saved = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, npm_command: process.env.npm_command, XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME };
beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'codeatlas-msg-'));
    ws = path.join(tmp, 'repo');
    fs.mkdirSync(ws);
    fs.writeFileSync(path.join(ws, 'package.json'), '{"name":"repo","dependencies":{"express":"4"}}');
    fs.mkdirSync(path.join(ws, 'src'));
    fs.writeFileSync(path.join(ws, 'src', 'app.js'), "const express = require('express');\n");
    h.home = path.join(tmp, 'home');
    process.env.HOME = h.home; // for child processes
    process.env.USERPROFILE = process.env.HOME;
    delete process.env.XDG_CONFIG_HOME;
    fs.mkdirSync(h.home);
    delete process.env.npm_command;
});
afterEach(() => {
    for (const [k, v] of Object.entries(saved)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
    }
    vi.restoreAllMocks();
    fs.rmSync(tmp, { recursive: true, force: true });
    h.home = '';
});

function capture() {
    const lines: string[] = [];
    const push = (...a: unknown[]) => { lines.push(a.map(String).join(' ')); };
    vi.spyOn(console, 'log').mockImplementation(push);
    vi.spyOn(console, 'error').mockImplementation(push);
    vi.spyOn(console, 'warn').mockImplementation(push);
    return () => lines.join('\n');
}

describe('cliCommand (F68)', () => {
    it('names the command the way the user ran the package', () => {
        expect(cliCommand({ npm_command: 'exec' })).toBe('npx -y @codeatlas/mcp');
        expect(cliCommand({})).toBe('codeatlas-mcp');
        expect(cliCommand({ npm_command: 'install' })).toBe('codeatlas-mcp');
    });
});

describe('setup messages (F67, F68)', () => {
    it('with no client found, lists every client it supports (Gemini CLI included)', async () => {
        const out = capture();
        const code = await runSetup([ws, '--no-daemon']);
        expect(code).toBe(2);
        for (const c of detectClients()) expect(out()).toContain(c.displayName);
        expect(out()).toContain('Gemini CLI');
    });

    it('under npx, the closing lines show npx commands', async () => {
        fs.mkdirSync(path.join(h.home, '.cursor'));
        process.env.npm_command = 'exec';
        const out = capture();
        expect(await runSetup([ws, '--no-daemon'])).toBe(0);
        expect(out()).toContain('npx -y @codeatlas/mcp doctor');
        expect(out()).toContain(`npx -y @codeatlas/mcp ${path.resolve(ws)} --browser`);
        expect(out()).not.toMatch(/(^|\s)codeatlas-mcp (doctor|\/)/m);
    });

    it('after an install, the closing lines use the installed command', async () => {
        fs.mkdirSync(path.join(h.home, '.cursor'));
        const out = capture();
        expect(await runSetup([ws, '--no-daemon'])).toBe(0);
        expect(out()).toContain('codeatlas-mcp doctor');
        expect(out()).not.toContain('npx -y @codeatlas/mcp doctor');
    });
});

describe('doctor (F68)', () => {
    it("reports the last workspace's .vscode/mcp.json and the daemon port", async () => {
        fs.mkdirSync(path.join(ws, '.vscode'));
        fs.writeFileSync(path.join(ws, '.vscode', 'mcp.json'), JSON.stringify({ servers: { codeatlas: { command: 'npx', args: ['@codeatlas/mcp', '${workspaceFolder}'] } } }));
        fs.mkdirSync(path.dirname(setupMarkerPath()), { recursive: true });
        fs.writeFileSync(setupMarkerPath(), JSON.stringify({ schemaVersion: 2, lastSetupAt: '2027-01-02T00:00:00Z', lastWorkspace: ws, port: 7842, daemonId: 'codeatlas-mcp-test' }));
        const out = capture();
        expect(await runDoctor()).toBe(0);
        const text = out();
        const vs = text.split('\n').findIndex((l) => l.includes('VS Code Copilot Chat'));
        expect(text.split('\n')[vs]).toContain('config file ✓');
        expect(text).toContain(path.join(ws, '.vscode', 'mcp.json'));
        expect(text.split('\n').slice(vs, vs + 4).join('\n')).toContain('CodeAtlas entry: present ✓');
        expect(text).toMatch(/Port:\s+7842/);
    });
});
