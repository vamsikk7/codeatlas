/**
 * F57 (2026-12-31): `npx @codeatlas/mcp …` installs the package into npm's npx
 * cache with lifecycle scripts on, so the postinstall ran its automatic setup:
 * it rewrote the visitor's MCP client configs and loaded a LaunchAgent, just
 * because they ran a command to try CodeAtlas (or because an MCP client started
 * the server through npx). Automatic setup is for an explicit `npm install`.
 */
import { describe, it, expect } from 'vitest';
import { autoSetupDecision } from '../postinstallPolicy';

describe('postinstall automatic setup (F57)', () => {
    it('does not set anything up under npx (npm exec)', () => {
        const d = autoSetupDecision({ npm_command: 'exec', INIT_CWD: '/work/repo' });
        expect(d.run).toBe(false);
        expect(d.reason).toMatch(/npx/);
    });

    it('runs for an explicit npm install in a repository', () => {
        expect(autoSetupDecision({ npm_command: 'install', INIT_CWD: '/work/repo' }).run).toBe(true);
        expect(autoSetupDecision({ npm_command: 'ci', INIT_CWD: '/work/repo' }).run).toBe(true);
    });

    it('keeps the existing opt-outs', () => {
        for (const env of [
            { npm_command: 'install', CODEATLAS_NO_POSTINSTALL: '1' },
            { npm_command: 'install', CI: 'true' },
            { npm_command: 'install', CI: '1' },
            { npm_command: 'install', npm_config_loglevel: 'silent' },
        ]) {
            expect(autoSetupDecision(env).run).toBe(false);
        }
    });

    it('does nothing when npm did not say how it was run', () => {
        expect(autoSetupDecision({ INIT_CWD: '/work/repo' }).run).toBe(false);
    });
});
