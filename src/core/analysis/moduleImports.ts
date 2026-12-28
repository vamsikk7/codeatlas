/**
 * Resolve a file's RELATIVE imports to workspace files in a snapshot.
 * Shared by the health analyzer (F7: handlers reached through an imported
 * module are not dead) and MCP get_function_source (F14: find the module that
 * defines an entry point's handler).
 */
import type { Snapshot } from '../graph/graphTypes';

const MODULE_EXTENSIONS = ['', '.js', '.ts', '.jsx', '.tsx', '.mjs', '.cjs', '/index.js', '/index.ts', '/index.jsx', '/index.tsx'];

/**
 * Workspace files that `fromFile` imports through a RELATIVE specifier
 * (`./x`, `../y/z`), resolved against the snapshot's file set with the usual
 * JS/TS extension and index fallbacks. Bare package imports are ignored.
 */
export function importedModuleFiles(snapshot: Snapshot, fromFile: string): string[] {
    const record = snapshot.files?.[fromFile];
    const imports = record?.symbols?.imports ?? [];
    if (imports.length === 0) return [];
    const dir = fromFile.includes('/') ? fromFile.slice(0, fromFile.lastIndexOf('/')) : '';
    const out: string[] = [];
    for (const imp of imports) {
        const source = imp.source ?? '';
        if (!source.startsWith('.')) continue;
        const joined = (dir ? `${dir}/${source}` : source).split('/');
        const parts: string[] = [];
        for (const seg of joined) {
            if (seg === '' || seg === '.') continue;
            if (seg === '..') parts.pop(); else parts.push(seg);
        }
        const base = parts.join('/');
        for (const ext of MODULE_EXTENSIONS) {
            if (snapshot.files[base + ext]) { out.push(base + ext); break; }
        }
    }
    return out;
}
