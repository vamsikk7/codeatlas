/**
 * tier1Tools.test.ts — unit tests for Tier 1 MCP additions:
 * getFunctionSource, getApiSurfaceDiff, getPreEditBrief, getHealthReport,
 * traceCallPath.
 */
import { describe, it, expect } from 'vitest';
import type { Snapshot } from '../../core/graph/graphTypes';
import {
    getFunctionSource,
    getApiSurfaceDiff,
    getPreEditBrief,
    getHealthReport,
} from '../contextPack';
import { traceCallPath } from '../callPath';

function makeSnapshot(): Snapshot {
    return {
        files: {
            'src/auth.ts': {
                path: 'src/auth.ts', hash: 'h1', mtime: 0,
                symbols: {
                    functions: [
                        { name: 'getCurrentUser', kind: 'function', span: { start: 0, end: 50 }, signature: 'function getCurrentUser(id)', bodyText: 'return findOne(id)', stableKey: 'k1', calls: ['findOne'] },
                        { name: 'createUser', kind: 'function', span: { start: 60, end: 110 }, signature: 'function createUser(d)', bodyText: 'return insert(d)', stableKey: 'k2', calls: ['insert'] },
                    ],
                    variables: [],
                    imports: [{ source: './db', specifiers: [{ local: 'findOne', imported: 'findOne' }], span: { start: 0, end: 1 }, stableKey: 'i1' }],
                },
            },
            'src/db.ts': {
                path: 'src/db.ts', hash: 'h2', mtime: 0,
                symbols: {
                    functions: [
                        { name: 'findOne', kind: 'function', span: { start: 0, end: 50 }, signature: 'function findOne(id)', bodyText: 'return db.query(...)', stableKey: 'k3' },
                    ],
                    variables: [], imports: [],
                },
            },
        },
        apiIndex: {
            'GET:/user::src/auth.ts::getCurrentUser': {
                apiId: 'GET:/user::src/auth.ts::getCurrentUser',
                method: 'GET', route: '/user', handlerName: 'getCurrentUser', filePath: 'src/auth.ts',
                anchor: { filePath: 'src/auth.ts', span: { start: 0, end: 50 } },
                meta: { auth: 'required', middlewares: ['auth.required'] },
            },
            'POST:/users::src/auth.ts::createUser': {
                apiId: 'POST:/users::src/auth.ts::createUser',
                method: 'POST', route: '/users', handlerName: 'createUser', filePath: 'src/auth.ts',
                anchor: { filePath: 'src/auth.ts', span: { start: 60, end: 110 } },
            },
        },
        graphs: {
            'sequence:src/auth.ts:getCurrentUser': {
                graphId: 'sequence:src/auth.ts:getCurrentUser',
                type: 'sequence',
                nodes: [
                    { id: 'p1', type: 'participant', label: 'API Client', subtitle: '«actor»' },
                    { id: 'p2', type: 'participant', label: 'db.ts', subtitle: '«module»', anchor: { filePath: 'src/db.ts' } },
                ],
                edges: [], anchors: {}, meta: {},
            },
        },
        clusters: {
            'cluster:auth': { id: 'cluster:auth', label: 'auth', files: ['src/auth.ts'], entryPoints: [], internalCallCount: 0, externalCallCount: 0 },
            'cluster:db': { id: 'cluster:db', label: 'db', files: ['src/db.ts'], entryPoints: [], internalCallCount: 0, externalCallCount: 0 },
        },
        callGraph: {
            version: 2,
            nodes: {
                'src/auth.ts::getCurrentUser': {
                    key: 'src/auth.ts::getCurrentUser',
                    filePath: 'src/auth.ts', functionName: 'getCurrentUser',
                    calls: ['src/db.ts::findOne'], calledBy: [],
                    callEdges: [{ key: 'src/db.ts::findOne', confidence: 0.9, kind: 'calls' }],
                },
                'src/db.ts::findOne': {
                    key: 'src/db.ts::findOne',
                    filePath: 'src/db.ts', functionName: 'findOne',
                    calls: [], calledBy: ['src/auth.ts::getCurrentUser'],
                    callEdges: [],
                },
            },
            edges: [
                { callerKey: 'src/auth.ts::getCurrentUser', calleeKey: 'src/db.ts::findOne', confidence: 0.9, kind: 'calls' },
            ],
        },
        health: {
            deadFunctions: ['src/utils.ts::helper'],
            godFiles: [],
            highCouplingFiles: ['src/orchestrator.ts'],
            cyclicDependencies: [['a.ts', 'b.ts', 'a.ts']],
            orphanedClusters: ['cluster:legacy'],
        },
    };
}

