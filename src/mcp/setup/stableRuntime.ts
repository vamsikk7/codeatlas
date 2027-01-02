/**
 * Where the background service runs CodeAtlas from (F61, 2027-01-02).
 *
 * `npx -y @codeatlas/mcp setup` runs from npm's npx cache (`…/_npx/<hash>/node_modules/@codeatlas/mcp/…`), and the
 * service's command used to point there. npm may clean that cache at any time; the service then fails at every
 * login. When the running copy is in the npx cache, the cache's node_modules (the package and its dependencies) is
 * copied once per version to ~/.config/codeatlas/runtime/<version>/ and the service points at that copy. A local
 * `npm install` (node_modules in the repository) is already stable and is used as it is.
 *
 * Older version folders are kept: another workspace's service may still use one.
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
    return { path: destJs, copiedTo: dest };
}
