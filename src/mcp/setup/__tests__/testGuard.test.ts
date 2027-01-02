/**
 * The setup writers refuse to touch anything outside the temp dir while a test runner is active (2027-01-02
 * incident: a test's "throwaway HOME" was the real one in a Vitest worker, and setup rewrote real client configs).
 */
import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { assertSafeWrite, assertSafeExec } from '../testGuard';
import { writeClientConfig } from '../configWriters';
import type { DetectedClient } from '../clientDetectors';

describe('setup test guard', () => {
    it('refuses writes outside the temp dir and allows writes inside it', () => {
        expect(() => assertSafeWrite('/codeatlas-guard-probe/.cursor/mcp.json')).toThrow(/refused to write/);
        expect(() => assertSafeWrite(path.join(os.homedir(), '.cursor', 'mcp.json'))).toThrow(/refused to write/);
        expect(() => assertSafeWrite(path.join(os.tmpdir(), 'x', 'mcp.json'))).not.toThrow();
        expect(() => assertSafeWrite(path.join(fs.realpathSync(os.tmpdir()), 'x', 'mcp.json'))).not.toThrow();
    });

    it('refuses commands that change the machine', () => {
        expect(() => assertSafeExec('claude')).toThrow(/refused to run claude/);
    });

    it('stops writeClientConfig before it writes a non-temp path', () => {
        const target = '/codeatlas-guard-probe/.cursor/mcp.json';
        const client: DetectedClient = {
            id: 'cursor', displayName: 'Cursor', configPath: target, configDir: path.dirname(target),
            configFileExists: false, configDirExists: false, format: 'mcp-servers-json', restartHint: 'reload',
        };
        expect(() => writeClientConfig(client, { workspace: os.tmpdir() } as any)).toThrow(/refused to write/);
        expect(fs.existsSync('/codeatlas-guard-probe')).toBe(false);
    });
});