describe('getFunctionSource', () => {
    const FAKE_SOURCE = 'function getCurrentUser(id) { return findOne(id); }\n\n// pad\nfunction createUser(d) { return insert(d); }';

    it('returns the function slice with line range', () => {
        const result = getFunctionSource(makeSnapshot(), 'src/auth.ts', 'getCurrentUser', () => FAKE_SOURCE);
        expect(result).not.toBeNull();
        expect(result!.kind).toBe('function');
        expect(result!.signature).toContain('getCurrentUser');
        expect(result!.lineRange?.startLine).toBe(1);
    });

    it('falls back to signature+bodyText when content is unavailable', () => {
        const result = getFunctionSource(makeSnapshot(), 'src/auth.ts', 'getCurrentUser', () => undefined);
        expect(result).not.toBeNull();
        expect(result!.source).toContain('function getCurrentUser');
        expect(result!.source).toContain('return findOne');
    });

    it('returns null for unknown file or symbol', () => {
        expect(getFunctionSource(makeSnapshot(), 'src/missing.ts', 'fn', () => '')).toBeNull();
        expect(getFunctionSource(makeSnapshot(), 'src/auth.ts', 'doesNotExist', () => '')).toBeNull();
    });
});

// F14 (2026-12-28): list_entrypoints hands an agent (filePath, handlerName), and
// get_function_source must resolve that pair. The QA probe found it failing in 9
// of 15 workspaces: class methods stored class-qualified (Spring, Rails, Nest,
// ASP.NET), handlers living in an imported module (Express), handlers in another
// file with no import (Vapor), and anonymous closures (Laravel, Ktor).
describe('getFunctionSource — resolving entry-point handlers (F14)', () => {
    const fn = (name: string, start: number, end: number) => ({ name, kind: 'function' as const, span: { start, end }, signature: `${name}()`, bodyText: '', stableKey: name });
    const file = (path: string, functions: any[], imports: any[] = []) => ({ path, hash: path, mtime: 0, symbols: { functions, variables: [], imports } });
    const snap = (files: Record<string, any>, apiIndex: Record<string, any> = {}): Snapshot =>
        ({ files, apiIndex, graphs: {} } as unknown as Snapshot);

    it('resolves a bare method name to its class-qualified symbol in the same file', () => {
        const s = snap({ 'WelcomeController.java': file('WelcomeController.java', [fn('WelcomeController', 0, 0), fn('WelcomeController.welcome', 10, 40)]) });
        const r = getFunctionSource(s, 'WelcomeController.java', 'welcome', () => 'x'.repeat(10) + 'String welcome() { return "welcome"; }');
        expect(r?.name).toBe('WelcomeController.welcome');
        expect(r?.resolvedVia).toBe('class-member');
    });

    it('follows the route file\'s relative import to the module that defines the handler', () => {
        const s = snap({
            'src/routes/users.js': file('src/routes/users.js', [], [{ source: '../controllers/users', specifiers: [{ local: 'usersController', imported: 'usersController' }], span: { start: 0, end: 0 }, stableKey: 'i' }]),
            'src/controllers/users.js': file('src/controllers/users.js', [fn('deleteUser', 0, 30)]),
        });
        const r = getFunctionSource(s, 'src/routes/users.js', 'deleteUser', () => 'function deleteUser(req, res) {}');
        expect(r?.filePath).toBe('src/controllers/users.js');
        expect(r?.resolvedVia).toBe('import');
    });

    it('falls back to the one function in the workspace with that name', () => {
        const s = snap({
            'Sources/App/routes.swift': file('Sources/App/routes.swift', [fn('routes', 0, 10)]),
            'Sources/App/Controllers/TodoController.swift': file('Sources/App/Controllers/TodoController.swift', [fn('TodoController.delete', 0, 20)]),
        });
        const r = getFunctionSource(s, 'Sources/App/routes.swift', 'delete', () => 'func delete(req: Request)');
        expect(r?.filePath).toBe('Sources/App/Controllers/TodoController.swift');
        expect(r?.resolvedVia).toBe('workspace-unique');
    });

    it('does not guess when several workspace functions share the name', () => {
        const s = snap({
            'a/routes.swift': file('a/routes.swift', []),
            'a/X.swift': file('a/X.swift', [fn('X.delete', 0, 5)]),
            'a/Y.swift': file('a/Y.swift', [fn('Y.delete', 0, 5)]),
        });
        expect(getFunctionSource(s, 'a/routes.swift', 'delete', () => 'zzzzz')).toBeNull();
    });

    // Java/Ruby/C#/Swift symbols arrive with an empty span ({0,0}); slicing it
    // returned an empty `source` even when the symbol was found.
    it('locates a symbol with an empty span by its signature and returns the real body', () => {
        const java = 'package x;\n\n@Controller\nclass WelcomeController {\n\n\t@GetMapping("/")\n\tpublic String welcome() {\n\t\treturn "welcome";\n\t}\n\n}\n';
        const s = snap({ 'WelcomeController.java': file('WelcomeController.java', [{ ...fn('WelcomeController.welcome', 0, 0), signature: '@GetMapping("/")\nString welcome()' }]) });
        const r = getFunctionSource(s, 'WelcomeController.java', 'welcome', () => java);
        expect(r?.source).toContain('return "welcome";');
        expect(r?.source.trim().endsWith('}')).toBe(true);
        expect(r?.lineRange?.startLine).toBe(7);
    });

    it('locates an empty-span symbol whose stored signature omits the parameters (Swift)', () => {
        const swift = 'final class TodoController {\n    func index(_ req: Request) throws -> Future<[Todo]> {\n        return Todo.query(on: req).all()\n    }\n\n    func delete(_ req: Request) throws -> Future<HTTPStatus> {\n        return req.parameters.next(Todo.self).flatMap { todo in\n            return todo.delete(on: req)\n        }.transform(to: .ok)\n    }\n}\n';
        const s = snap({ 'TodoController.swift': file('TodoController.swift', [{ ...fn('TodoController.delete', 0, 0), signature: 'func delete()' }]) });
        const r = getFunctionSource(s, 'TodoController.swift', 'delete', () => swift);
        expect(r?.source).toContain('func delete(_ req: Request)');
        expect(r?.source).toContain('.transform(to: .ok)');
        expect(r?.source).not.toContain('func index');
    });

    it('returns the closure body for an anonymous handler from its API anchor', () => {
        const php = "<?php\nRoute::get('/', function () {\n    return view('welcome');\n});\n";
        const start = php.indexOf('Route::get');
        const s = snap(
            { 'routes/web.php': file('routes/web.php', []) },
            { 'GET:/::routes/web.php::anonymous@GET:/': { apiId: 'GET:/::routes/web.php::anonymous@GET:/', method: 'GET', route: '/', handlerName: 'anonymous@GET:/', filePath: 'routes/web.php', anchor: { filePath: 'routes/web.php', span: { start, end: start + 1 } } } },
        );
        const r = getFunctionSource(s, 'routes/web.php', 'anonymous@GET:/', () => php);
        expect(r?.resolvedVia).toBe('anchor');
        expect(r?.source).toContain("return view('welcome');");
        expect(r?.source.trim().endsWith('}')).toBe(true);
    });

    // F44 (2026-12-30): handlers that are not functions in their file. The
    // release probe got "Function not found" for both shapes below, with the
    // anchors the parsers really store (one character, at the registration).
    const apiAt = (filePath: string, handlerName: string, start: number) => ({
        [`ANY:/x::${filePath}::${handlerName}`]: { apiId: `ANY:/x::${filePath}::${handlerName}`, method: 'ANY', route: '/x', handlerName, filePath, anchor: { filePath, symbol: handlerName, span: { start, end: start + 1 } } },
    });

    it('returns the registration for a wrapped default export (Next.js + tRPC)', () => {
        const ts = "import * as trpcNext from '@trpc/server/adapters/next';\nimport { appRouter } from '~/server/routers/_app';\n\nexport default trpcNext.createNextApiHandler({\n  router: appRouter,\n  // don't log here\n  onError({ error }) {\n    console.error(error);\n  },\n});\n";
        const fp = 'src/pages/api/trpc/[trpc].ts';
        const s = snap({ [fp]: file(fp, []) }, apiAt(fp, 'createNextApiHandler', ts.indexOf('export default')));
        const r = getFunctionSource(s, fp, 'createNextApiHandler', () => ts);
        expect(r?.resolvedVia).toBe('anchor');
        expect(r?.source.startsWith('export default trpcNext.createNextApiHandler({')).toBe(true);
        expect(r?.source).toContain('console.error(error);');
        expect(r?.source.endsWith('});')).toBe(true);
        expect(r?.lineRange).toEqual({ startLine: 4, endLine: 10 });
    });

    it('returns the mount line for a nested router (axum `.nest("/a", b)`)', () => {
        const rs = 'fn app() -> Router {\n    let c = Router::new().route("/c", get(|| async {}));\n    let b = Router::new().nest("/b", c);\n    Router::new().nest("/a", b)\n}\n';
        const fp = 'axum/benches/benches.rs';
        const start = rs.indexOf('.nest("/a"');
        const s = snap({ [fp]: file(fp, []) }, apiAt(fp, 'b', start));
        const r = getFunctionSource(s, fp, 'b', () => rs);
        expect(r?.resolvedVia).toBe('anchor');
        expect(r?.source).toBe('Router::new().nest("/a", b)');
        expect(r?.lineRange?.startLine).toBe(4);
    });

    it('still returns null when no entry point in the file has that handler', () => {
        const fp = 'src/app.ts';
        const s = snap({ [fp]: file(fp, []) }, apiAt(fp, 'other', 0));
        expect(getFunctionSource(s, fp, 'createNextApiHandler', () => 'export default x;\n')).toBeNull();
    });
});

