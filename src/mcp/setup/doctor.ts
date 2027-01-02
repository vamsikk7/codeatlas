/**
 * doctor.ts — `codeatlas-mcp doctor` subcommand.
 *
 * Diagnostic output for triaging "why isn't this working?" — prints:
 *   - Platform + Node version
 *   - Detected MCP clients + which already have a CodeAtlas entry
 *   - Setup marker contents (if any)
 *
 * Never modifies anything. Safe to share output as a bug report
 * (no PII — only paths under the user's home dir which they typed
 * themselves to invoke this command).
 */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { detectClients } from './clientDetectors';
import { setupMarkerPath } from './platformPaths';
import { cliCommand } from './cliName';
import { daemonIdFor, status as daemonStatus } from './daemonManager';

export async function runDoctor(): Promise<number> {
    const out: string[] = [];

    out.push('CodeAtlas MCP — doctor');
    out.push('');

    // System info
    out.push('System:');
    out.push(`  Platform:        ${process.platform}`);
    out.push(`  Arch:            ${process.arch}`);
    out.push(`  Node version:    ${process.version}`);
    out.push(`  Home directory:  ${os.homedir()}`);
    out.push('');

    // Detected clients
    const clients = detectClients();
    out.push('Detected MCP clients:');
    for (const c of clients) {
        const presence = c.configFileExists ? 'config file ✓'
            : c.configDirExists ? 'config dir ✓ (file not created yet)'
            : 'not installed';
        if (c.format === 'vscode-mcp-json') {
            // Per workspace: setup writes `<repo>/.vscode/mcp.json`. F68: look in this folder and in the last
            // workspace setup configured (it used to say "file not created yet" next to a file setup had written).
            const found = vscodeFiles(readSetupMarker()?.lastWorkspace);
            if (found.length === 0) {
                out.push(`  ${c.displayName.padEnd(24)} ${presence}`);
                out.push(`    Path:  <repo>/.vscode/mcp.json (one per workspace; none in this folder or the last set-up workspace)`);
            } else {
                out.push(`  ${c.displayName.padEnd(24)} config file ✓`);
                for (const f of found) {
                    out.push(`    Path:  ${f}`);
                    out.push(`    CodeAtlas entry: ${checkEntryPresent(f, false, true)}`);
                }
            }
            continue;
        }
        out.push(`  ${c.displayName.padEnd(24)} ${presence}`);
        out.push(`    Path:  ${c.configPath}${c.format === 'claude-cli' ? ' (written by `claude mcp add`)' : ''}`);

        // Best-effort: read the file and check if our entry exists
        if (fs.existsSync(c.configPath)) {
            out.push(`    CodeAtlas entry: ${checkEntryPresent(c.configPath, c.format === 'codex-toml')}`);
        }
    }
    out.push('');

    // Setup marker + daemon status
    const marker = readSetupMarker();
    if (marker) {
        out.push('Setup marker:');
        out.push(`  Last setup at:  ${marker.lastSetupAt ?? '(unknown)'}`);
        out.push(`  Last workspace: ${marker.lastWorkspace ?? '(unknown)'}`);
        out.push(`  Port:           ${marker.port ?? '(unknown)'}`);
        if (marker.daemonId) {
            const st = daemonStatus(marker.daemonId);
            out.push(`  Daemon id:      ${marker.daemonId}`);
            out.push(`  Daemon status:  ${st}`);
            if (st === 'running' && marker.port) {
                out.push(`  Browser URL:    http://localhost:${marker.port}`);
            }
        } else if (marker.lastWorkspace) {
            const inferredId = daemonIdFor(marker.lastWorkspace);
            const st = daemonStatus(inferredId);
            out.push(`  Daemon id:      ${inferredId} (inferred)`);
            out.push(`  Daemon status:  ${st}`);
        }
        if (Array.isArray(marker.configuredClients)) {
            out.push(`  Last-configured clients:`);
            for (const c of marker.configuredClients) {
                out.push(`    • ${c.id} (${c.status}) → ${c.configPath}`);
            }
        }
    } else {
        out.push(`Setup marker:   (none — \`${cliCommand()} setup\` has not been run on this host)`);
    }
    out.push('');

    console.log(out.join('\n'));
    return 0;
}

function checkEntryPresent(configPath: string, isCodexToml: boolean, isVsCode = false): string {
    const missing = `NOT present (run \`${cliCommand()} setup\`)`;
    try {
        const raw = fs.readFileSync(configPath, 'utf-8');
        // Crude — doctor doesn't need precise parsing. Look for the
        // `"codeatlas"` key inside an mcpServers-shaped block (VS Code: `servers`).
        if (isCodexToml) {
            return /^\s*\[\s*mcp_servers\s*\.\s*"?codeatlas"?\s*\]/m.test(raw)
                ? 'present ✓'
                : missing;
        }
        return (isVsCode ? /"servers"[\s\S]*?"codeatlas"\s*:/ : /"mcpServers"[\s\S]*?"codeatlas"\s*:/).test(raw)
            ? 'present ✓'
            : missing;
    } catch (err: any) {
        return `(unreadable: ${err?.message ?? err})`;
    }
}

function readSetupMarker(): any | null {
    try {
        const raw = fs.readFileSync(setupMarkerPath(), 'utf-8');
        return JSON.parse(raw);
    } catch {
        return null;
    }
}

/** F68: `.vscode/mcp.json` in the current folder and in the last workspace setup configured, if they exist. */
function vscodeFiles(lastWorkspace?: string): string[] {
    const dirs = [process.cwd(), lastWorkspace].filter((d): d is string => !!d).map((d) => path.resolve(d));
    const out: string[] = [];
    for (const d of new Set(dirs)) {
        const f = path.join(d, '.vscode', 'mcp.json');
        if (fs.existsSync(f)) out.push(f);
    }
    return out;
}
