/**
 * F55 (2026-12-31): the stdio server connects before the first index is built,
 * so `initialize` answers at once on a large workspace (it used to wait for the
 * whole index: 32 s on java-jaxrs, 90 s on go-fiber, 317 s on ts-nextjs-pages,
 * longer than MCP clients wait). Tool calls that arrive while the index is still
 * being built wait a bounded time for it, then answer with the indexing status
 * instead of empty lists that look like "no routes".
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { SnapshotStore } from '../../core/storage/snapshotStore';
import { registerMcpTools } from '../mcp-tools';
import { registerMcpResources } from '../mcp-resources';
import { waitUntilIndexed } from '../indexGate';

const dirs: string[] = [];
afterEach(() => {
    for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
    delete process.env.CODEATLAS_MCP_INDEX_WAIT_MS;
});

async function connect(status: { current: Record<string, unknown> } | null) {
    const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'f55-'));
    dirs.push(ws);
    const store = new SnapshotStore(ws, { inMemoryOnly: true });
    if (status) (store as any).__bootstrapStatus = () => status.current;
    const refresh = vi.spyOn(store as any, 'refresh');
    const server = new Server({ name: 'codeatlas-test', version: '0' }, { capabilities: { tools: {}, resources: {} } });
    registerMcpResources(server, store);
    registerMcpTools(server, store);
    const [a, b] = InMemoryTransport.createLinkedPair();
    await server.connect(a);
    const client = new Client({ name: 'qa', version: '0' });
    await client.connect(b);
    return { client, refresh };
}

const textOf = (r: any): string => r?.content?.[0]?.text ?? '';

describe('MCP calls during the first index (F55)', () => {
    it('answers a tool call with the indexing status after a bounded wait, without refreshing', async () => {
        process.env.CODEATLAS_MCP_INDEX_WAIT_MS = '150';
        const status = { current: { status: 'initializing', startedAt: Date.now() - 5000 } };
        const { client, refresh } = await connect(status);
        const t0 = Date.now();
        const r: any = await client.callTool({ name: 'list_entrypoints_paged', arguments: { limit: 5 } });
        expect(Date.now() - t0).toBeGreaterThanOrEqual(140);
        expect(r.isError).toBe(true);
        const body = JSON.parse(textOf(r));
        expect(body.status).toBe('initializing');
        expect(body.message).toMatch(/building its first index/);
        expect(refresh).not.toHaveBeenCalled();
    });

    it('answers get_workspace_status at once while indexing', async () => {
        process.env.CODEATLAS_MCP_INDEX_WAIT_MS = '5000';
        const status = { current: { status: 'initializing', startedAt: Date.now() } };
        const { client, refresh } = await connect(status);
        const t0 = Date.now();
        const r: any = await client.callTool({ name: 'get_workspace_status', arguments: {} });
        expect(Date.now() - t0).toBeLessThan(1000);
        expect(JSON.parse(textOf(r)).status).toBe('initializing');
        // The per-call refresh reloads the store from disk; during the first
        // index that wiped the index being built (tarball smoke: 0 files).
        expect(refresh).not.toHaveBeenCalled();
    });

    it('runs the tool once the index is ready within the wait', async () => {
        process.env.CODEATLAS_MCP_INDEX_WAIT_MS = '5000';
        const status = { current: { status: 'initializing', startedAt: Date.now() } as Record<string, unknown> };
        const { client, refresh } = await connect(status);
        setTimeout(() => { status.current = { status: 'ready', mode: 'read_write' }; }, 200);
        const r: any = await client.callTool({ name: 'list_entrypoints_paged', arguments: { limit: 5 } });
        expect(r.isError).toBeFalsy();
        expect(textOf(r)).not.toMatch(/initializing/);
        expect(refresh).toHaveBeenCalled();
    });

    it('does not wait when no bootstrap is attached (the extension\'s embedded use)', async () => {
        process.env.CODEATLAS_MCP_INDEX_WAIT_MS = '5000';
        const { client } = await connect(null);
        const t0 = Date.now();
        const r: any = await client.callTool({ name: 'list_entrypoints_paged', arguments: { limit: 5 } });
        expect(Date.now() - t0).toBeLessThan(1000);
        expect(r.isError).toBeFalsy();
    });

    it('answers a resource read with the indexing status while indexing', async () => {
        process.env.CODEATLAS_MCP_INDEX_WAIT_MS = '100';
        const status = { current: { status: 'initializing', startedAt: Date.now() } };
        const { client } = await connect(status);
        const r: any = await client.readResource({ uri: 'codeatlas://workspace/microservices' });
        expect(JSON.parse(r.contents[0].text).status).toBe('initializing');
    });

    it('waitUntilIndexed returns at once for every settled status', async () => {
        for (const s of ['ready', 'read_only', 'not_a_codebase', 'error']) {
            const store = { __bootstrapStatus: () => ({ status: s }) };
            const t0 = Date.now();
            const g = await waitUntilIndexed(store, 5000);
            expect(g.ready).toBe(true);
            expect(Date.now() - t0).toBeLessThan(50);
        }
    });
});
