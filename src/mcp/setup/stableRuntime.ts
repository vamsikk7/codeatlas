/**
 * Where the background service runs CodeAtlas from (F61, 2027-01-02).
 *
 * `npx -y @codeatlas/mcp setup` runs from npm's npx cache (`…/_npx/<hash>/node_modules/@codeatlas/mcp/…`), and the
 * service's command used to point there. npm may clean that cache at any time; the service then fails at every
 * login. When the running copy is in the npx cache, the cache's node_modules (the package and its dependencies) is
 * copied once per version to ~/.config/codeatlas/runtime/<version>/ and the service points at that copy. A local
 * `npm install` (node_modules in the repository) is already stable and is used as it is.
 *
 * Each copy is about 34 MB. After a copy, older version folders that no installed service file references are
 * removed; one that another workspace's service still runs from is kept.
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { assertSafeWrite } from './testGuard';

export function stableServerPath(mcpServerJs: string, homeDir: string = os.homedir()): { path: string; copiedTo?: string } {
    const resolved = path.resolve(mcpServerJs);
    if (!resolved.split(path.sep).includes('_npx')) return { path: mcpServerJs };
    const pkgDir = path.resolve(path.dirname(resolved), '..'); // …/node_modules/@codeatlas/mcp
    const nodeModules = path.resolve(pkgDir, '..', '..'); // …/node_modules
    if (path.basename(nodeModules) !== 'node_modules') return { path: mcpServerJs };

    let version = 'unknown';
    try {
        version = String(JSON.parse(fs.readFileSync(path.join(pkgDir, 'package.json'), 'utf-8')).version || 'unknown');
    } catch { /* keep 'unknown' */ }
    const dest = path.join(homeDir, '.config', 'codeatlas', 'runtime', version);
    const destJs = path.join(dest, 'node_modules', path.relative(nodeModules, resolved));
    if (fs.existsSync(destJs)) return { path: destJs, copiedTo: dest };

    assertSafeWrite(dest);
    const staging = `${dest}.tmp-${process.pid}`;
    fs.rmSync(staging, { recursive: true, force: true });
    fs.mkdirSync(staging, { recursive: true });
    fs.cpSync(nodeModules, path.join(staging, 'node_modules'), { recursive: true });
    fs.rmSync(dest, { recursive: true, force: true });
    fs.renameSync(staging, dest);
    try { pruneRuntimes(path.dirname(dest), version, homeDir); } catch { /* best-effort */ }
    return { path: destJs, copiedTo: dest };
}

/** Service files setup writes (LaunchAgents, systemd user units, Windows task XML), read as text. */
function serviceFileTexts(homeDir: string): string[] {
    const xdg = process.env.XDG_CONFIG_HOME && process.env.XDG_CONFIG_HOME.length > 0 ? process.env.XDG_CONFIG_HOME : path.join(homeDir, '.config');
    const dirs = [path.join(homeDir, 'Library', 'LaunchAgents'), path.join(xdg, 'systemd', 'user'), path.join(homeDir, '.config', 'codeatlas', 'logs')];
    const out: string[] = [];
    for (const d of dirs) {
        let names: string[] = [];
        try { names = fs.readdirSync(d); } catch { continue; }
        for (const n of names) {
            if (!n.includes('codeatlas')) continue;
            try { out.push(fs.readFileSync(path.join(d, n), 'utf-8')); } catch { /* unreadable: ignore */ }
        }
    }
    return out;
}

/** Remove runtime version folders other than `keep` that no service file mentions. */
function pruneRuntimes(root: string, keep: string, homeDir: string): void {
    const texts = serviceFileTexts(homeDir);
    for (const v of fs.readdirSync(root)) {
        if (v === keep || v.includes('.tmp-')) continue;
        const dir = path.join(root, v);
        if (texts.some((t) => t.includes(dir + path.sep) || t.includes(dir + '/'))) continue;
        assertSafeWrite(dir);
        fs.rmSync(dir, { recursive: true, force: true });
    }
}
