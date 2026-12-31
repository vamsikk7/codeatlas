/**
 * postinstallPolicy.ts — F57 (2026-12-31): when the npm postinstall may run the
 * automatic setup (write each MCP client's config, start the background
 * service).
 *
 * Only for an explicit `npm install` / `npm ci` in a project. Under npx
 * (`npm exec`) the package is installed into npm's npx cache with lifecycle
 * scripts on, so before this the postinstall rewrote the MCP client configs and
 * loaded a LaunchAgent whenever someone ran `npx @codeatlas/mcp …` to try it, or
 * an MCP client started the server through npx for the first time after an
 * update. `npx -y @codeatlas/mcp setup` is the explicit way to set clients up.
 */

export interface AutoSetupDecision {
    run: boolean;
    /** Print nothing (npx: the output would land in the client's or the visitor's terminal). */
    quiet: boolean;
    reason: string;
}

type Env = Record<string, string | undefined>;

export function autoSetupDecision(env: Env): AutoSetupDecision {
    if (env.CODEATLAS_NO_POSTINSTALL === '1') return { run: false, quiet: true, reason: 'CODEATLAS_NO_POSTINSTALL=1' };
    if (env.CI === '1' || env.CI === 'true') return { run: false, quiet: true, reason: 'CI' };
    if (env.npm_config_loglevel === 'silent') return { run: false, quiet: true, reason: 'npm --silent' };
    if (env.npm_command === 'exec') return { run: false, quiet: true, reason: 'run through npx (npm exec): setup is explicit there' };
    if (env.npm_command === 'install' || env.npm_command === 'ci') return { run: true, quiet: false, reason: `npm ${env.npm_command}` };
    return { run: false, quiet: false, reason: `not an npm install (npm_command=${env.npm_command ?? 'unset'})` };
}
