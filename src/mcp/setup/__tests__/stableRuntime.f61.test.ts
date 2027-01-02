/**
 * F61 (2026-12-31): `npx -y @codeatlas/mcp setup` installed a background service whose command pointed into npm's
 * npx cache (`…/_npx/<hash>/node_modules/@codeatlas/mcp/dist/mcp-server.js`). npm may clean that cache at any time,
 * and the service then fails at every login. The service now runs from a copy under
 * ~/.config/codeatlas/runtime/<version>/, made once per version.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { stableServerPath } from '../stableRuntime';

let tmp: string;
let home: string;
beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'codeatlas-f61-'));
    home = path.join(tmp, 'home');
    fs.mkdirSync(home);
});
afterEach(() => { fs.rmSync(tmp, { recursive: true, force: true }); });

function fakeNpxInstall(version: string): string {
    const nm = path.join(tmp, 'npm-cache', '_npx', 'a1b2c3', 'node_modules');
    const pkg = path.join(nm, '@codeatlas', 'mcp');
    fs.mkdirSync(path.join(pkg, 'dist'), { recursive: true });
    fs.writeFileSync(path.join(pkg, 'package.json'), JSON.stringify({ name: '@codeatlas/mcp', version }));
    fs.writeFileSync(path.join(pkg, 'dist', 'mcp-server.js'), '#!/usr/bin/env node\n');
    fs.mkdirSync(path.join(nm, 'chokidar'), { recursive: true });
    fs.writeFileSync(path.join(nm, 'chokidar', 'package.json'), '{"name":"chokidar"}');
    return path.join(pkg, 'dist', 'mcp-server.js');
}

describe('stable runtime for the background service (F61)', () => {
    it('copies an npx-cache install, with its dependencies, to ~/.config/codeatlas/runtime/<version>', () => {
        const js = fakeNpxInstall('5.9.9');
        const r = stableServerPath(js, home);
        const root = path.join(home, '.config', 'codeatlas', 'runtime', '5.9.9');
        expect(r.path).toBe(path.join(root, 'node_modules', '@codeatlas', 'mcp', 'dist', 'mcp-server.js'));
        expect(r.copiedTo).toBe(root);
        expect(fs.existsSync(r.path)).toBe(true);
        expect(fs.existsSync(path.join(root, 'node_modules', 'chokidar', 'package.json'))).toBe(true);
        expect(r.path.includes(`${path.sep}_npx${path.sep}`)).toBe(false);
    });

    it('copies once per version', () => {
        const js = fakeNpxInstall('5.9.9');
        const first = stableServerPath(js, home);
        const marker = path.join(path.dirname(first.path), 'marker');
        fs.writeFileSync(marker, 'kept');
        const second = stableServerPath(js, home);
        expect(second.path).toBe(first.path);
        expect(fs.existsSync(marker)).toBe(true);
    });

    it('leaves a path outside the npx cache as it is (a local npm install is stable)', () => {
        const local = path.join(tmp, 'repo', 'node_modules', '@codeatlas', 'mcp', 'dist', 'mcp-server.js');
        fs.mkdirSync(path.dirname(local), { recursive: true });
        fs.writeFileSync(local, '');
        expect(stableServerPath(local, home)).toEqual({ path: local });
        expect(fs.existsSync(path.join(home, '.config'))).toBe(false);
    });

    it('removes older versions no service uses, keeps one a service still runs from', () => {
        const root = path.join(home, '.config', 'codeatlas', 'runtime');
        for (const v of ['5.9.7', '5.9.8']) fs.mkdirSync(path.join(root, v, 'node_modules'), { recursive: true });
        const agents = path.join(home, 'Library', 'LaunchAgents');
        fs.mkdirSync(agents, { recursive: true });
        fs.writeFileSync(path.join(agents, 'com.codeatlas.codeatlas-mcp-abc.plist'), `<string>${path.join(root, '5.9.7', 'node_modules', '@codeatlas', 'mcp', 'dist', 'mcp-server.js')}</string>`);
        stableServerPath(fakeNpxInstall('5.9.9'), home);
        expect(fs.readdirSync(root).sort()).toEqual(['5.9.7', '5.9.9']);
    });
});
