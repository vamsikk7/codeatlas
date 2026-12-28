import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';

// D-1 (2026-12-28): CodeAtlas is fully local. No shipped source may depend on
// an account backend: no Clerk keys or modules, no codeatlas.live sign-in or
// registration endpoints. This guards against the sign-in flow creeping back.
const ROOTS = ['src', 'webview-ui/src'];
const FORBIDDEN: Array<{ id: string; re: RegExp }> = [
    { id: 'clerk publishable key', re: /pk_(?:live|test)_[A-Za-z0-9]+/ },
    { id: 'codeatlas.live auth page', re: /codeatlas\.live\/(?:auth|vsc-auth|sign-in|sign-up)/ },
    { id: 'codeatlas.live oss-interest registration', re: /codeatlas\.live\/[^'"`\s]*oss-interest/ },
    { id: 'clerk auth module', re: /from ['"][^'"]*(?:clerkAuth|clerkAuthService|clerkVerify)['"]/ },
    { id: 'clerk domain (CSP or fetch)', re: /clerk\.com|accounts\.dev|clerk\.shared/ },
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

describe('no account backend in shipped source (D-1)', () => {
    it('no source file references a sign-in backend', () => {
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
