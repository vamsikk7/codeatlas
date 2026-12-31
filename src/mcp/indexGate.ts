/**
 * indexGate.ts — F55 (2026-12-31): MCP calls that arrive while the first index
 * is still being built.
 *
 * The stdio server connects as soon as the workspace's repos are known, before
 * the (possibly minutes-long) first index, so a client's `initialize` is answered
 * at once. A tool or resource call during that index waits a bounded time for it
 * (small repos finish within the wait, so their callers never notice), then
 * answers with the indexing status instead of the partial index, whose empty
 * lists would read as "this project has no routes".
 *
 * The status comes from the bootstrap getter the server attaches to the store
 * (`__bootstrapStatus`). Without one (the extension's embedded use), calls run
 * at once.
 */

export const DEFAULT_INDEX_WAIT_MS = 20_000;

type Status = { status?: string; startedAt?: number; [k: string]: unknown };

/** How long a call waits for the first index; `CODEATLAS_MCP_INDEX_WAIT_MS` overrides. */
export function indexWaitMs(): number {
    const v = Number(process.env.CODEATLAS_MCP_INDEX_WAIT_MS);
    return Number.isFinite(v) && v >= 0 && process.env.CODEATLAS_MCP_INDEX_WAIT_MS !== '' ? v : DEFAULT_INDEX_WAIT_MS;
}

function statusOf(store: unknown): Status | undefined {
    const getter = (store as { __bootstrapStatus?: () => Status } | undefined)?.__bootstrapStatus;
    return typeof getter === 'function' ? getter() : undefined;
}

/** True while the bootstrap is still building the first index. Nothing may
 *  `refresh()` the store then: it reloads from disk and wipes the index being
 *  built (found by the npm tarball smoke: an index of 0 files). */
export function isIndexing(store: unknown): boolean {
    return statusOf(store)?.status === 'initializing';
}

/** Resolves once the bootstrap is past `initializing`, or after `maxWaitMs`. */
export async function waitUntilIndexed(
    store: unknown,
    maxWaitMs: number = indexWaitMs(),
    pollMs = 100,
): Promise<{ ready: boolean; status?: Status }> {
    const deadline = Date.now() + maxWaitMs;
    for (;;) {
        const s = statusOf(store);
        if (!s || s.status !== 'initializing') return { ready: true, status: s };
        if (Date.now() >= deadline) return { ready: false, status: s };
        await new Promise((r) => setTimeout(r, Math.min(pollMs, Math.max(1, deadline - Date.now()))));
    }
}

/** The answer to a call made while the first index is still being built. */
export function indexingStatus(status: Status | undefined): { status: 'initializing'; startedAt?: number; message: string } {
    const secs = typeof status?.startedAt === 'number' ? Math.max(0, Math.round((Date.now() - status.startedAt) / 1000)) : undefined;
    return {
        status: 'initializing',
        ...(typeof status?.startedAt === 'number' ? { startedAt: status.startedAt } : {}),
        message:
            `CodeAtlas is still building its first index of this workspace${secs !== undefined ? ` (started ${secs} s ago)` : ''}. ` +
            'A large workspace takes a few minutes the first time; later starts reuse the index. ' +
            'Call get_workspace_status to see when it is ready, then call this tool again.',
    };
}

export function indexingToolResult(status: Status | undefined) {
    return { isError: true, content: [{ type: 'text' as const, text: JSON.stringify(indexingStatus(status), null, 2) }] };
}
