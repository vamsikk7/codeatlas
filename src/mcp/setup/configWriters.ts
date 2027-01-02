/**
 * configWriters.ts — write a CodeAtlas MCP server entry to an MCP
 * client's config file. Safety properties:
 *
 *   - **Atomic** — write to `<file>.codeatlas.tmp`, fsync, rename.
 *     A power loss leaves either the old file or the new file intact,
 *     never a half-written one.
 *   - **Idempotent** — running `setup` twice yields one entry, not two.
 *     Re-runs that change the workspace path UPDATE in place.
 *   - **Backed up** — first time we modify a pre-existing file we copy
 *     it to `<file>.codeatlas-backup-<ISO>.json`. Subsequent runs don't
 *     re-backup (we'd accumulate noise).
 *   - **Comment-tolerant for VS Code** — `.vscode/mcp.json` may hold
 *     comments. We parse it tolerantly and rewrite it without them, after
 *     backing up the original.
 *   - **The client's own format** (F46) — Codex gets a TOML table, VS Code
 *     a workspace `.vscode/mcp.json`, and Claude Code its own
 *     `claude mcp add`; see `ConfigFormat`.
 *   - **Empty-file friendly** — if the config doesn't exist, we create
 *     the parent directory and a fresh JSON skeleton.
 *
 * Output of every write is a `WriteResult` so the calling UI can
 * report whether it created / updated / no-op'd each file.
 */

import { assertSafeExec, assertSafeWrite } from './testGuard';
import * as fs from 'fs';
import * as path from 'path';
import { spawnSync } from 'child_process';
import type { DetectedClient } from './clientDetectors';

/** The CodeAtlas server entry we install into each client's mcpServers map. */
export interface CodeAtlasServerEntry {
    /** Workspace path the server should index. Required. */
    workspace: string;
    /** Whether the server should boot the browser surface. Default true. */
    browser?: boolean;
    /** Whether the server should run read-only (no DB writes). Default false. */
    readOnly?: boolean;
    /** Override the bin command — defaults to `npx @codeatlas/mcp`. Useful for dev linkage. */
    command?: string;
    /** Override the command args prefix — defaults to `['@codeatlas/mcp']`. */
    commandArgs?: string[];
}

export type WriteStatus = 'created' | 'updated' | 'no-change';

export interface WriteResult {
    client: DetectedClient;
    status: WriteStatus;
    /** Path of the backup file if one was created, else undefined. */
    backupPath?: string;
    /** Effective entry that was persisted (with defaults filled in). */
    effectiveEntry: PersistedEntry;
}

/**
 * Final shape persisted into `mcpServers.codeatlas`. We use the
 * standard MCP server-entry shape (`command` + `args` + `env`) for
 * maximum cross-client compatibility — every detected client speaks
 * this dialect.
 */
export interface PersistedEntry {
    command: string;
    args: string[];
    env?: Record<string, string>;
}

const ENTRY_KEY = 'codeatlas';

/** Runs a client's CLI (`claude mcp …`). Injected in tests. */
export type CliRunner = (cmd: string, args: string[], cwd: string) => {
    status: number | null;
    stdout: string;
    stderr: string;
    error?: NodeJS.ErrnoException;
};

export interface WriterDeps {
    runCli?: CliRunner;
}

const defaultRunCli: CliRunner = (cmd, args, cwd) => {
    assertSafeExec(cmd);
    // Windows installs `claude` as an .exe or a .cmd shim; spawnSync needs the
    // real file name without a shell.
    const candidates = process.platform === 'win32' ? [`${cmd}.exe`, `${cmd}.cmd`, cmd] : [cmd];
    let last: ReturnType<CliRunner> = { status: null, stdout: '', stderr: '' };
    for (const c of candidates) {
        const r = spawnSync(c, args, { cwd, encoding: 'utf-8', timeout: 60_000 });
        last = { status: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '', error: r.error as NodeJS.ErrnoException | undefined };
        if (!(last.error && last.error.code === 'ENOENT')) return last;
    }
    return last;
};

