/**
 * The npm package `@codeatlas/mcp` must carry everything its bundles load at
 * run time. Two holes shipped in 5.3.0 and were caught in the 5.4.0 release
 * QA (2026-12-30), because every QA tool ran the bundle inside this repo,
 * where `node_modules/` resolves anything:
 *
 *  - esbuild leaves `chokidar` (ESM-only) and `readdirp` external, but the
 *    package declared no dependencies, so `--browser` failed on every npm
 *    install with "Cannot find package 'chokidar'".
 *  - `review-pr-cli.js` and `run-review.js` are copied into `dist/` but were
 *    missing from `files`, so `review-pr` and `run_review` could not load.
 */
import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';

const ROOT = path.resolve(__dirname, '..', '..', '..');
const readJson = (rel: string) => JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf-8'));

const mcpPkg = readJson('mcp-package/package.json');
const rootPkg = readJson('package.json');

/** `dist/<x>` paths that build-mcp-package.js copies with copyFile(). */
function copiedDistFiles(): string[] {
    const script = fs.readFileSync(path.join(ROOT, 'scripts', 'build-mcp-package.js'), 'utf-8');
    const out: string[] = [];
    for (const m of script.matchAll(/^\s*copyFile\('[^']+',\s*'([^']+)'\)/gm)) out.push(`dist/${m[1]}`);
    return out;
}

/** Union of every `external: [...]` list in esbuild.js, minus the VS Code host module. */
function bundleExternals(): string[] {
    const src = fs.readFileSync(path.join(ROOT, 'esbuild.js'), 'utf-8');
    const names = new Set<string>();
    for (const m of src.matchAll(/external:\s*\[([^\]]*)\]/g)) {
        for (const n of m[1].matchAll(/'([^']+)'/g)) names.add(n[1]);
    }
    names.delete('vscode');
    return [...names].sort();
}

function coveredByFiles(rel: string, files: string[]): boolean {
    return files.some((f) => {
        if (f === rel) return true;
        if (f.endsWith('/**')) return rel.startsWith(f.slice(0, -2));
        return false;
    });
}

describe('@codeatlas/mcp package manifest', () => {
    it('finds the files the build copies (guards the parser below)', () => {
        expect(copiedDistFiles()).toEqual(expect.arrayContaining(['dist/mcp-server.js', 'dist/review-pr-cli.js', 'dist/run-review.js']));
    });

    it('lists every file the build copies into dist/ in `files`', () => {
        const files: string[] = mcpPkg.files;
        const missing = copiedDistFiles().filter((f) => !coveredByFiles(f, files));
        expect(missing).toEqual([]);
    });

    it('declares chokidar with the same range the extension builds against', () => {
        expect(mcpPkg.dependencies?.chokidar).toBe(rootPkg.dependencies.chokidar);
    });

    it('provides every module the bundles leave external, directly or through a declared dependency', () => {
        const declared = Object.keys(mcpPkg.dependencies ?? {});
        const provided = new Set<string>(declared);
        for (const dep of declared) {
            const depPkg = readJson(`node_modules/${dep}/package.json`);
            for (const sub of Object.keys(depPkg.dependencies ?? {})) provided.add(sub);
        }
        const unprovided = bundleExternals().filter((n) => !provided.has(n));
        expect(unprovided).toEqual([]);
    });
});
