/**
 * F46 (2026-12-30): `setup` wrote three clients' entries to files those
 * clients never read: Claude Code to `~/.claude/settings.json`, Codex CLI to
 * `~/.codex/config.json`, VS Code to `github.copilot.chat.mcpServers` in
 * settings.json. The expected shapes below are what each client's own CLI
 * wrote in a throwaway HOME on 2026-12-30 (claude 2.1.358 `claude mcp add`,
 * codex-cli 0.169.0 `codex mcp add`, VS Code 1.138 `code --add-mcp`).
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { writeClientConfig, resolveTarget, type CliRunner } from '../configWriters';
import { detectClients, type DetectedClient, type ConfigFormat } from '../clientDetectors';

let tmp: string;
let ws: string;

beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'codeatlas-targets-'));
    ws = path.join(tmp, 'repo');
    fs.mkdirSync(ws);
});
afterEach(() => { fs.rmSync(tmp, { recursive: true, force: true }); });

function client(id: DetectedClient['id'], format: ConfigFormat, configPath: string): DetectedClient {
    return {
        id, displayName: id, configPath, configDir: path.dirname(configPath),
        configFileExists: fs.existsSync(configPath), configDirExists: fs.existsSync(path.dirname(configPath)),
        format, restartHint: 'reload',
    };
}

describe('client table (F46)', () => {
    const byId = Object.fromEntries(detectClients().map((c) => [c.id, c]));

    it('targets Codex config.toml, not config.json', () => {
        expect(byId.codex.format).toBe('codex-toml');
        expect(path.basename(byId.codex.configPath)).toBe('config.toml');
    });

    it('adds Claude Code through its own CLI, not settings.json', () => {
        expect(byId['claude-code'].format).toBe('claude-cli');
        expect(byId['claude-code'].configPath.endsWith(path.join('.claude', 'settings.json'))).toBe(false);
    });

    it('writes VS Code servers to the workspace mcp.json', () => {
        expect(byId['vscode-copilot'].format).toBe('vscode-mcp-json');
        expect(resolveTarget(byId['vscode-copilot'], ws)).toBe(path.join(ws, '.vscode', 'mcp.json'));
    });
});

describe('Codex config.toml writer', () => {
    const toml = () => path.join(tmp, '.codex', 'config.toml');

    it('creates the [mcp_servers.codeatlas] table codex mcp add would write', () => {
        fs.mkdirSync(path.dirname(toml()));
        const r = writeClientConfig(client('codex', 'codex-toml', toml()), { workspace: ws, browser: false });
        expect(r.status).toBe('created');
        expect(fs.readFileSync(toml(), 'utf-8')).toBe(
            `[mcp_servers.codeatlas]\ncommand = "npx"\nargs = ["@codeatlas/mcp", ${JSON.stringify(ws)}]\n`);
    });

    it('replaces only its own table and keeps the rest of the file', () => {
        fs.mkdirSync(path.dirname(toml()));
        fs.writeFileSync(toml(), [
            'model = "o4"',
            '',
            '[mcp_servers.codeatlas]',
            'command = "npx"',
            'args = ["@codeatlas/mcp", "/old/repo"]',
            '',
            '[mcp_servers.other]',
            'command = "other-mcp"',
            '',
        ].join('\n'));
        const r = writeClientConfig(client('codex', 'codex-toml', toml()), { workspace: ws, browser: false });
        expect(r.status).toBe('updated');
        expect(r.backupPath && fs.existsSync(r.backupPath)).toBe(true);
        const out = fs.readFileSync(toml(), 'utf-8');
        expect(out).toContain('model = "o4"');
        expect(out).toContain('[mcp_servers.other]\ncommand = "other-mcp"');
        expect(out).toContain(`args = ["@codeatlas/mcp", ${JSON.stringify(ws)}]`);
        expect(out).not.toContain('/old/repo');
        expect(out.match(/\[mcp_servers\.codeatlas\]/g)).toHaveLength(1);
    });

    it('reports no-change when the table is already current', () => {
        fs.mkdirSync(path.dirname(toml()));
        const c = () => client('codex', 'codex-toml', toml());
        writeClientConfig(c(), { workspace: ws, browser: false });
        expect(writeClientConfig(c(), { workspace: ws, browser: false }).status).toBe('no-change');
    });

    it('still writes when "codeatlas" only appears inside another server (a path)', () => {
        fs.mkdirSync(path.dirname(toml()));
        const other = '[mcp_servers.fs]\ncommand = "npx"\nargs = ["-y", "fs-mcp", "/Users/me/work/codeatlas/repo"]\n';
        fs.writeFileSync(toml(), other);
        const r = writeClientConfig(client('codex', 'codex-toml', toml()), { workspace: ws, browser: false });
        expect(r.status).toBe('updated');
        const out = fs.readFileSync(toml(), 'utf-8');
        expect(out.startsWith(other)).toBe(true);
        expect(out).toContain('[mcp_servers.codeatlas]');
    });

    it('refuses a top-level dotted codeatlas key too', () => {
        fs.mkdirSync(path.dirname(toml()));
        fs.writeFileSync(toml(), 'mcp_servers.codeatlas.command = "npx"\n');
        expect(() => writeClientConfig(client('codex', 'codex-toml', toml()), { workspace: ws })).toThrow(/codex mcp add/);
    });

    it('refuses to edit a codeatlas entry written in another TOML form', () => {
        fs.mkdirSync(path.dirname(toml()));
        fs.writeFileSync(toml(), '[mcp_servers]\ncodeatlas = { command = "npx", args = [] }\n');
        expect(() => writeClientConfig(client('codex', 'codex-toml', toml()), { workspace: ws })).toThrow(/codex mcp add/);
        expect(fs.readFileSync(toml(), 'utf-8')).toBe('[mcp_servers]\ncodeatlas = { command = "npx", args = [] }\n');
    });
});

describe('VS Code workspace mcp.json writer', () => {
    const vsc = () => client('vscode-copilot', 'vscode-mcp-json', path.join(tmp, 'Code', 'User', 'settings.json'));
    const target = () => path.join(ws, '.vscode', 'mcp.json');

    it('creates .vscode/mcp.json with a top-level servers object', () => {
        const r = writeClientConfig(vsc(), { workspace: ws, browser: false });
        expect(r.status).toBe('created');
        expect(r.client.configPath).toBe(target());
        // The file lives in the repo and may be committed: no machine path in it.
        expect(JSON.parse(fs.readFileSync(target(), 'utf-8'))).toEqual({
            servers: { codeatlas: { command: 'npx', args: ['@codeatlas/mcp', '${workspaceFolder}'] } },
        });
    });

    it('accepts comments and trailing commas in an existing file', () => {
        fs.mkdirSync(path.dirname(target()));
        fs.writeFileSync(target(), '{\n  /* team servers */\n  "servers": {\n    "a": { "command": "a", },\n  },\n}\n');
        writeClientConfig(vsc(), { workspace: ws, browser: false });
        const out = JSON.parse(fs.readFileSync(target(), 'utf-8'));
        expect(Object.keys(out.servers).sort()).toEqual(['a', 'codeatlas']);
    });

    it('keeps other servers, inputs and comments-tolerant input', () => {
        fs.mkdirSync(path.dirname(target()));
        fs.writeFileSync(target(), '{\n  // mine\n  "servers": { "other": { "command": "x" } },\n  "inputs": []\n}\n');
        const r = writeClientConfig(vsc(), { workspace: ws, browser: false });
        expect(r.status).toBe('updated');
        const out = JSON.parse(fs.readFileSync(target(), 'utf-8'));
        expect(out.servers.other).toEqual({ command: 'x' });
        expect(out.servers.codeatlas.args).toEqual(['@codeatlas/mcp', '${workspaceFolder}']);
        expect(out.inputs).toEqual([]);
    });
});