/**
 * Where the entry for `client` lands for this workspace. Workspace-scoped
 * formats resolve inside the workspace; the rest use the client's own file.
 */
export function resolveTarget(client: DetectedClient, workspace: string): string {
    if (client.format === 'vscode-mcp-json') return path.join(path.resolve(workspace), '.vscode', 'mcp.json');
    return client.configPath;
}

/** A copy of `client` pointed at another file (workspace-scoped targets, fallbacks). */
function retarget(client: DetectedClient, configPath: string): DetectedClient {
    return {
        ...client,
        configPath,
        configDir: path.dirname(configPath),
        configFileExists: fs.existsSync(configPath),
        configDirExists: fs.existsSync(path.dirname(configPath)),
    };
}

/**
 * Build the persisted entry from user options. Workspace path is
 * `path.resolve`d so relative inputs become absolute (no surprises
 * when an MCP client spawns the server from a different CWD).
 */
export function buildEntry(entry: CodeAtlasServerEntry): PersistedEntry {
    const command = entry.command ?? 'npx';
    const baseArgs = entry.commandArgs ?? ['@codeatlas/mcp'];
    const args = [...baseArgs, path.resolve(entry.workspace)];
    if (entry.browser !== false) args.push('--browser');
    if (entry.readOnly) args.push('--read-only');
    return { command, args };
}

/**
 * Write the CodeAtlas entry to one detected client's config file.
 * Returns the result; never throws — failures surface as a thrown
 * Error caller-side only when the file system genuinely rejects the
 * write (EACCES on the dir, disk full, etc.).
 */
export function writeClientConfig(
    client: DetectedClient,
    entry: CodeAtlasServerEntry,
    deps: WriterDeps = {},
): WriteResult {
    const effective = buildEntry(entry);
    switch (client.format) {
        case 'mcp-servers-json':
            return writeMcpServersJson(client, effective);
        case 'codex-toml':
            return writeCodexToml(client, effective);
        case 'vscode-mcp-json':
            // The file lives in the workspace (and may be committed), so it names
            // the workspace as `${workspaceFolder}`, which VS Code expands in args,
            // instead of this machine's absolute path.
            return writeJsoncServers(
                retarget(client, resolveTarget(client, entry.workspace)),
                { ...effective, args: effective.args.map((a) => (a === path.resolve(entry.workspace) ? '${workspaceFolder}' : a)) },
                'servers',
            );
        case 'claude-cli':
            return writeClaudeCli(client, effective, path.resolve(entry.workspace), deps.runCli ?? defaultRunCli);
    }
}

/**
 * Claude Code owns `~/.claude.json` and rewrites it while it runs, so the
 * entry goes through its own CLI: `claude mcp remove` (ignored when absent),
 * then `claude mcp add -s local`, both run inside the workspace so the entry
 * belongs to that project. When the CLI cannot be run (not installed, or a
 * spawn error of any kind), nothing is written: a project `.mcp.json` would
 * put this machine's path into the repository. The error carries the one
 * command to run instead.
 */
function writeClaudeCli(client: DetectedClient, effective: PersistedEntry, workspace: string, run: CliRunner): WriteResult {
    const manual = `claude mcp add codeatlas -- ${[effective.command, ...effective.args].map(shellQuote).join(' ')}`;
    const removed = run('claude', ['mcp', 'remove', '-s', 'local', ENTRY_KEY], workspace);
    if (removed.error) {
        throw new Error(`the claude CLI could not be run (${removed.error.code ?? removed.error.message}). In ${workspace}, run: ${manual}`);
    }
    const added = run('claude', ['mcp', 'add', '-s', 'local', ENTRY_KEY, '--', effective.command, ...effective.args], workspace);
    if (added.error || added.status !== 0) {
        const why = (added.error?.message ?? added.stderr ?? '').trim().split('\n')[0];
        throw new Error(`claude mcp add failed${why ? ` (${why})` : ''}. Run it yourself in ${workspace}: ${manual}`);
    }
    return { client, status: 'updated', effectiveEntry: effective };
}

