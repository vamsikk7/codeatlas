/**
 * F33 (2026-12-29): the built-in Ollama endpoints use 127.0.0.1, not localhost.
 *
 * Ollama listens on 127.0.0.1:11434 by default. On Node 18, `localhost`
 * resolves to ::1 first and fetch does not fall back to IPv4, so
 * `http://localhost:11434` fails with ECONNREFUSED. That hits VS Code builds
 * whose extension host is Node 18 (engines allows 1.85) and `@codeatlas/mcp`,
 * which supports Node >= 18. Checked: Node 18.17 fails, 20.11 and 22.19 connect.
 */
import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';

const SRC = path.resolve(__dirname, '../../..');

function walk(dir: string, out: string[] = []): string[] {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        if (e.name === '__tests__' || e.name === 'node_modules') continue;
        const p = path.join(dir, e.name);
        if (e.isDirectory()) walk(p, out);
        else if (p.endsWith('.ts')) out.push(p);
    }
    return out;
}

describe('built-in Ollama endpoints (F33)', () => {
    it('no source file defaults to http://localhost:11434', () => {
        const offenders: string[] = [];
        for (const file of walk(SRC)) {
            const lines = fs.readFileSync(file, 'utf8').split('\n');
            lines.forEach((line, i) => {
                // Drop line comments (a `//` after whitespace, not the one in `http://`)
                // and JSDoc lines, which may mention localhost in prose.
                const code = line.replace(/(^|\s)\/\/.*$/, '$1').replace(/^\s*\*.*$/, '');
                if (/['"`]http:\/\/localhost:11434/.test(code)) offenders.push(`${path.relative(SRC, file)}:${i + 1}`);
            });
        }
        expect(offenders).toEqual([]);
    });
});
