/**
 * Setup must never touch the real machine from a test run.
 *
 * Twice a test reached the owner's real MCP client configs: on 2026-12-30 through an npm install with scripts,
 * and on 2027-01-02 because Vitest runs files in worker threads, where setting `process.env.HOME` does not change
 * `os.homedir()`, so a "throwaway HOME" was the real one. Under a test runner every setup write must land in the
 * temp dir, and the commands that change the machine (`claude mcp add`, launchctl, systemctl, schtasks) are refused;
 * tests inject a runner or mock them. A refusal throws, so the test fails loudly instead of writing.
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const underTestRunner = (): boolean => !!(process.env.VITEST || process.env.JEST_WORKER_ID);

function tempRoots(): string[] {
    const roots = new Set<string>();
    for (const r of [os.tmpdir(), '/tmp', '/var/folders']) {
        roots.add(path.resolve(r));
        try { roots.add(fs.realpathSync(r)); } catch { /* missing on this OS */ }
    }
    return [...roots];
}

/** Throws under a test runner when `target` is outside the temp dir. No-op in normal use. */
export function assertSafeWrite(target: string): void {
    if (!underTestRunner()) return;
    const t = path.resolve(target);
    if (tempRoots().some((r) => t === r || t.startsWith(r + path.sep))) return;
    throw new Error(`CodeAtlas setup refused to write ${t} under a test runner (outside the temp dir)`);
}

/** Throws under a test runner: `cmd` would change the machine (client CLIs, service managers). */
export function assertSafeExec(cmd: string): void {
    if (!underTestRunner()) return;
    throw new Error(`CodeAtlas setup refused to run ${cmd} under a test runner`);
}
