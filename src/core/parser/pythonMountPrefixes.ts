/**
 * FastAPI mount prefixes across files (F70, 2027-01-02).
 *
 * A router's own `APIRouter(prefix="/items")` is applied per file by frameworkDetector. A prefix given where the
 * router is mounted, often in another file, was not: full-stack-fastapi-template does
 * `app.include_router(api_router, prefix=settings.API_V1_STR)` in app/main.py, and api_router includes each route
 * module's router, so every route lost `/api/v1`.
 *
 * This pass builds the mount graph from `<parent>.include_router(<child>, prefix=<p>)` calls: a child is a router
 * variable in the same file, an imported name (`from app.api.main import api_router`) or a module attribute
 * (`items.router` after `from app.api.routes import items`). A prefix is a string literal or a name whose value is
 * a unique string constant in the project (`settings.API_V1_STR` → `API_V1_STR: str = "/api/v1"`); anything else
 * (a call, an f-string, several different values) leaves that mount's routes as they are. Prefixes compose through
 * nested mounts. Each route is matched to its router by its decorator (`@router.get(...)`) and gets the router's
 * full mount prefix; `rawRoute` keeps the route as declared, and every run recomputes from it, so the pass is
 * idempotent and follows edits of a mount prefix or of the mount itself.
 */
import * as path from 'path';
import type { ApiRecord } from '../graph/graphTypes';

type Node = string; // `${file}::${var}`
const nodeKey = (file: string, v: string): Node => `${file}::${v}`;

interface ImportBinding {
    /** The module file when the imported name is a module (`from pkg import mod`, `import pkg.mod as m`). */
    moduleFile?: string;
    /** The file and name when the imported name is a value in a module (`from pkg.main import api_router`). */
    valueIn?: { file: string; name: string };
}

function combine(prefix: string, route: string): string {
    const p = prefix.replace(/\/+$/, '');
    if (!p) return route;
    if (!route || route === '/') return p || '/';
    return `${p}/${route.replace(/^\/+/, '')}`;
}

/** The files a dotted module name can be: `a/b/c.py` or `a/b/c/__init__.py`, matched by path suffix. */
function moduleFiles(dotted: string, fromFile: string, level: number, files: Set<string>): string[] {
    const rel = dotted.split('.').filter(Boolean).join('/');
    if (level > 0) {
        let dir = path.posix.dirname(fromFile);
        for (let i = 1; i < level; i++) dir = path.posix.dirname(dir);
        const base = rel ? path.posix.join(dir, rel) : dir;
        return [`${base}.py`, `${base}/__init__.py`].filter((c) => files.has(c));
    }
    if (!rel) return [];
    const hits = [...files].filter((f) => f === `${rel}.py` || f === `${rel}/__init__.py` || f.endsWith(`/${rel}.py`) || f.endsWith(`/${rel}/__init__.py`));
    // Closest to the importing file first (a monorepo can hold several `app` packages).
    const common = (f: string) => {
        const a = f.split('/'), b = fromFile.split('/');
        let n = 0;
        while (n < a.length && n < b.length && a[n] === b[n]) n++;
        return n;
    };
    return hits.sort((x, y) => common(y) - common(x));
}

