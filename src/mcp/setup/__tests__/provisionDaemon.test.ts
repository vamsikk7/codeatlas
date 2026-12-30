/**
 * F46 through the install-time path (postinstall → provisionDaemon), with the
 * daemon and the client list replaced so nothing on this machine is touched:
 * no launchd/systemd, no real home directory, no real `claude` CLI.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { DetectedClient } from '../clientDetectors';

let tmp: string;
let clients: DetectedClient[] = [];

vi.mock('../daemonManager', () => ({
    daemonIdFor: () => 'codeatlas-mcp-test',
    installAndStart: () => ({ id: 'codeatlas-mcp-test', servicePath: '', started: true, notes: [] }),
    uninstallDaemon: () => ({ ok: true, notes: [] }),
}));
vi.mock('../portAllocator', () => ({ allocatePort: async (p: number) => ({ port: p, preferredAvailable: true }) }));
vi.mock('../clientDetectors', () => ({
    detectClients: () => clients,
    filterActionableClients: (c: DetectedClient[]) => c,
}));

beforeEach(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'codeatlas-provision-')); });
afterEach(() => { fs.rmSync(tmp, { recursive: true, force: true }); });

const mk = (id: DetectedClient['id'], format: DetectedClient['format'], configPath: string): DetectedClient => ({
    id, displayName: id, configPath, configDir: path.dirname(configPath),
    configFileExists: fs.existsSync(configPath), configDirExists: true, format, restartHint: 'reload',
});

describe('provisionDaemon writes and reports the real targets (F46)', () => {
    it('reports .vscode/mcp.json for VS Code and the claude command when its CLI is missing', async () => {
        const { provisionDaemon } = await import('../provisionDaemon');
        const ws = path.join(tmp, 'repo');
        fs.mkdirSync(ws);
        const serverJs = path.join(tmp, 'mcp-server.js');
        fs.writeFileSync(serverJs, '');
        fs.mkdirSync(path.join(tmp, 'Code', 'User'), { recursive: true });
        clients = [
            mk('vscode-copilot', 'vscode-mcp-json', path.join(tmp, 'Code', 'User', 'settings.json')),
            mk('claude-code', 'claude-cli', path.join(tmp, '.claude.json')),
        ];
        const r = await provisionDaemon({
            workspacePath: ws, mcpServerJs: serverJs, nodeBin: process.execPath, isUpdate: false, previousPort: undefined,
            writerDeps: { runCli: () => ({ status: null, stdout: '', stderr: '', error: Object.assign(new Error('spawn claude ENOENT'), { code: 'ENOENT' }) }) },
        });
        const vsc = r.clientsConfigured.find((c) => c.id === 'vscode-copilot')!;
        expect(vsc.status).toBe('created');
        expect(vsc.configPath).toBe(path.join(ws, '.vscode', 'mcp.json'));
        expect(JSON.parse(fs.readFileSync(vsc.configPath, 'utf-8')).servers.codeatlas.args).toContain('${workspaceFolder}');
        const cc = r.clientsConfigured.find((c) => c.id === 'claude-code')!;
        expect(cc.status).toMatch(/^failed: .*claude mcp add codeatlas/);
        // Only VS Code's file was written into the repository.
        expect(fs.readdirSync(ws)).toEqual(['.vscode']);
    });
});