describe('Claude Code writer (claude mcp add)', () => {
    const cc = () => client('claude-code', 'claude-cli', path.join(tmp, '.claude.json'));

    it('removes, then adds a local-scope entry, run inside the workspace', () => {
        const calls: Array<{ cmd: string; args: string[]; cwd: string }> = [];
        const run: CliRunner = (cmd, args, cwd) => { calls.push({ cmd, args, cwd }); return { status: 0, stdout: '', stderr: '' }; };
        const r = writeClientConfig(cc(), { workspace: ws, browser: false }, { runCli: run });
        expect(r.status).toBe('updated');
        expect(calls).toEqual([
            { cmd: 'claude', args: ['mcp', 'remove', '-s', 'local', 'codeatlas'], cwd: path.resolve(ws) },
            { cmd: 'claude', args: ['mcp', 'add', '-s', 'local', 'codeatlas', '--', 'npx', '@codeatlas/mcp', path.resolve(ws)], cwd: path.resolve(ws) },
        ]);
    });

    it('fails with the manual command when claude mcp add fails', () => {
        const run: CliRunner = (_c, args) => (args[1] === 'add' ? { status: 1, stdout: '', stderr: 'boom' } : { status: 1, stdout: '', stderr: 'not found' });
        expect(() => writeClientConfig(cc(), { workspace: ws }, { runCli: run })).toThrow(/claude mcp add codeatlas/);
    });

    it('writes nothing and gives the command when the claude CLI cannot run', () => {
        for (const code of ['ENOENT', 'EINVAL']) {
            const run: CliRunner = () => ({ status: null, stdout: '', stderr: '', error: Object.assign(new Error(`spawn claude ${code}`), { code }) });
            expect(() => writeClientConfig(cc(), { workspace: ws, browser: false }, { runCli: run })).toThrow(/run: claude mcp add codeatlas -- npx @codeatlas\/mcp/);
        }
        expect(fs.readdirSync(ws)).toEqual([]);
    });
});