describe('getApiSurfaceDiff', () => {
    it('reports added/removed/contractChanges between snapshots', () => {
        const working = makeSnapshot();
        const baseline = makeSnapshot();
        // Add a new route in working, remove POST /users from working.
        working.apiIndex['DELETE:/user::src/auth.ts::deleteUser'] = {
            apiId: 'DELETE:/user::src/auth.ts::deleteUser',
            method: 'DELETE', route: '/user', handlerName: 'deleteUser', filePath: 'src/auth.ts',
            anchor: { filePath: 'src/auth.ts' },
            meta: { auth: 'required' },
        };
        delete working.apiIndex['POST:/users::src/auth.ts::createUser'];
        // Change the contract on GET /user: drop auth.required.
        working.apiIndex['GET:/user::src/auth.ts::getCurrentUser'].meta = { auth: 'optional', middlewares: ['auth.optional'] };

        const diff = getApiSurfaceDiff(working, baseline);
        expect(diff.counts.added).toBe(1);
        expect(diff.counts.removed).toBe(1);
        expect(diff.counts.contractChanges).toBe(1);
        expect(diff.added[0].route).toBe('/user');
        expect(diff.added[0].method).toBe('DELETE');
        expect(diff.removed[0].route).toBe('/users');
        const change = diff.contractChanges[0];
        expect(change.previousAuth).toBe('required');
        expect(change.currentAuth).toBe('optional');
    });

    it('returns empty counts when snapshots are identical', () => {
        const snap = makeSnapshot();
        const diff = getApiSurfaceDiff(snap, snap);
        expect(diff.counts).toEqual({ added: 0, removed: 0, contractChanges: 0 });
    });
});