/** Top-level `a = b` / `a: T = b` and `class X:` attributes `NAME: str = "v"`, by name → string values. */
function stringConstants(files: Map<string, string>): Map<string, Set<string>> {
    const out = new Map<string, Set<string>>();
    const re = /^[ \t]*([A-Za-z_]\w*)[ \t]*(?::[ \t]*[\w.[\], ]+)?[ \t]*=[ \t]*(?:r|u)?(['"])([^'"\n]*)\2[ \t]*(?:#.*)?$/gm;
    for (const code of files.values()) {
        let m: RegExpExecArray | null;
        re.lastIndex = 0;
        while ((m = re.exec(code)) !== null) {
            const set = out.get(m[1]) ?? new Set<string>();
            set.add(m[3]);
            out.set(m[1], set);
        }
    }
    return out;
}

/** The text of a call's arguments starting at the `(` at `open`, or null when unbalanced. */
function callArgs(code: string, open: number): string | null {
    let depth = 0;
    for (let i = open; i < code.length; i++) {
        const c = code[i];
        if (c === '(') depth++;
        else if (c === ')') {
            depth--;
            if (depth === 0) return code.slice(open + 1, i);
        } else if (c === '"' || c === "'") {
            const end = code.indexOf(c, i + 1);
            if (end < 0) return null;
            i = end;
        }
    }
    return null;
}

/** Split call arguments at top-level commas. */
function splitArgs(args: string): string[] {
    const out: string[] = [];
    let depth = 0, start = 0;
    for (let i = 0; i < args.length; i++) {
        const c = args[i];
        if (c === '(' || c === '[' || c === '{') depth++;
        else if (c === ')' || c === ']' || c === '}') depth--;
        else if (c === ',' && depth === 0) {
            out.push(args.slice(start, i).trim());
            start = i + 1;
        } else if (c === '"' || c === "'") {
            const end = args.indexOf(c, i + 1);
            if (end > 0) i = end;
        }
    }
    const last = args.slice(start).trim();
    if (last) out.push(last);
    return out;
}

export function applyPythonMountPrefixes(apiIndex: Record<string, ApiRecord>, pyFiles: Map<string, string>): Record<string, ApiRecord> {
    if (pyFiles.size === 0) return apiIndex;
    const files = new Set(pyFiles.keys());
    let constants: Map<string, Set<string>> | undefined; // scanned only if a prefix names a constant

    const imports = new Map<string, Map<string, ImportBinding>>();
    const routerVars = new Map<string, Set<string>>();
    const edges: Array<{ parent: Node; child: Node; prefix: string | null }> = [];

    for (const [file, code] of pyFiles) {
        if (!code.includes('include_router') && !/\b(?:APIRouter|FastAPI)\s*\(/.test(code)) continue;
        const binds = new Map<string, ImportBinding>();
        // from X import a, b as c   |   from X import (a, b)
        const fromRe = /^[ \t]*from[ \t]+(\.*)([\w.]*)[ \t]+import[ \t]+(\([^)]*\)|[^\n#]+)/gm;
        let m: RegExpExecArray | null;
        while ((m = fromRe.exec(code)) !== null) {
            const level = m[1].length;
            const mod = m[2];
            const names = m[3].replace(/[()\n\\]/g, ' ').split(',').map((s) => s.trim()).filter(Boolean);
            const baseFile = moduleFiles(mod, file, level, files)[0];
            for (const n of names) {
                const [name, alias] = n.split(/\s+as\s+/).map((s) => s.trim());
                if (!name || name === '*') continue;
                const sub = moduleFiles(mod ? `${mod}.${name}` : name, file, level, files)[0];
                binds.set(alias || name, sub ? { moduleFile: sub } : baseFile ? { valueIn: { file: baseFile, name } } : {});
            }
        }
        // import a.b.c as d
        const impRe = /^[ \t]*import[ \t]+([\w.]+)[ \t]+as[ \t]+(\w+)/gm;
        while ((m = impRe.exec(code)) !== null) {
            const f = moduleFiles(m[1], file, 0, files)[0];
            if (f) binds.set(m[2], { moduleFile: f });
        }
        imports.set(file, binds);

        const vars = new Set<string>();
        const varRe = /^[ \t]*(\w+)[ \t]*(?::[ \t]*\w+)?[ \t]*=[ \t]*(?:fastapi\.)?(?:APIRouter|FastAPI)[ \t]*\(/gm;
        while ((m = varRe.exec(code)) !== null) vars.add(m[1]);
        routerVars.set(file, vars);
    }

    const resolveChild = (file: string, expr: string): Node | null => {
        const binds = imports.get(file) ?? new Map<string, ImportBinding>();
        const parts = expr.split('.');
        if (parts.length === 1) {
            if (routerVars.get(file)?.has(expr)) return nodeKey(file, expr);
            const b = binds.get(expr);
            if (b?.valueIn) return nodeKey(b.valueIn.file, b.valueIn.name);
            return null;
        }
        if (parts.length === 2) {
            const b = binds.get(parts[0]);
            if (b?.moduleFile) return nodeKey(b.moduleFile, parts[1]);
        }
        return null;
    };
    const resolvePrefix = (expr: string | undefined): string | null => {
        if (expr === undefined) return '';
        const lit = expr.match(/^(?:r|u)?(['"])([^'"]*)\1$/);
        if (lit) return lit[2];
        const name = expr.match(/^(?:[A-Za-z_]\w*\.)*([A-Za-z_]\w*)$/);
        if (name) {
            constants ??= stringConstants(pyFiles);
            const values = constants.get(name[1]);
            if (values && values.size === 1) return [...values][0];
        }
        return null;
    };

    for (const [file, code] of pyFiles) {
        if (!code.includes('include_router')) continue;
        const callRe = /\b(\w+)\s*\.\s*include_router\s*\(/g;
        let m: RegExpExecArray | null;
        while ((m = callRe.exec(code)) !== null) {
            // Skip a commented-out mount (`# app.include_router(...)`).
            const lineStart = code.lastIndexOf('\n', m.index) + 1;
            if (code.slice(lineStart, m.index).includes('#')) continue;
            const args = callArgs(code, m.index + m[0].length - 1);
            if (args === null) continue;
            const list = splitArgs(args);
            const childExpr = list.find((a) => !/^\w+\s*=/.test(a));
            const prefixArg = list.find((a) => /^prefix\s*=/.test(a))?.replace(/^prefix\s*=\s*/, '');
            if (!childExpr || !/^[\w.]+$/.test(childExpr)) continue;
            const child = resolveChild(file, childExpr);
            if (!child) continue;
            edges.push({ parent: nodeKey(file, m[1]), child, prefix: resolvePrefix(prefixArg) });
        }
    }
    // No mounts: still undo prefixes this pass added before (a mount removed), else nothing to do.
    if (edges.length === 0 && !Object.values(apiIndex).some((a) => a.rawRoute !== undefined && a.filePath.endsWith('.py'))) return apiIndex;

    const byChild = new Map<Node, Array<{ parent: Node; prefix: string | null }>>();
    for (const e of edges) byChild.set(e.child, [...(byChild.get(e.child) ?? []), { parent: e.parent, prefix: e.prefix }]);
    // Full prefix of a router: null when any mount on its first path is unreadable (then nothing is added).
    const memo = new Map<Node, string | null>();
    const fullPrefix = (n: Node, seen: Set<Node>): string | null => {
        if (memo.has(n)) return memo.get(n)!;
        const parents = byChild.get(n);
        if (!parents || seen.has(n)) return '';
        seen.add(n);
        const first = parents[0];
        const up = fullPrefix(first.parent, seen);
        seen.delete(n);
        const out = up === null || first.prefix === null ? null : combine(up, first.prefix);
        memo.set(n, out);
        return out;
    };

    // The decorator a route was read from: its anchor span starts at the decorator's `@` (frameworkDetector.addApi).
    const decoratorVar = (api: ApiRecord): string | null => {
        const code = pyFiles.get(api.filePath);
        const anchor = api.anchor as { span?: { start?: number }; startLine?: number } | undefined;
        if (!code) return null;
        let offset = anchor?.span?.start;
        if (offset === undefined && anchor?.startLine) {
            offset = 0;
            for (let i = 1; i < anchor.startLine; i++) offset = code.indexOf('\n', offset) + 1;
        }
        if (offset === undefined || offset < 0) return null;
        const lineStart = code.lastIndexOf('\n', offset - 1) + 1;
        const lineEnd = code.indexOf('\n', offset);
        const line = code.slice(lineStart, lineEnd < 0 ? undefined : lineEnd);
        const d = line.match(/@\s*(\w+)\s*\.\s*(?:get|post|put|patch|delete|options|head|api_route|websocket|route)\s*\(/);
        return d ? d[1] : null;
    };

    const patched: Record<string, ApiRecord> = {};
    for (const [apiId, api] of Object.entries(apiIndex)) {
        if (!api.filePath.endsWith('.py')) { patched[apiId] = api; continue; }
        // Recompute from the route as declared, so an edit of a mount prefix (or of the mount itself) is followed.
        const declared = api.rawRoute ?? api.route;
        const v = decoratorVar(api);
        // No decorator at the anchor (a kept record whose offset an edit shifted) or an unreadable prefix: keep the
        // record as it is. Only a router known to have no mount loses a prefix added earlier.
        if (!v) { patched[apiId] = api; continue; }
        const prefix = fullPrefix(nodeKey(api.filePath, v), new Set());
        if (prefix === null) { patched[apiId] = api; continue; }
        const route = prefix ? combine(prefix, declared) : declared;
        if (route === api.route) { patched[apiId] = api; continue; }
        // Keep everything after the route (file, handler and any `#n` occurrence suffix).
        const head = `${api.method}:${api.route}`;
        const newId = apiId.startsWith(head) ? `${api.method}:${route}${apiId.slice(head.length)}` : `${api.method}:${route}::${api.filePath}::${api.handlerName}`;
        const next: ApiRecord = { ...api, apiId: newId, route };
        if (prefix) next.rawRoute = declared;
        else delete next.rawRoute;
        patched[newId] = next;
    }
    return patched;
}
