/**
 * F69 (2027-01-02): `npx -y @codeatlas/mcp routes [workspace] [--all] [--json]` prints every route of a project in
 * one step. Saturday's answer-engine check found nobody answering "list all API routes in a project automatically";
 * before this, the answer needed the browser view or an MCP client.
 */
import { describe, it, expect, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { parseRoutesArgs, routeRows, formatRoutes, runRoutes } from '../routesCli';

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

const API = {
    a: { method: 'GET', route: '/users', handlerName: 'list', filePath: 'src/users.js', clusterId: 'c1' },
    b: { method: 'POST', route: '/users', handlerName: 'create', filePath: 'src/users.js', clusterId: 'c1' },
    c: { method: 'GET', route: '/', handlerName: 'anonymous@GET:/', filePath: 'src/app.js' },
    d: { method: 'DB_MIGRATION', route: '/migration:001_init', handlerName: 'up', filePath: 'migrations/001_init.js' },
};

describe('routes subcommand (F69)', () => {
    it('parses the workspace and flags', () => {
        expect(parseRoutesArgs([])).toEqual({ workspace: process.cwd(), all: false, json: false });
        expect(parseRoutesArgs(['repo', '--all', '--json'])).toEqual({ workspace: path.resolve('repo'), all: true, json: true });
        expect(parseRoutesArgs(['--nope'])).toEqual({ error: 'unknown flag --nope' });
    });

    it('lists HTTP routes sorted by path then method; --all adds the other entry points', () => {
        const rows = routeRows(API, { c1: { label: 'users' } });
        expect(rows.map((r) => `${r.method} ${r.route} ${r.handler}`)).toEqual(['GET / (inline)', 'GET /users list', 'POST /users create']);
        expect(rows[1].feature).toBe('users');
        expect(routeRows(API, {}, true).map((r) => r.method)).toContain('DB_MIGRATION');
    });

    it('prints aligned columns', () => {
        const text = formatRoutes(routeRows(API, {}));
        const lines = text.trim().split('\n');
        expect(lines).toHaveLength(3);
        expect(lines[1]).toMatch(/^GET\s+\/users\s+list\s+src\/users\.js$/);
        expect(lines[0].indexOf('(inline)')).toBe(lines[1].indexOf('list'));
    });

    it('indexes a real project and prints its routes (table and JSON)', async () => {
        const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'f69-'));
        dirs.push(ws);
        fs.writeFileSync(path.join(ws, 'package.json'), '{"name":"f69","dependencies":{"express":"4"}}');
        fs.mkdirSync(path.join(ws, 'src'));
        fs.writeFileSync(path.join(ws, 'src', 'app.js'), [
            "const express = require('express');",
            'const app = express();',
            "function listUsers(req, res) { res.json([]); }",
            "function createUser(req, res) { res.json(req.body); }",
            "app.get('/users', listUsers);",
            "app.post('/users', createUser);",
            'app.listen(3000);',
        ].join('\n'));
        let out = '';
        const code = await runRoutes([ws], (s: string) => { out += s; return true; });
        expect(code).toBe(0);
        expect(out).toMatch(/GET\s+\/users\s+listUsers\s+src\/app\.js/);
        expect(out).toMatch(/POST\s+\/users\s+createUser\s+src\/app\.js/);
        expect(out).not.toMatch(/\[mcp|\[sync|Sync|bootstrap/i); // indexing logs go to stderr

        let json = '';
        expect(await runRoutes([ws, '--json'], (s: string) => { json += s; return true; })).toBe(0);
        const rows = JSON.parse(json);
        expect(rows).toEqual(expect.arrayContaining([expect.objectContaining({ method: 'GET', route: '/users', handler: 'listUsers', file: 'src/app.js' })]));
        expect(fs.readdirSync(ws).filter((f) => f.startsWith('.codeatlas'))).toEqual([]); // nothing written into the project
    }, 120_000);

    it('fails clearly on a missing folder', async () => {
        let out = '';
        const code = await runRoutes([path.join(os.tmpdir(), 'f69-does-not-exist')], (s: string) => { out += s; return true; });
        expect(code).toBe(1);
    });
});