describe('getPreEditBrief', () => {
    it('returns a comprehensive brief with source, impact, siblings, imports', () => {
        const snap = makeSnapshot();
        const brief = getPreEditBrief(snap, snap, 'src/auth.ts', 'getCurrentUser', () => 'function getCurrentUser(id){return findOne(id)}');
        expect(brief).not.toBeNull();
        expect(brief!.target.filePath).toBe('src/auth.ts');
        expect(brief!.target.symbolName).toBe('getCurrentUser');
        expect(brief!.source).not.toBeNull();
        expect(brief!.siblingFunctions).toContain('createUser');
        expect(brief!.importsUsed).toContain('./db');
        expect(brief!.approximateTokens).toBeGreaterThan(0);
    });

    it('handles file-only brief (no symbol)', () => {
        const snap = makeSnapshot();
        const brief = getPreEditBrief(snap, snap, 'src/auth.ts', undefined, () => '');
        expect(brief).not.toBeNull();
        expect(brief!.source).toBeUndefined();
    });

    it('returns null for unknown file', () => {
        const snap = makeSnapshot();
        expect(getPreEditBrief(snap, snap, 'src/missing.ts', undefined, () => '')).toBeNull();
    });

    it('surfaces diff when file hash differs from baseline', () => {
        const working = makeSnapshot();
        const baseline = makeSnapshot();
        working.files['src/auth.ts'].hash = 'h-new';
        const brief = getPreEditBrief(working, baseline, 'src/auth.ts', 'getCurrentUser', () => '');
        expect(brief!.diff?.fileChanged).toBe(true);
        expect(brief!.diff?.hash).toBe('h-new');
        expect(brief!.diff?.baselineHash).toBe('h1');
    });
});