/**
 * True when `config.toml` already defines the `codeatlas` server in a form
 * other than its own `[mcp_servers.codeatlas]` table: a key inside the
 * `[mcp_servers]` table, a top-level dotted key, or an inline table. Mentions
 * of "codeatlas" elsewhere (a path in another server's args) do not count.
 */
function definesCodeatlasOtherwise(lines: string[]): boolean {
    let table = '';
    for (const line of lines) {
        const h = line.match(/^\s*\[\s*([^\]]+?)\s*\]\s*(#.*)?$/);
        if (h) { table = h[1].replace(/\s+/g, ''); continue; }
        if (table === 'mcp_servers' && /^\s*"?codeatlas"?\s*[.=]/.test(line)) return true;
        if (table === '' && /^\s*mcp_servers\s*\.\s*"?codeatlas"?\s*[.=]/.test(line)) return true;
        if (table === '' && /^\s*mcp_servers\s*=\s*\{.*\bcodeatlas\s*=/.test(line)) return true;
    }
    return false;
}

function shellQuote(s: string): string {
    return /^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`;
}

/**
 * Codex reads `[mcp_servers.<name>]` tables from `config.toml`. We replace our
 * own table (header to the next table header) or append one, in the exact
 * form `codex mcp add` writes, and leave every other line as it was. A
 * `codeatlas` entry written in another TOML form (inline table, dotted keys)
 * is not edited, because a second definition would make the file invalid.
 */
function writeCodexToml(client: DetectedClient, effective: PersistedEntry): WriteResult {
    ensureDir(path.dirname(client.configPath));
    let raw = '';
    try { raw = fs.readFileSync(client.configPath, 'utf-8'); } catch { raw = ''; }
    const block = `[mcp_servers.${ENTRY_KEY}]\ncommand = ${JSON.stringify(effective.command)}\nargs = [${effective.args.map((a) => JSON.stringify(a)).join(', ')}]\n`;

    const lines = raw.length > 0 ? raw.split('\n') : [];
    const header = /^\s*\[\s*mcp_servers\s*\.\s*"?codeatlas"?\s*\]\s*(#.*)?$/;
    const start = lines.findIndex((l) => header.test(l));
    if (start === -1 && definesCodeatlasOtherwise(lines)) {
        throw new Error(`${client.configPath} already defines codeatlas in a form setup does not edit. Run: codex mcp add codeatlas -- ${[effective.command, ...effective.args].map(shellQuote).join(' ')}`);
    }

    let out: string;
    let status: WriteStatus;
    if (start === -1) {
        const base = raw.length === 0 ? '' : raw.endsWith('\n') ? raw : raw + '\n';
        out = base.length === 0 ? block : `${base}${base.endsWith('\n\n') ? '' : '\n'}${block}`;
        status = raw.length === 0 ? 'created' : 'updated';
    } else {
        let end = lines.length;
        for (let i = start + 1; i < lines.length; i++) {
            if (/^\s*\[/.test(lines[i])) { end = i; break; }
        }
        const current = lines.slice(start, end).join('\n').trim();
        if (current === block.trim()) return { client, status: 'no-change', effectiveEntry: effective };
        const tail = lines.slice(end);
        const rebuilt = [...lines.slice(0, start), ...block.trimEnd().split('\n'), ...(tail.length > 0 ? ['', ...tail] : [''])];
        out = rebuilt.join('\n');
        status = 'updated';
    }
    const backupPath = raw.length > 0 ? backupFile(client.configPath, raw) : undefined;
    atomicWrite(client.configPath, out);
    return { client, status, backupPath, effectiveEntry: effective };
}

/**
 * MCP-servers JSON file shape:
 *   {
 *     "mcpServers": {
 *       "codeatlas": { "command": "npx", "args": ["@codeatlas/mcp", "/path"] }
 *     }
 *   }
 *
 * The file may also have unrelated top-level keys (Claude Desktop has
 * `globalShortcut`; Continue has `models`; Codex has `provider`).
 * We preserve everything we don't touch.
 */
function writeMcpServersJson(client: DetectedClient, effective: PersistedEntry): WriteResult {
    ensureDir(client.configDir);
    let raw = '';
    if (client.configFileExists) {
        try { raw = fs.readFileSync(client.configPath, 'utf-8'); }
        catch { raw = ''; }
    }

    let parsed: Record<string, unknown> = {};
    let parseFailed = false;
    if (raw.trim().length > 0) {
        try { parsed = JSON.parse(raw); }
        catch { parseFailed = true; }
    }

    // Parsing failure → don't overwrite blindly. Back up + start fresh.
    let backupPath: string | undefined;
    if (parseFailed) {
        backupPath = backupFile(client.configPath, raw);
        parsed = {};
    }

    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
        // Same defensive path — back up the existing file and start with a clean object.
        backupPath = backupPath ?? (raw.length > 0 ? backupFile(client.configPath, raw) : undefined);
        parsed = {};
    }

    const servers: Record<string, unknown> = ((): Record<string, unknown> => {
        const existing = parsed['mcpServers'];
        if (existing && typeof existing === 'object' && !Array.isArray(existing)) {
            return existing as Record<string, unknown>;
        }
        return {};
    })();

    const before = JSON.stringify(servers[ENTRY_KEY] ?? null);
    const after = JSON.stringify(effective);

    let status: WriteStatus;
    if (before === after) {
        status = 'no-change';
    } else if (servers[ENTRY_KEY] === undefined) {
        status = client.configFileExists ? 'updated' : 'created';
    } else {
        status = 'updated';
    }

    if (status === 'no-change') {
        return { client, status, backupPath, effectiveEntry: effective };
    }

    // Back up the original on first modification (skip if we already
    // backed up because of a parse failure).
    if (!backupPath && client.configFileExists && raw.length > 0) {
        backupPath = backupFile(client.configPath, raw);
    }

    servers[ENTRY_KEY] = effective;
    parsed['mcpServers'] = servers;

    const out = JSON.stringify(parsed, null, 2) + '\n';
    atomicWrite(client.configPath, out);

    return { client, status, backupPath, effectiveEntry: effective };
}

/**
 * VS Code's `.vscode/mcp.json` is JSON-with-comments with the servers under
 * `parentKey` (`servers`). We don't pull in `jsonc-parser` (avoid a runtime
 * dep); a permissive pre-pass strips comments and trailing commas so
 * `JSON.parse` succeeds, and we re-serialise without the comments after
 * backing up the original.
 */
function writeJsoncServers(client: DetectedClient, effective: PersistedEntry, parentKey: string): WriteResult {
    ensureDir(client.configDir);
    let raw = '';
    if (client.configFileExists) {
        try { raw = fs.readFileSync(client.configPath, 'utf-8'); }
        catch { raw = ''; }
    }

    const stripped = stripJsoncToJson(raw);
    let parsed: Record<string, unknown> = {};
    let parseFailed = false;
    if (stripped.trim().length > 0) {
        try { parsed = JSON.parse(stripped); }
        catch { parseFailed = true; }
    }

    let backupPath: string | undefined;
    if (parseFailed) {
        backupPath = backupFile(client.configPath, raw);
        parsed = {};
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
        backupPath = backupPath ?? (raw.length > 0 ? backupFile(client.configPath, raw) : undefined);
        parsed = {};
    }

    const servers: Record<string, unknown> = ((): Record<string, unknown> => {
        const existing = parsed[parentKey];
        if (existing && typeof existing === 'object' && !Array.isArray(existing)) {
            return existing as Record<string, unknown>;
        }
        return {};
    })();

    const before = JSON.stringify(servers[ENTRY_KEY] ?? null);
    const after = JSON.stringify(effective);

    let status: WriteStatus;
    if (before === after) {
        status = 'no-change';
    } else if (servers[ENTRY_KEY] === undefined) {
        status = client.configFileExists ? 'updated' : 'created';
    } else {
        status = 'updated';
    }

    if (status === 'no-change') {
        return { client, status, backupPath, effectiveEntry: effective };
    }

    if (!backupPath && client.configFileExists && raw.length > 0) {
        backupPath = backupFile(client.configPath, raw);
    }

    servers[ENTRY_KEY] = effective;
    parsed[parentKey] = servers;

    const out = JSON.stringify(parsed, null, 4) + '\n';
    atomicWrite(client.configPath, out);

    return { client, status, backupPath, effectiveEntry: effective };
}

// ── helpers ──────────────────────────────────────────────────────────────

function ensureDir(dir: string): void {
    assertSafeWrite(dir);
    fs.mkdirSync(dir, { recursive: true });
}

function atomicWrite(targetPath: string, content: string): void {
    assertSafeWrite(targetPath);
    const tmp = `${targetPath}.codeatlas.tmp`;
    fs.writeFileSync(tmp, content, { encoding: 'utf-8' });
    // Best-effort fsync (Node has no public fsync for fs.writeFileSync;
    // open/close gives us the equivalent guarantee on the file handle).
    try {
        const fd = fs.openSync(tmp, 'r+');
        try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    } catch { /* fsync best-effort */ }
    fs.renameSync(tmp, targetPath);
}

function backupFile(targetPath: string, currentContent: string): string {
    const ts = new Date().toISOString().replace(/[:.]/g, '-');
    const backup = `${targetPath}.codeatlas-backup-${ts}`;
    assertSafeWrite(backup);
    try {
        fs.writeFileSync(backup, currentContent, { encoding: 'utf-8' });
    } catch {
        // Backup is best-effort. If the dir is unwritable, the actual
        // write below will fail too and the caller surfaces that.
    }
    return backup;
}

/**
 * Minimal JSONC → JSON pre-processor:
 *   - Strip `//` line comments
 *   - Strip `/* … *​/` block comments
 *   - Strip trailing commas before `}` / `]`
 *
 * Not bulletproof (e.g. doesn't handle comments inside strings), but
 * good enough for VS Code's settings.json which is mostly machine-written.
 * Lossy by design — caller backs up the original.
 */
function stripJsoncToJson(input: string): string {
    if (input.length === 0) return input;
    let out = '';
    let i = 0;
    let inString = false;
    let stringQuote: '"' | "'" | null = null;
    while (i < input.length) {
        const ch = input[i];
        const next = input[i + 1];

        if (inString) {
            out += ch;
            if (ch === '\\') { out += input[i + 1] ?? ''; i += 2; continue; }
            if (ch === stringQuote) { inString = false; stringQuote = null; }
            i++;
            continue;
        }

        if (ch === '"' || ch === "'") {
            inString = true;
            stringQuote = ch;
            out += ch;
            i++;
            continue;
        }
        if (ch === '/' && next === '/') {
            // line comment — skip until newline
            const eol = input.indexOf('\n', i);
            i = eol === -1 ? input.length : eol;
            continue;
        }
        if (ch === '/' && next === '*') {
            const end = input.indexOf('*/', i + 2);
            i = end === -1 ? input.length : end + 2;
            continue;
        }

        out += ch;
        i++;
    }
    // Trailing-comma strip — only at top level of containers; cheap
    // regex pass is fine for the small subset of JSONC seen in practice.
    return out.replace(/,(\s*[}\]])/g, '$1');
}
