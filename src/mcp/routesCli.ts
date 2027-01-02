/**
 * `npx -y @codeatlas/mcp routes [workspace] [--all] [--json]` (F69, 2027-01-02).
 *
 * Indexes the workspace once and prints every HTTP route: method, path, handler and file. `--all` adds the other
 * entry points (jobs, consumers, CLI commands, migrations, screens); `--json` prints an array instead of a table.
 * The index goes to a temporary folder that is removed afterwards, so nothing is written into the project and a
 * running server's `.codeatlas-sa` is never touched. Indexing logs go to stderr; stdout carries only the result.
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

export interface RouteRow {
    method: string;
    route: string;
    handler: string;
    file: string;
    feature?: string;
}

const HTTP_METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS', 'ALL', 'ANY']);

export function parseRoutesArgs(argv: string[]): { workspace: string; all: boolean; json: boolean } | { error: string } {
    let workspace: string | undefined;
    let all = false;
    let json = false;
    for (const a of argv) {
        if (a === '--all') all = true;
        else if (a === '--json') json = true;
        else if (a.startsWith('-')) return { error: `unknown flag ${a}` };
        else if (!workspace) workspace = a;
        else return { error: `unexpected argument ${a}` };
    }
    return { workspace: path.resolve(workspace ?? process.cwd()), all, json };
}

/** Rows from a snapshot's apiIndex: HTTP routes only unless `all`, sorted by path then method. */
export function routeRows(
    apiIndex: Record<string, { method?: string; route?: string; handlerName?: string; filePath?: string; clusterId?: string }>,
    clusters: Record<string, { label?: string }> = {},
    all = false,
): RouteRow[] {
    const rows: RouteRow[] = [];
    for (const a of Object.values(apiIndex ?? {})) {
        const method = String(a.method ?? '').toUpperCase();
        if (!method || (!all && !HTTP_METHODS.has(method))) continue;
        const handlerName = a.handlerName ?? '';
        rows.push({
            method,
            route: a.route ?? '',
            handler: !handlerName || handlerName.startsWith('anonymous@') ? '(inline)' : handlerName,
            file: a.filePath ?? '',
            ...(a.clusterId && clusters[a.clusterId]?.label ? { feature: clusters[a.clusterId].label } : {}),
        });
    }
    rows.sort((x, y) => x.route.localeCompare(y.route) || x.method.localeCompare(y.method) || x.file.localeCompare(y.file));
    return rows;
}

/** Aligned columns: METHOD  path  handler  file. */
export function formatRoutes(rows: RouteRow[]): string {
    const w = (pick: (r: RouteRow) => string) => Math.max(0, ...rows.map((r) => pick(r).length));
    const wm = w((r) => r.method), wr = w((r) => r.route), wh = w((r) => r.handler);
    return rows.map((r) => `${r.method.padEnd(wm)}  ${r.route.padEnd(wr)}  ${r.handler.padEnd(wh)}  ${r.file}`).join('\n') + (rows.length ? '\n' : '');
}

export async function runRoutes(argv: string[], write: (s: string) => boolean = (s) => process.stdout.write(s)): Promise<number> {
    const args = parseRoutesArgs(argv);
    if ('error' in args) {
        process.stderr.write(`routes: ${args.error}\nUsage: npx -y @codeatlas/mcp routes [workspace] [--all] [--json]\n`);
        return 2;
    }
    if (!fs.existsSync(args.workspace) || !fs.statSync(args.workspace).isDirectory()) {
        process.stderr.write(`routes: ${args.workspace} is not a folder\n`);
        return 1;
    }

    const saved = { log: console.log, info: console.info, debug: console.debug, warn: console.warn };
    const toStderr = (...a: unknown[]) => { process.stderr.write(a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ') + '\n'); };
    console.log = toStderr; console.info = toStderr; console.debug = toStderr; console.warn = toStderr;
    const storage = fs.mkdtempSync(path.join(os.tmpdir(), 'codeatlas-routes-'));
    try {
        const { SnapshotStore } = await import('../core/storage/snapshotStore');
        const { SyncOrchestrator } = await import('../core/sync/syncOrchestrator');
        const { CommentStore } = await import('../core/storage/commentStore');
        const store = new SnapshotStore(storage);
        const sync = new SyncOrchestrator(args.workspace, store, new CommentStore([]));
        await sync.initialize();
        const working: any = store.getWorking();
        const rows = routeRows(working.apiIndex ?? {}, working.clusters ?? {}, args.all);
        try { (sync as any).dispose?.(); } catch { /* best-effort */ }
        try { (store as any).close?.(); } catch { /* best-effort */ }
        Object.assign(console, saved);
        if (args.json) {
            write(JSON.stringify(rows, null, 2) + '\n');
        } else {
            const kind = args.all ? 'entry points' : 'routes';
            write(rows.length ? formatRoutes(rows) : '');
            process.stderr.write(`${rows.length} ${kind} in ${args.workspace}\n`);
        }
        return 0;
    } catch (err: any) {
        Object.assign(console, saved);
        process.stderr.write(`routes: ${err?.message ?? err}\n`);
        return 1;
    } finally {
        Object.assign(console, saved);
        try { fs.rmSync(storage, { recursive: true, force: true }); } catch { /* best-effort */ }
    }
}