describe('getHealthReport', () => {
    it('returns the snapshot health report', () => {
        const report = getHealthReport(makeSnapshot());
        expect(report).not.toBeNull();
        expect(report!.deadFunctions).toContain('src/utils.ts::helper');
        expect(report!.highCouplingFiles).toContain('src/orchestrator.ts');
    });

    it('returns null when health is missing', () => {
        const snap = makeSnapshot();
        delete snap.health;
        expect(getHealthReport(snap)).toBeNull();
    });
});

describe('traceCallPath', () => {
    it('finds a direct one-hop path', () => {
        const result = traceCallPath(makeSnapshot(), 'src/auth.ts', 'getCurrentUser', 'src/db.ts', 'findOne');
        expect(result.path).toHaveLength(1);
        expect(result.path[0].toFunction).toBe('findOne');
        expect(result.path[0].kind).toBe('calls');
        expect(result.path[0].confidence).toBe(0.9);
    });

    it('returns empty path when no route exists', () => {
        const result = traceCallPath(makeSnapshot(), 'src/auth.ts', 'createUser', 'src/db.ts', 'findOne');
        // createUser has no call graph edge to findOne in this fixture.
        expect(result.path).toHaveLength(0);
    });

    it('returns empty for unknown endpoints', () => {
        const result = traceCallPath(makeSnapshot(), 'src/missing.ts', 'fn', 'src/db.ts', 'findOne');
        expect(result.path).toHaveLength(0);
        expect(result.visited).toBe(0);
    });

    it('truncates at maxDepth', () => {
        // Pathological: search a depth of 0 → should fail to reach
        const result = traceCallPath(makeSnapshot(), 'src/auth.ts', 'getCurrentUser', 'src/db.ts', 'findOne', 0);
        // depth 0 means we cannot expand from source; path empty, truncated.
        expect(result.path).toHaveLength(0);
        expect(result.truncated).toBe(true);
    });
});
