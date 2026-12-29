import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';

// D-15 (2026-12-29): CodeAtlas is open source and has no analytics, not even an
// opt-in. The owner: "no analytics, this is open source." This guards against
// usage analytics creeping back. Scope grows as each surface is cleaned: the MCP
// server first; the extension, the browser view and crash reporting next.
const ROOTS = ['src/mcp'];
const FORBIDDEN: Array<{ id: string; re: RegExp }> = [
    { id: 'Mixpanel', re: /mixpanel/i },
    { id: 'telemetry opt-in env var', re: /CODEATLAS_TELEMETRY/ },
    { id: 'MCP analytics module', re: /analytics\/mcpAnalytics|McpAnalytics/ },
    { id: 'telemetry opt-out predicate', re: /isTelemetryOff|telemetryOptOut/ },
];

function sourceFiles(dir: string, out: string[] = []): string[] {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) {
            if (e.name === 'node_modules' || e.name === '__tests__' || e.name === '__mocks__' || e.name === 'dist') continue;
            sourceFiles(p, out);
        } else if (/\.(ts|tsx)$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)) {
            out.push(p);
        }
    }
    return out;
}

describe('no analytics in shipped source (D-15)', () => {
    it('no MCP server source sends or mentions usage analytics', () => {
        const root = path.join(__dirname, '..', '..', '..');
        const hits: string[] = [];
        for (const r of ROOTS) {
            for (const f of sourceFiles(path.join(root, r))) {
                const text = fs.readFileSync(f, 'utf-8');
                for (const { id, re } of FORBIDDEN) {
                    if (re.test(text)) hits.push(`${path.relative(root, f)}: ${id}`);
                }
            }
        }
        expect(hits).toEqual([]);
    });
});
