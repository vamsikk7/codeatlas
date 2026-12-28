import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import type { Server } from '@modelcontextprotocol/sdk/server/index.js';
import type { SnapshotStore } from '../../core/storage/snapshotStore';
import { AGENT_HIDDEN_TOOLS, registerMcpTools } from '../mcp-tools';

// #857 — guard the agent tool surface: every hidden name must be a real
// registered tool (catch typos/renames), and the filter must shrink the list.
describe('AGENT_HIDDEN_TOOLS (#857)', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'mcp-tools.ts'), 'utf-8');
    const registered = new Set([...src.matchAll(/name: '([a-z_]+)',\s*\n\s*description:/g)].map((m) => m[1]));

    it('every hidden tool is actually registered (no typos / stale names)', () => {
        const ghosts = [...AGENT_HIDDEN_TOOLS].filter((n) => !registered.has(n));
        expect(ghosts).toEqual([]);
    });

    it('hides the interactive/UI/triage surface but keeps core code-intel tools', () => {
        for (const n of ['connect_websocket', 'run_api_chain', 'get_tour', 'clear_findings', 'list_saved_views']) {
            expect(AGENT_HIDDEN_TOOLS.has(n)).toBe(true);
        }
        for (const n of ['get_impact_analysis', 'get_entrypoint_pack', 'review_diff_with_baseline', 'trace_call_path', 'get_regression_scope', 'search_workspace']) {
            expect(AGENT_HIDDEN_TOOLS.has(n)).toBe(false);
        }
    });

    // F3 (2026-12-28): the docs claimed "57 tools" and "58 tools" while an agent's
    // tools/list returns the surfaced count (40 at the time). Every tool count
    // stated in shipped docs must be one of the two true numbers, and each doc
    // must state the agent-visible number at least once. Counts come from the
    // real tools/list handler, not from a regex over the source.
    it('shipped docs state the real tool counts', async () => {
        const listCount = async (all: boolean): Promise<number> => {
            const prev = process.env.CODEATLAS_MCP_ALL_TOOLS;
            if (all) process.env.CODEATLAS_MCP_ALL_TOOLS = '1'; else delete process.env.CODEATLAS_MCP_ALL_TOOLS;
            try {
                const handlers: Array<[unknown, (req: unknown) => Promise<{ tools: unknown[] }>]> = [];
                const server = { setRequestHandler: (schema: unknown, h: any) => handlers.push([schema, h]) } as unknown as Server;
                registerMcpTools(server, { getWorking: () => ({}) } as unknown as SnapshotStore);
                const res = await handlers[0][1]({});
                return res.tools.length;
            } finally {
                if (prev === undefined) delete process.env.CODEATLAS_MCP_ALL_TOOLS; else process.env.CODEATLAS_MCP_ALL_TOOLS = prev;
            }
        };
        const surfaced = await listCount(false);
        const total = await listCount(true);
        expect(total).toBeGreaterThan(surfaced);

        const root = path.join(__dirname, '..', '..', '..');
        const docs = ['README.md', 'ROADMAP.md', 'mcp-package/README.md', 'mcp-package/package.json'];
        const problems: string[] = [];
        for (const rel of docs) {
            const text = fs.readFileSync(path.join(root, rel), 'utf-8');
            const counts = [...text.matchAll(/\b(\d{2}) (?:MCP )?tools\b/g)].map((m) => Number(m[1]));
            for (const n of counts) {
                if (n !== surfaced && n !== total) problems.push(`${rel}: claims ${n} tools (true: ${surfaced} for agents, ${total} in all)`);
            }
            if (!counts.includes(surfaced)) problems.push(`${rel}: never states the agent-visible count (${surfaced})`);
        }
        expect(problems).toEqual([]);
    });

    it('surfaced count is meaningfully smaller than the full registry', () => {
        const surfaced = [...registered].filter((n) => !AGENT_HIDDEN_TOOLS.has(n));
        expect(registered.size).toBeGreaterThan(surfaced.length);
        expect(surfaced.length).toBe(registered.size - AGENT_HIDDEN_TOOLS.size);
    });
});
