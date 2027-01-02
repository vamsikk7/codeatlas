/**
 * F65 (2027-01-02): MCP tools and resources return compact JSON. They used to send
 * `JSON.stringify(x, null, 2)`, which is 1.5 to 2 times the bytes of the same
 * data and costs the calling agent tokens for whitespace (thesis check v0,
 * 2027-01-01). `CODEATLAS_MCP_PRETTY_JSON=1` keeps the indented form for people
 * reading raw output.
 */
import { describe, it, expect, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { SnapshotStore } from '../../core/storage/snapshotStore';
import { registerMcpTools } from '../mcp-tools';
import { registerMcpResources } from '../mcp-resources';
import { jsonText } from '../jsonText';

const dirs: string[] = [];
afterEach(() => {
    for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
    delete process.env.CODEATLAS_MCP_PRETTY_JSON;
});

async function connect() {
    const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'f65-'));
    dirs.push(ws);
    fs.writeFileSync(path.join(ws, 'package.json'), '{"name":"f65","dependencies":{"express":"4"}}');
    const store = new SnapshotStore(ws, { inMemoryOnly: true });
    const server = new Server({ name: 'codeatlas-test', version: '0' }, { capabilities: { tools: {}, resources: {} } });
    registerMcpResources(server, store);
    registerMcpTools(server, store);
    const [a, b] = InMemoryTransport.createLinkedPair();
    await server.connect(a);
    const client = new Client({ name: 'qa', version: '0' });
    await client.connect(b);
    return client;
}

const textOf = (r: any): string => r?.content?.[0]?.text ?? r?.contents?.[0]?.text ?? '';
/** Indented JSON has a newline followed by spaces; compact JSON has no newline outside strings. */
const indented = (s: string) => /\n\s+["{\[\]}]/.test(s);

const TOOLS: Array<[string, Record<string, unknown>]> = [
    ['get_workspace_status', {}],
    ['list_entrypoints_paged', { limit: 5 }],
    ['get_health_report', {}],
    ['search_workspace', { query: 'user' }],
    ['list_architecture_violations', {}],
    ['describe_snapshot_schema', {}],
];

describe('MCP results are compact JSON (F65)', () => {
    it('jsonText is compact by default and indented with CODEATLAS_MCP_PRETTY_JSON=1', () => {
        const v = { a: 1, b: [1, 2], c: { d: 'x' } };
        expect(jsonText(v)).toBe('{"a":1,"b":[1,2],"c":{"d":"x"}}');
        process.env.CODEATLAS_MCP_PRETTY_JSON = '1';
        expect(jsonText(v)).toBe(JSON.stringify(v, null, 2));
    });

    it.each(TOOLS)('%s returns compact JSON', async (name, args) => {
        const client = await connect();
        const r: any = await client.callTool({ name, arguments: args });
        const text = textOf(r);
        expect(text.length).toBeGreaterThan(1);
        expect(() => JSON.parse(text)).not.toThrow();
        expect(indented(text)).toBe(false);
    });

    it('resources return compact JSON', async () => {
        const client = await connect();
        const list: any = await client.listResources();
        expect(list.resources.length).toBeGreaterThan(0);
        for (const res of list.resources) {
            const r: any = await client.readResource({ uri: res.uri });
            const text = textOf(r);
            expect(() => JSON.parse(text), res.uri).not.toThrow();
            expect(indented(text), res.uri).toBe(false);
        }
    });

    it('CODEATLAS_MCP_PRETTY_JSON=1 keeps tool results indented', async () => {
        process.env.CODEATLAS_MCP_PRETTY_JSON = '1';
        const client = await connect();
        const r: any = await client.callTool({ name: 'get_workspace_status', arguments: {} });
        expect(indented(textOf(r))).toBe(true);
    });
});
