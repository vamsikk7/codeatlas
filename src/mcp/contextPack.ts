/**
 * contextPack.ts — pure functions that assemble LLM-ready context packs from
 * a CodeAtlas Snapshot.
 *
 * Purpose: an LLM asking "what handles GET /articles/:slug?" needs ALL the
 * facts to reason about it — the route, its middleware chain, the handler
 * body, the downstream calls (sequence edges), the feature cluster it lives
 * in, and any pending diff. Reading every file in the repo to assemble this
 * costs O(repo) tokens. CodeAtlas already produced this view at index time;
 * the pack just selects + serialises it.
 *
 * These functions are pure (no I/O) so they're trivial to test and can be
 * called from both the MCP server and the in-process extension.
 */
import type { Snapshot, ApiRecord, FeatureCluster, DiagramGraph, GraphNode, HealthReport } from '../core/graph/graphTypes';
import { unifiedDiffWindow } from '../core/diff/lineDiff';
import { importedModuleFiles } from '../core/analysis/moduleImports';
import { resolveImportPath } from '../core/graph/callGraphResolver';

// ─── Entry-point catalogue ──────────────────────────────────────────────────

/**
 * Every architectural entry point the workspace exposes. Not just HTTP — also
 * JOB, MQ_CONSUMER, CLI_COMMAND, SCREEN, NAV_ROUTE, DB_MIGRATION, DB_SEED,
 * SOCKET_EVENT, SUBSCRIPTION, HEALTH, FILTER, MODEL_HOOK, etc. The `method`
 * field is the entry-point's category (HTTP method like 'GET' or synthetic
 * like 'JOB' / 'CLI_COMMAND' — see CLAUDE.md Tier 1-3).
 */
export interface EntryPointSummary {
    /**
     * #MCP-AUDIT-2 (2026-06-07): the backing key in `snap.apiIndex`.
     * Tools downstream (`generate_request_body`, `generate_test_cases`,
     * `get_function_source`, …) look up the API by this key. Exposing it
     * here lets callers chain a row from `list_entrypoints` straight
     * into those tools without having to reconstruct an apiId by hand —
     * which broke for CDK / serverless routes whose apiId format
     * differs from the `<method>:<route>::<file>::<handler>` shape that
     * the JS/TS route extractor uses.
     */
    apiId: string;
    method: string;
    route: string;
    handlerName: string;
    filePath: string;
    /** The cluster this entry point belongs to (feature area). */
    clusterId?: string;
    clusterLabel?: string;
    /** The service this entry point belongs to (microservice / app). */
    serviceId?: string;
    /** Auth status derived during detection. */
    auth?: 'required' | 'optional';
    /** Middleware chain captured during detection. */
    middlewares?: string[];
    /** Error-handler flag. */
    error?: boolean;
    /** Webhook intent flag + provider, if any. */
    webhook?: boolean;
    webhookProvider?: string;
    /** Loop-registered route cardinality (e.g. /random/:i with ×25). */
    dynamicRangeCount?: number;
    /** Current diff status vs baseline. */
    diff?: string;
}

export interface EntryPointFilter {
    /** Match by method category — 'GET', 'POST', 'JOB', 'CLI_COMMAND', etc. */
    method?: string;
    /** Match by feature cluster id. */
    clusterId?: string;
    /** Match by service id. */
    serviceId?: string;
    /** Only entry points with auth.required. */
    authRequired?: boolean;
    /** Only entry points marked as changed in the current diff. */
    onlyChanged?: boolean;
    /** Substring match on route. */
    routeContains?: string;
}

export function listEntryPoints(snapshot: Snapshot, filter: EntryPointFilter = {}): EntryPointSummary[] {
    const apis = Object.values(snapshot.apiIndex ?? {});
    const fileToCluster = new Map<string, { id: string; label: string }>();
    const fileToService = new Map<string, string>();
    for (const c of Object.values(snapshot.clusters ?? {})) {
        for (const f of c.files) fileToCluster.set(f, { id: c.id, label: c.label });
    }
    for (const s of Object.values(snapshot.services ?? {})) {
        // ServiceRecord doesn't carry the file list explicitly — we use rootPath
        // as a prefix gate when serviceId is queried later. Skip for now;
        // clusters carry serviceId on themselves.
        void fileToService.set(s.id, s.id);
    }
    return apis
        .map((a): EntryPointSummary => {
            const c = fileToCluster.get(a.filePath);
            // Find the cluster's parent service (FeatureCluster.serviceId).
            let serviceId: string | undefined;
            if (c) {
                const cluster = snapshot.clusters?.[c.id];
                serviceId = cluster?.serviceId;
            }
            return {
                apiId: a.apiId,
                method: a.method,
                route: a.route,
                handlerName: a.handlerName,
                filePath: a.filePath,
                clusterId: c?.id,
                clusterLabel: c?.label,
                serviceId,
                auth: a.meta?.auth,
                middlewares: a.meta?.middlewares,
                error: a.meta?.error,
                webhook: a.meta?.webhook,
                webhookProvider: a.meta?.webhookProvider,
                dynamicRangeCount: a.meta?.dynamicRange?.count,
                diff: a.diff,
            };
        })
        .filter((ep) => {
            if (filter.method && ep.method !== filter.method) return false;
            if (filter.clusterId && ep.clusterId !== filter.clusterId) return false;
            if (filter.serviceId && ep.serviceId !== filter.serviceId) return false;
            if (filter.authRequired && ep.auth !== 'required') return false;
            if (filter.onlyChanged && (!ep.diff || ep.diff === 'unchanged')) return false;
            if (filter.routeContains && !ep.route.includes(filter.routeContains)) return false;
            return true;
        });
}

// ─── Single-entry context pack ──────────────────────────────────────────────

/**
 * Everything an LLM needs to answer "what does this entry point do?":
 *   - route + method + handler metadata
 *   - middleware chain (auth, validation, rate-limit, etc.)
 *   - feature cluster + service membership
 *   - sequence-graph edges (downstream calls) and participants (modules
 *     visited by the call chain)
 *   - flow-graph node summaries (control flow inside the handler)
 *   - the handler source slice (so the LLM can quote / suggest edits)
 *   - the entry point's diff status if non-unchanged
 *
 * Designed to fit in a single 2-5KB JSON blob — orders of magnitude smaller
 * than the equivalent file-by-file read of the workspace.
 */
export interface EntryPointPack {
    entryPoint: EntryPointSummary;
    /** Inline handler source slice (when an `anchor.span` is available). */
    handlerSource?: string;
    /** Downstream participants reached via sequence-graph BFS. */
    callsInto: Array<{
        participant: string;
        kind: string;
        filePath?: string;
        /** Diff status if this participant was added/modified/deleted in the current snapshot. */
        diff?: string;
    }>;
    /** Sequence messages from API Client → handler → downstream. */
    messages: Array<{
        from: string;
        to: string;
        label: string;
        diff?: string;
    }>;
    /** Flow-graph node labels — terse control-flow summary. */
    flowNodes: Array<{ kind: string; label: string; diff?: string }>;
    /** Sibling routes in the same cluster (helps the LLM judge scope). */
    siblings: Array<{ method: string; route: string }>;
    /** If the snapshot has unmerged diff, what changed inside this pack. */
    diff?: {
        modifiedFunctions: string[];
        modifiedMessages: string[];
        modifiedFlowNodes: number;
    };
    /**
     * #865 — source of the SPECIFIC downstream functions reached in the resolved
     * interactions (NOT whole participant files): for each cross-file message the
     * handler makes, the called method's body from the participant's file, so the
     * model can quote a callee line (validate-here-use-there, unawaited downstream,
     * contract mismatch) and the finding survives the evidence gate. Modified
     * interactions first; capped by count + lines so deep chains stay lean.
     */
    participantSources?: Array<{
        participant: string;
        filePath: string;
        functionName: string;
        source: string;
        diff?: string;
    }>;
}

/**
 * #866 — lean-pack defaults. When `getEntryPointPack` is asked for a lean pack
 * (the per-entry AI-review path), the handler source is windowed to the changed
 * lines and the graph metadata is trimmed to diff-relevant + top-K, so the
 * model sees the changed code + the impact chain without a full-handler / full-
 * graph dump that a slow local model can't process.
 */
export interface LeanPackOptions {
    /** Lines of context kept on each side of a changed line. */
    contextLines: number;
    /** Hard cap on windowed handler-source lines. */
    maxSourceLines: number;
    maxMessages: number;
    maxFlowNodes: number;
    maxCallsInto: number;
    maxSiblings: number;
    /** #865 — max distinct downstream callee functions whose source is included. */
    maxParticipantSources: number;
    /** #865 — per-callee source line cap. */
    maxParticipantSourceLines: number;
}

const LEAN_DEFAULTS: LeanPackOptions = {
    contextLines: 6,
    maxSourceLines: 80,
    maxMessages: 40,
    maxFlowNodes: 40,
    maxCallsInto: 24,
    maxSiblings: 8,
    maxParticipantSources: 6,
    maxParticipantSourceLines: 40,
};

/** 1-based line number containing the char at `offset` in `content`. */
function lineOfOffset(content: string, offset: number): number {
    let n = 1;
    const end = Math.min(offset, content.length);
    for (let i = 0; i < end; i++) if (content.charCodeAt(i) === 10) n++;
    return n;
}

/**
 * Working line numbers (1-based) that have no matching baseline line — i.e.
 * added or modified by the diff. Order-insensitive multiset match: cheap (O(n))
 * and good enough to *window* changed regions (the ± context margin absorbs
 * the imprecision from identical lines appearing elsewhere).
 */
export function changedLineNumbers(baseline: string, working: string): Set<number> {
    const remaining = new Map<string, number>();
    for (const l of baseline.split('\n')) remaining.set(l, (remaining.get(l) ?? 0) + 1);
    const w = working.split('\n');
    const changed = new Set<number>();
    for (let i = 0; i < w.length; i++) {
        const c = remaining.get(w[i]) ?? 0;
        if (c > 0) remaining.set(w[i], c - 1);
        else changed.add(i + 1);
    }
    return changed;
}

/**
 * Diff-windowed handler source: the handler's lines that are changed (or within
 * `contextLines` of a change), line-numbered, with `… N unchanged …` gap
 * markers, capped at `maxSourceLines`. Falls back to the (capped) whole handler
 * when the handler is small or no baseline is available.
 */
export function windowChangedSource(
    working: string,
    baseline: string | undefined,
    span: { start: number; end: number },
    opts: LeanPackOptions = LEAN_DEFAULTS,
): string | undefined {
    // #925 — with a baseline, show the actual UNIFIED DIFF of the file (`+`/`-`
    // hunks, affected areas only) so the reviewer sees what the PR CHANGED, not
    // the head code with no change markers. Falls through to the handler head only
    // when there's no baseline or the content is identical (diff = '').
    if (baseline !== undefined) {
        const diff = unifiedDiffWindow(working, baseline, { contextLines: opts.contextLines, maxLines: opts.maxSourceLines });
        if (diff) return diff;
    }
    const lines = working.split('\n');
    const startLine = lineOfOffset(working, span.start);
    const endLine = lineOfOffset(working, span.end);
    if (endLine < startLine) return undefined;
    // #930 — no baseline means this handler's file is NEW in the PR: mark every
    // line `+` (it's all added) under a banner, instead of a markerless `N: `
    // dump the model reads as pre-existing code.
    const newFile = baseline === undefined;
    const out: string[] = newFile ? ['        … NEW FILE — handler is newly added …'] : [];
    const prefix = newFile ? '+' : ' ';
    for (let ln = startLine; ln <= endLine && out.length < opts.maxSourceLines; ln++) out.push(`${prefix}${ln}: ${lines[ln - 1] ?? ''}`);
    return out.join('\n');
}

/** Keep all diff-relevant items, then fill up to `cap` with the rest (order-preserving). */
function trimToRelevant<T>(arr: T[], isRelevant: (t: T) => boolean, cap: number): T[] {
    if (arr.length <= cap) return arr;
    const relevant = arr.filter(isRelevant);
    if (relevant.length >= cap) return relevant.slice(0, cap);
    const rest = arr.filter((t) => !isRelevant(t)).slice(0, cap - relevant.length);
    return [...relevant, ...rest];
}

const isModified = (x: { diff?: string }): boolean => !!x.diff && x.diff !== 'unchanged';

/**
 * #865 — char-offset span of a named function in a file's symbol table. Tries an
 * exact name match, then a receiver-stripped match (`obj.method` → `method`).
 */
function findFunctionSpan(snapshot: Snapshot, filePath: string, fnName: string): { start: number; end: number } | null {
    const fns = snapshot.files?.[filePath]?.symbols?.functions ?? [];
    const bare = fnName.replace(/^.*\./, '');
    const hit = fns.find((f) => f.name === fnName) ?? fns.find((f) => f.name === bare);
    return hit?.span ?? null;
}

/** #865 — cap a source slice to `maxLines`, appending a truncation marker. */
function capLines(s: string, maxLines: number): string {
    const lines = s.split('\n');
    if (lines.length <= maxLines) return s;
    return `${lines.slice(0, maxLines).join('\n')}\n… (${lines.length - maxLines} more lines)`;
}

export function getEntryPointPack(
    snapshot: Snapshot,
    method: string,
    route: string,
    options: {
        workspaceFileContent?: (filePath: string) => string | undefined;
        /** #866 — baseline content resolver; enables diff-windowing of the handler source. */
        baselineFileContent?: (filePath: string) => string | undefined;
        /** #866 — produce a lean pack (windowed source + diff-relevant/top-K graph). */
        lean?: boolean | Partial<LeanPackOptions>;
    } = {},
): EntryPointPack | null {
    const apis = Object.values(snapshot.apiIndex ?? {});
    const target = apis.find((a) => a.method === method && a.route === route);
    if (!target) return null;

    const summary = listEntryPoints(snapshot, { method, routeContains: route }).find((ep) => ep.method === method && ep.route === route);
    const fallback: EntryPointSummary = summary ?? {
        apiId: target.apiId,
        method: target.method,
        route: target.route,
        handlerName: target.handlerName,
        filePath: target.filePath,
        auth: target.meta?.auth,
        middlewares: target.meta?.middlewares,
        error: target.meta?.error,
        webhook: target.meta?.webhook,
        webhookProvider: target.meta?.webhookProvider,
        dynamicRangeCount: target.meta?.dynamicRange?.count,
        diff: target.diff,
    };

    // Sequence + flow graph IDs follow a well-known convention.
    const seqId = `sequence:${target.filePath}:${target.handlerName}`;
    const flowId = `flow:${target.filePath}:${target.handlerName}`;
    const seq: DiagramGraph | undefined = snapshot.graphs?.[seqId];
    const flow: DiagramGraph | undefined = snapshot.graphs?.[flowId];

    const callsInto: EntryPointPack['callsInto'] = [];
    const messages: EntryPointPack['messages'] = [];
    const modifiedMessages: string[] = [];
    const modifiedFunctions = new Set<string>();
    if (seq) {
        const nodeById = new Map<string, GraphNode>();
        for (const n of seq.nodes) nodeById.set(n.id, n);
        for (const n of seq.nodes) {
            if (n.type !== 'participant') continue;
            if (n.label === 'API Client') continue;
            callsInto.push({
                participant: n.label,
                kind: (n.subtitle ?? '«module»').replace(/«|»/g, '').trim(),
                filePath: n.anchor?.filePath,
                diff: n.diff,
            });
            if (n.diff && n.diff !== 'unchanged') modifiedFunctions.add(n.label);
        }
        for (const e of seq.edges) {
            if (e.edgeType !== 'message') continue;
            const fromNode = nodeById.get(e.source);
            const toNode = nodeById.get(e.target);
            const fromLabel = fromNode?.label ?? e.source;
            const toLabel = toNode?.label ?? e.target;
            messages.push({ from: fromLabel, to: toLabel, label: e.label ?? '', diff: e.diff });
            if (e.diff && e.diff !== 'unchanged') modifiedMessages.push(`${fromLabel} → ${toLabel}: ${e.label}`);
        }
    }

    const flowNodes: EntryPointPack['flowNodes'] = [];
    let modifiedFlowNodes = 0;
    if (flow) {
        for (const n of flow.nodes) {
            flowNodes.push({ kind: n.type, label: n.label, diff: n.diff });
            if (n.diff && n.diff !== 'unchanged') modifiedFlowNodes++;
        }
    }

    // Sibling routes in the same cluster: helps the LLM weigh scope.
    const fileToCluster = new Map<string, FeatureCluster>();
    for (const c of Object.values(snapshot.clusters ?? {})) {
        for (const f of c.files) fileToCluster.set(f, c);
    }
    const myCluster = fileToCluster.get(target.filePath);
    const siblings: EntryPointPack['siblings'] = [];
    if (myCluster) {
        for (const a of apis) {
            if (myCluster.files.includes(a.filePath) && !(a.method === method && a.route === route)) {
                siblings.push({ method: a.method, route: a.route });
            }
        }
    }

    // Handler source slice — only if the caller passed a content resolver
    // (the in-process extension has it via store.getFileContent('working', …);
    // the standalone MCP CLI can pass fs.readFileSync).
    // #866: when `lean`, window the source to the diff (changed lines ± context)
    // so the per-entry review actually sees the changed code without shipping a
    // whole 200-line handler.
    const lean = options.lean ? { ...LEAN_DEFAULTS, ...(typeof options.lean === 'object' ? options.lean : {}) } : null;
    let handlerSource: string | undefined;
    if (options.workspaceFileContent && target.anchor?.span) {
        const fileContent = options.workspaceFileContent(target.filePath);
        const start = target.anchor.span.start ?? 0;
        const end = target.anchor.span.end ?? start;
        if (fileContent && end > start && end <= fileContent.length) {
            handlerSource = lean
                ? windowChangedSource(fileContent, options.baselineFileContent?.(target.filePath), { start, end }, lean)
                : fileContent.slice(start, end);
        }
    }

    // #866: trim the graph metadata to diff-relevant + top-K when lean — keep
    // ALL modified items (the cross-layer impact, the whole point of CodeAtlas)
    // and cap the unchanged noise, so adding source nets leaner than today's
    // full graph dump on deep chains.
    // #865 — downstream participant source, scoped to the called functions in
    // the resolved interactions (NOT whole files). For each message (modified
    // first), resolve the called method in the target participant's file and
    // slice that function's body. Lean-only + needs a content resolver; capped
    // by count + lines so deep chains stay lean.
    let participantSources: EntryPointPack['participantSources'];
    if (lean && options.workspaceFileContent) {
        const participantFile = new Map<string, string | undefined>();
        for (const c of callsInto) participantFile.set(c.participant, c.filePath);
        const ordered = [...messages].sort((a, b) => (isModified(b) ? 1 : 0) - (isModified(a) ? 1 : 0));
        const seen = new Set<string>();
        const out: NonNullable<EntryPointPack['participantSources']> = [];
        for (const msg of ordered) {
            if (out.length >= lean.maxParticipantSources) break;
            const fp = participantFile.get(msg.to);
            // The interaction's called method (strip args + any receiver prefix).
            const fnName = (msg.label || '').replace(/\s*\(.*$/, '').trim();
            if (!fp || !fnName) continue;
            const key = `${fp}::${fnName}`;
            if (seen.has(key)) continue;
            const span = findFunctionSpan(snapshot, fp, fnName);
            if (!span) continue;
            const content = options.workspaceFileContent(fp);
            if (!content || span.end <= span.start || span.end > content.length) continue;
            const slice = capLines(content.slice(span.start, span.end), lean.maxParticipantSourceLines);
            if (!slice.trim()) continue;
            seen.add(key);
            out.push({ participant: msg.to, filePath: fp, functionName: fnName, source: slice, diff: msg.diff });
        }
        if (out.length > 0) participantSources = out;
    }

    const pack: EntryPointPack = {
        entryPoint: fallback,
        handlerSource,
        callsInto: lean ? trimToRelevant(callsInto, isModified, lean.maxCallsInto) : callsInto,
        messages: lean ? trimToRelevant(messages, isModified, lean.maxMessages) : messages,
        flowNodes: lean ? trimToRelevant(flowNodes, isModified, lean.maxFlowNodes) : flowNodes,
        siblings: lean ? siblings.slice(0, lean.maxSiblings) : siblings,
        ...(participantSources ? { participantSources } : {}),
    };
    if (modifiedFunctions.size > 0 || modifiedMessages.length > 0 || modifiedFlowNodes > 0) {
        pack.diff = {
            modifiedFunctions: [...modifiedFunctions],
            modifiedMessages,
            modifiedFlowNodes,
        };
    }
    return pack;
}

// ─── Diff summary ──────────────────────────────────────────────────────────

export interface DiffSummary {
    /** Files whose hash differs between baseline and working. */
    changedFiles: string[];
    /** Entry points added since baseline (in working, not in baseline). */
    addedEntryPoints: EntryPointSummary[];
    /** Entry points deleted (in baseline, not in working). */
    deletedEntryPoints: EntryPointSummary[];
    /** Entry points whose sequence graph carries modified nodes/edges. */
    modifiedEntryPoints: EntryPointSummary[];
    /** Clusters with at least one modified file. */
    modifiedClusters: Array<{ id: string; label: string }>;
}

export function getDiffSummary(snapshot: Snapshot, baseline: Snapshot): DiffSummary {
    const changedFiles: string[] = [];
    for (const [path, working] of Object.entries(snapshot.files ?? {})) {
        const base = baseline.files?.[path];
        if (!base || base.hash !== working.hash) changedFiles.push(path);
    }
    for (const path of Object.keys(baseline.files ?? {})) {
        if (!(path in (snapshot.files ?? {}))) changedFiles.push(path);
    }

    const workingApis = listEntryPoints(snapshot);
    const baselineApis = listEntryPoints(baseline);
    const byId = (ep: EntryPointSummary) => `${ep.method}:${ep.route}::${ep.filePath}`;
    const baselineIds = new Set(baselineApis.map(byId));
    const workingIds = new Set(workingApis.map(byId));

    const addedEntryPoints = workingApis.filter((ep) => !baselineIds.has(byId(ep)));
    const deletedEntryPoints = baselineApis.filter((ep) => !workingIds.has(byId(ep)));

    // Modified: same id, but the sequence-graph for the working snapshot has
    // any modified node/edge. Using the seq graph directly catches the
    // L3-cascade signal that the file-hash diff might miss when an
    // imported dependency changed.
    const modifiedEntryPoints: EntryPointSummary[] = [];
    for (const ep of workingApis) {
        if (!baselineIds.has(byId(ep))) continue;
        const seq = snapshot.graphs?.[`sequence:${ep.filePath}:${ep.handlerName}`];
        if (!seq) continue;
        const hasMod = seq.nodes.some((n) => n.diff && n.diff !== 'unchanged') ||
            seq.edges.some((e) => e.diff && e.diff !== 'unchanged');
        if (hasMod) modifiedEntryPoints.push(ep);
    }

    const modifiedClusters: DiffSummary['modifiedClusters'] = [];
    for (const c of Object.values(snapshot.clusters ?? {})) {
        if (c.diff && c.diff !== 'unchanged') {
            modifiedClusters.push({ id: c.id, label: c.label });
        }
    }

    return { changedFiles, addedEntryPoints, deletedEntryPoints, modifiedEntryPoints, modifiedClusters };
}

// ─── Impact-of-change ──────────────────────────────────────────────────────

/**
 * Given a file (and optionally a function within it), list every entry point
 * whose handler / call chain reaches it. The inverse of `getEntryPointPack` —
 * useful for "if I touch this, what gets affected?" questions.
 *
 * F60 (2027-01-01): an entry point is affected when
 *  - its handler is the named function, or lives in the file (`reachedBy: 'handler'`);
 *  - its handler reaches the file's functions (or the named function) through the call graph
 *    (`reachedBy: 'call-graph'`, with `via`: the shortest chain, handler first);
 *  - a middleware on its route is in the file, or reaches the change through the call graph (`'middleware'`;
 *    the middleware is found through the route file's import of its name);
 *  - for a whole-file question only: its sequence diagram has a participant in the file (`'sequence'`).
 * Before F60 only sequence participants counted, so a service reached through a barrel module
 * (`const { tokenService } = require('../services')`) affected nothing, and `functionName` widened
 * the match (any participant in the file, or one labelled with the name) instead of narrowing it.
 */
export interface ImpactEntryPoint extends EntryPointSummary {
    reachedBy: 'handler' | 'middleware' | 'call-graph' | 'sequence';
    /** For `call-graph` and `middleware`: call-graph keys (`file::function`) from the handler or middleware to the change. */
    via?: string[];
}

export interface ImpactOfChange {
    entryPoints: ImpactEntryPoint[];
    /** The seq graphs of the affected entry points. */
    affectedSequenceIds: string[];
    /** The call-graph functions the question names (the file's functions, or the one named). */
    changedFunctions: string[];
}

/** Call-graph depth for the reverse walk; deep enough for controller → service → repository → helper chains. */
const IMPACT_MAX_DEPTH = 12;

export function getImpactOfChange(snapshot: Snapshot, filePath: string, functionName?: string): ImpactOfChange {
    const fnMatches = (name: string) =>
        !functionName || name === functionName || name.endsWith(`.${functionName}`) || name.endsWith(`#${functionName}`);
    const keyOf = (fp: string, fn: string) => `${fp}::${fn}`;
    const splitKey = (key: string) => {
        const i = key.lastIndexOf('::');
        return { file: key.slice(0, i), fn: key.slice(i + 2) };
    };

    // Reverse adjacency from `calls` (the stored `calledBy` is not relied on).
    const nodes = snapshot.callGraph?.nodes ?? {};
    const callers = new Map<string, string[]>();
    for (const [key, node] of Object.entries(nodes)) {
        for (const callee of node.calls ?? []) {
            let list = callers.get(callee);
            if (!list) callers.set(callee, (list = []));
            list.push(key);
        }
    }
    const changedFunctions = Object.values(nodes)
        .filter((n) => n.filePath === filePath && fnMatches(n.functionName))
        .map((n) => n.key);

    // BFS from the changed functions towards their callers; `next` points one hop back towards the change.
    const next = new Map<string, string | null>();
    let frontier = changedFunctions;
    for (const k of frontier) next.set(k, null);
    for (let depth = 0; depth < IMPACT_MAX_DEPTH && frontier.length > 0; depth++) {
        const upcoming: string[] = [];
        for (const k of frontier) {
            for (const caller of callers.get(k) ?? []) {
                if (next.has(caller)) continue;
                next.set(caller, k);
                upcoming.push(caller);
            }
        }
        frontier = upcoming;
    }
    const chainFrom = (key: string): string[] => {
        const chain = [key];
        for (let cur = next.get(key); cur; cur = next.get(cur)) chain.push(cur);
        return chain;
    };

    const affectedSequenceIds: string[] = [];
    const entryPoints: ImpactEntryPoint[] = [];
    for (const a of Object.values(snapshot.apiIndex ?? {})) {
        const seqId = `sequence:${a.filePath}:${a.handlerName}`;
        const seq = snapshot.graphs?.[seqId];
        // The handler: the registration's own name, plus the participants the sequence anchors to a symbol
        // (the controller function a route file points at).
        const handlers = new Set<string>();
        if (a.handlerName) handlers.add(keyOf(a.filePath, a.handlerName));
        // F63: JS/TS sequences record the functions they start at (`meta.entryAnchors`); their other participants
        // (the services a controller calls) carry symbols too and are not the handler. Graphs without the list
        // (other languages' builders) keep the participant rule.
        const entryAnchors = (seq?.meta as { entryAnchors?: Array<{ filePath?: string; symbol?: string }> } | undefined)?.entryAnchors;
        if (Array.isArray(entryAnchors)) {
            for (const e of entryAnchors) if (e?.filePath && e.symbol) handlers.add(keyOf(e.filePath, e.symbol));
        } else {
            for (const n of seq?.nodes ?? []) {
                const anchor = n.anchor as { filePath?: string; symbol?: string; fallback?: boolean } | undefined;
                if (n.type === 'participant' && anchor?.filePath && anchor.symbol && !anchor.fallback) {
                    handlers.add(keyOf(anchor.filePath, anchor.symbol));
                }
            }
        }

        let reachedBy: ImpactEntryPoint['reachedBy'] | undefined;
        let via: string[] | undefined;
        for (const h of handlers) {
            const { file, fn } = splitKey(h);
            if (file === filePath && fnMatches(fn)) { reachedBy = 'handler'; break; }
        }
        if (!reachedBy) {
            for (const h of handlers) {
                if (!next.has(h)) continue;
                const chain = chainFrom(h);
                if (!via || chain.length < via.length) via = chain;
            }
            if (via) reachedBy = 'call-graph';
        }
        if (!reachedBy) {
            // Middlewares on the route (`validate(schema)`, `auth()`, `auth.required`), found through the
            // route file's import of their first name.
            const imports = snapshot.files?.[a.filePath]?.symbols?.imports ?? [];
            for (const mw of a.meta?.middlewares ?? []) {
                const [root, member] = mw.split('(')[0].split('.');
                const imp = imports.find((i) => i.specifiers?.some((sp) => sp.local === root));
                const mwFile = imp ? resolveImportPath(imp.source, a.filePath, snapshot.files ?? {}) : undefined;
                if (!mwFile) continue;
                const fnName = member ?? root;
                const fns = snapshot.files?.[mwFile]?.symbols?.functions ?? [];
                const fn = fns.find((f) => f.name === fnName)?.name ?? fns.find((f) => f.name.endsWith(`.${fnName}`))?.name;
                const mwKey = fn ? keyOf(mwFile, fn) : undefined;
                if (mwFile === filePath && (!functionName || (fn !== undefined && fnMatches(fn)))) {
                    reachedBy = 'middleware';
                    via = mwKey ? [mwKey] : undefined;
                    break;
                }
                if (mwKey && next.has(mwKey)) {
                    const chain = chainFrom(mwKey);
                    if (!via || chain.length < via.length) via = chain;
                    reachedBy = 'middleware';
                }
            }
        }
        if (!reachedBy && !functionName && seq?.nodes.some((n) => {
            const anchor = n.anchor as { filePath?: string; fallback?: boolean } | undefined;
            return n.type === 'participant' && anchor?.filePath === filePath && !anchor.fallback;
        })) {
            reachedBy = 'sequence';
        }
        if (!reachedBy) continue;

        if (seq) affectedSequenceIds.push(seqId);
        entryPoints.push({
            apiId: a.apiId,
            method: a.method,
            route: a.route,
            handlerName: a.handlerName,
            filePath: a.filePath,
            auth: a.meta?.auth,
            reachedBy,
            ...(via && (reachedBy === 'call-graph' || reachedBy === 'middleware') ? { via } : {}),
        });
    }
    return { entryPoints, affectedSequenceIds, changedFunctions };
}

// ─── Feature pack ──────────────────────────────────────────────────────────

export interface FeaturePack {
    cluster: { id: string; label: string; files: string[]; serviceId?: string };
    entryPoints: EntryPointSummary[];
    /** Subsystems this cluster talks to (other clusters / external services). */
    subsystems: string[];
    diff?: { changedFiles: string[]; modifiedEntryPoints: number };
}

export function getFeaturePack(snapshot: Snapshot, clusterId: string, baseline?: Snapshot): FeaturePack | null {
    const cluster = snapshot.clusters?.[clusterId];
    if (!cluster) return null;
    let entryPoints = listEntryPoints(snapshot, { clusterId });
    // #FEATURE-PACK-FALLBACK (2026-06-07) — Louvain can place a
    // controller in a sibling cluster while the cluster the user
    // expects (named after the domain) ends up holding only the
    // service / model files. Direct `clusterId` filtering then
    // returns zero entry points and the MCP `get_feature_pack` call
    // returns an empty list. Fallback: walk the call graph from each
    // API's handler and surface APIs whose downstream reaches a
    // function inside the cluster's files. Deduped against the strict
    // walk so we never emit the same `method:route` twice.
    if (entryPoints.length === 0) {
        const fileSet = new Set(cluster.files);
        const callGraph: any = (snapshot as any).callGraph;
        if (callGraph?.nodes && fileSet.size > 0) {
            const reachesFile = (callerKey: string, visited = new Set<string>()): boolean => {
                if (visited.has(callerKey)) return false;
                visited.add(callerKey);
                const node = callGraph.nodes[callerKey];
                if (!node) return false;
                for (const calleeKey of node.calls ?? []) {
                    const sep = calleeKey.lastIndexOf('::');
                    const calleeFile = sep > 0 ? calleeKey.slice(0, sep) : '';
                    if (fileSet.has(calleeFile)) return true;
                    if (reachesFile(calleeKey, visited)) return true;
                }
                return false;
            };
            const seen = new Set<string>();
            const fallback: ReturnType<typeof listEntryPoints> = [];
            for (const api of Object.values(snapshot.apiIndex ?? {})) {
                if (fileSet.has(api.filePath)) continue;
                const callerKey = `${api.filePath}::${api.handlerName}`;
                if (!reachesFile(callerKey)) continue;
                const id = `${api.method}:${api.route}`;
                if (seen.has(id)) continue;
                seen.add(id);
                const hit = listEntryPoints(snapshot).find(ep =>
                    ep.method === api.method && ep.route === api.route && ep.filePath === api.filePath,
                );
                if (hit) fallback.push({ ...hit, clusterId: cluster.id, clusterLabel: cluster.label });
            }
            entryPoints = fallback;
        }
    }
    const apiListGraph = snapshot.graphs?.[`api-list:${clusterId}`];
    const subsystems: string[] = [];
    if (apiListGraph) {
        const meta = (apiListGraph.meta ?? {}) as { subsystems?: Array<{ label: string }> };
        for (const s of (meta.subsystems ?? [])) subsystems.push(s.label);
    }
    const pack: FeaturePack = {
        cluster: { id: cluster.id, label: cluster.label, files: cluster.files, serviceId: cluster.serviceId },
        entryPoints,
        subsystems,
    };
    if (baseline) {
        const summary = getDiffSummary(snapshot, baseline);
        const changedFilesInCluster = summary.changedFiles.filter((f) => cluster.files.includes(f));
        const modifiedEntryPoints = summary.modifiedEntryPoints.filter((ep) => ep.clusterId === clusterId).length;
        if (changedFilesInCluster.length > 0 || modifiedEntryPoints > 0) {
            pack.diff = { changedFiles: changedFilesInCluster, modifiedEntryPoints };
        }
    }
    return pack;
}

// ─── Tier 1: function source slice ─────────────────────────────────────────

export interface FunctionSource {
    filePath: string;
    name: string;
    kind: 'function' | 'class' | 'variable';
    signature: string;
    span: { start: number; end: number };
    /** The raw source slice for the function body (signature + body if available). */
    source: string;
    /** Approximate line range (1-indexed) for IDE-style links. */
    lineRange?: { startLine: number; endLine: number };
    /**
     * F14: how the requested (filePath, symbolName) was matched, when it was not
     * an exact symbol in that file: 'class-member' (bare method name → its
     * class-qualified symbol), 'import' (defined in a module the file imports),
     * 'workspace-unique' (the only function with that name in the workspace),
     * 'anchor' (an anonymous handler, sliced from its route registration, or a
     * handler that is no function in the file, such as a wrapped default export
     * or a mounted router: its registration statement, F44).
     */
    resolvedVia?: 'class-member' | 'import' | 'workspace-unique' | 'anchor';
}

/**
 * Return a single function's source slice by file path + symbol name. Cheaper
 * than `get_entrypoint_pack` for the common "show me the impl" case — typical
 * response is 200-2000 tokens vs 2-20KB for a full file read.
 */
export function getFunctionSource(
    snapshot: Snapshot,
    filePath: string,
    symbolName: string,
    resolveContent: (path: string) => string | undefined,
): FunctionSource | null {
    if (!snapshot.files?.[filePath]) return null;

    type Fn = NonNullable<NonNullable<Snapshot['files'][string]['symbols']>['functions']>[number];
    const leafOf = (name: string) => name.split(/[.#]|::/).pop() ?? name;
    const functionsIn = (fp: string): Fn[] => snapshot.files?.[fp]?.symbols?.functions ?? [];
    const exactIn = (fp: string) => functionsIn(fp).find((f) => f.name === symbolName);
    const leafIn = (fp: string) => {
        const hits = functionsIn(fp).filter((f) => f.kind !== 'class' && f.name !== symbolName && leafOf(f.name) === symbolName);
        return hits.length === 1 ? hits[0] : undefined;
    };

    // 1. Exact symbol in the requested file.
    const exact = exactIn(filePath);
    if (exact) return sliceFunction(filePath, exact, resolveContent);
    // 2. Class-qualified method in the same file (`welcome` → `WelcomeController.welcome`).
    const member = leafIn(filePath);
    if (member) return { ...sliceFunction(filePath, member, resolveContent), resolvedVia: 'class-member' };
    // 3. Defined in a module the file imports (Express route → controller module).
    for (const target of importedModuleFiles(snapshot, filePath)) {
        const hit = exactIn(target) ?? leafIn(target);
        if (hit) return { ...sliceFunction(target, hit, resolveContent), resolvedVia: 'import' };
    }
    // 4. Anonymous handler: slice the closure from its API registration anchor.
    if (symbolName.startsWith('anonymous@')) {
        const api = Object.values(snapshot.apiIndex ?? {}).find((a) => a.filePath === filePath && a.handlerName === symbolName);
        const content = resolveContent(filePath);
        const start = api?.anchor?.span?.start;
        if (content && typeof start === 'number') {
            const end = closureEnd(content, start);
            if (end > start) {
                const source = content.slice(start, end);
                const startLine = (content.slice(0, start).match(/\n/g)?.length ?? 0) + 1;
                return {
                    filePath, name: symbolName, kind: 'function', signature: source.split('\n')[0].trim(),
                    span: { start, end }, source,
                    lineRange: { startLine, endLine: startLine + (source.match(/\n/g)?.length ?? 0) },
                    resolvedVia: 'anchor',
                };
            }
        }
        return null;
    }
    // 5. Last resort: the ONE function in the workspace with this (leaf) name.
    //    Ambiguous names return null rather than a guess.
    const matches: Array<{ fp: string; fn: Fn }> = [];
    for (const fp of Object.keys(snapshot.files)) {
        for (const f of functionsIn(fp)) {
            if (f.kind !== 'class' && (f.name === symbolName || leafOf(f.name) === symbolName)) matches.push({ fp, fn: f });
        }
    }
    if (matches.length === 1) return { ...sliceFunction(matches[0].fp, matches[0].fn, resolveContent), resolvedVia: 'workspace-unique' };
    // 6. F44: the handler is not a function in this file: a wrapped default export
    //    (`export default createNextApiHandler({ … })`) or a mounted router
    //    (`.nest("/a", b)`). Return the registration statement the entry point
    //    is anchored to, rather than "not found".
    const api = Object.values(snapshot.apiIndex ?? {}).find((a) =>
        a.filePath === filePath && a.handlerName === symbolName && typeof a.anchor?.span?.start === 'number');
    const content = api ? resolveContent(filePath) : undefined;
    const range = api && content ? registrationRange(content, api.anchor!.span!.start) : null;
    if (content && range) {
        const source = content.slice(range.start, range.end);
        const startLine = (content.slice(0, range.start).match(/\n/g)?.length ?? 0) + 1;
        return {
            filePath, name: symbolName, kind: 'variable', signature: source.split('\n')[0].trim(),
            span: range, source,
            lineRange: { startLine, endLine: startLine + (source.match(/\n/g)?.length ?? 0) },
            resolvedVia: 'anchor',
        };
    }
    return null;
}

/**
 * The statement around a registration anchor: from the first non-blank
 * character of the anchor's line to the end of its bracketed call, following
 * method chains (`Router::new().nest("/a", b)`) and taking a trailing `;`.
 * Strings and comments are skipped. Returns null when the statement runs out
 * of its enclosing block or past 20k characters.
 */
function registrationRange(content: string, at: number): { start: number; end: number } | null {
    if (at < 0 || at >= content.length) return null;
    let start = content.lastIndexOf('\n', at - 1) + 1;
    while (start < at && (content[start] === ' ' || content[start] === '\t')) start++;
    const limit = Math.min(content.length, start + 20_000);
    let depth = 0;
    let sawBracket = false;
    let quote: string | null = null;
    for (let i = start; i < limit; i++) {
        const ch = content[i];
        if (quote) { if (ch === '\\') { i++; continue; } if (ch === quote) quote = null; continue; }
        if (ch === '/' && content[i + 1] === '/') { const nl = content.indexOf('\n', i); if (nl === -1) return null; i = nl - 1; continue; }
        if (ch === '/' && content[i + 1] === '*') { const close = content.indexOf('*/', i + 2); if (close === -1) return null; i = close + 1; continue; }
        if (ch === '"' || ch === "'" || ch === '`') { quote = ch; continue; }
        if (ch === '(' || ch === '[' || ch === '{') { depth++; sawBracket = true; continue; }
        if (ch === ')' || ch === ']' || ch === '}') {
            depth--;
            if (depth < 0) return null;
            if (depth > 0) continue;
            let j = i + 1;
            while (j < limit && /\s/.test(content[j])) j++;
            if (content[j] === '.' || (content[j] === '?' && content[j + 1] === '.')) { i = j - 1; continue; }
            return { start, end: content[j] === ';' ? j + 1 : i + 1 };
        }
        if (depth === 0 && ch === ';') return { start, end: i + 1 };
        if (depth === 0 && ch === '\n' && !sawBracket && i > at) return { start, end: i };
    }
    return null;
}

function sliceFunction(
    filePath: string,
    fn: { name: string; kind: FunctionSource['kind']; signature?: string; bodyText?: string; span: { start: number; end: number } },
    resolveContent: (path: string) => string | undefined,
): FunctionSource {
    const content = resolveContent(filePath);
    if (!content) {
        // Fall back to stored bodyText so the caller still gets the body even
        // when the lazy-content column has been dropped (#354/#355).
        return {
            filePath,
            name: fn.name,
            kind: fn.kind,
            signature: fn.signature ?? '',
            span: fn.span,
            source: `${fn.signature} {\n${fn.bodyText}\n}`,
        };
    }
    // Some parsers (Java, Ruby, C#, Swift) store an empty span ({0,0}); find the
    // declaration by its signature instead of returning an empty slice (F14).
    const span = fn.span.end > fn.span.start ? fn.span : (locateBySignature(content, fn.signature ?? '') ?? fn.span);
    const source = content.slice(span.start, span.end);
    // Best-effort line range — count newlines in the preceding chunk.
    const before = content.slice(0, span.start);
    const startLine = (before.match(/\n/g)?.length ?? 0) + 1;
    const endLine = startLine + (source.match(/\n/g)?.length ?? 0);
    return {
        filePath,
        name: fn.name,
        kind: fn.kind,
        signature: fn.signature ?? '',
        span,
        source,
        lineRange: { startLine, endLine },
    };
}

/**
 * Span of a declaration found by its signature's last line (`String welcome()`
 * is found inside `public String welcome() {`). The block runs to the matching
 * `}` for brace languages, or by indentation (plus a closing `end`) for Ruby
 * and Python. Returns null when the signature is not in the content.
 */
function locateBySignature(content: string, signature: string): { start: number; end: number } | null {
    let key = signature.split('\n').map((l) => l.trim()).filter(Boolean).pop();
    if (!key) return null;
    let at = content.indexOf(key);
    if (at === -1 && key.includes('(')) {
        // Some parsers store the signature without its parameters (Swift:
        // `func delete()` for `func delete(_ req: Request) throws -> …`). Match the
        // declaration head up to the `(` as a whole word instead.
        const head = key.slice(0, key.indexOf('(')).trim();
        const m = head ? new RegExp(`(^|[^\\w.])${head.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\(`, 'm').exec(content) : null;
        if (m) { at = m.index + m[1].length; key = head; }
    }
    if (at === -1) return null;
    const start = content.lastIndexOf('\n', at) + 1;
    const lineEnd = content.indexOf('\n', at) === -1 ? content.length : content.indexOf('\n', at);
    // Brace block: an opening `{` on the declaration line or the next line.
    const nextLineEnd = content.indexOf('\n', lineEnd + 1) === -1 ? content.length : content.indexOf('\n', lineEnd + 1);
    const brace = content.indexOf('{', at + key.length);
    if (brace !== -1 && brace <= nextLineEnd && !content.slice(at + key.length, brace).includes(';')) {
        const end = balancedBlockEnd(content, brace);
        if (end > brace) return { start, end };
    }
    // Indentation block (Ruby `def … end`, Python `def …:`).
    const indentOf = (line: string) => line.length - line.trimStart().length;
    const lines = content.slice(start).split('\n');
    const baseIndent = indentOf(lines[0]);
    let offset = lines[0].length + 1;
    for (let i = 1; i < lines.length; i++) {
        const line = lines[i];
        if (line.trim() === '' || indentOf(line) > baseIndent) { offset += line.length + 1; continue; }
        if (line.trim() === 'end' && indentOf(line) === baseIndent) offset += line.length;
        break;
    }
    return { start, end: Math.min(content.length, start + offset) };
}

/** Offset just past the `}` that closes the `{` at `open`; string literals are skipped. */
function balancedBlockEnd(content: string, open: number): number {
    let depth = 0;
    let quote: string | null = null;
    const limit = Math.min(content.length, open + 50_000);
    for (let j = open; j < limit; j++) {
        const ch = content[j];
        if (quote) { if (ch === '\\') { j++; continue; } if (ch === quote) quote = null; continue; }
        if (ch === '"' || ch === "'" || ch === '`') { quote = ch; continue; }
        if (ch === '{') depth++;
        else if (ch === '}') { depth--; if (depth === 0) return j + 1; }
    }
    return open;
}

/**
 * End offset of the closure registered at `start` (e.g. `Route::get('/', function () { … });`
 * or Ktor `delete("/x/{id}") { … }`): skip the registration's argument list, then
 * balance the first `{ … }` block after it. Braces inside string literals are
 * ignored. Returns `start` when no balanced block is found within 20k chars.
 */
function closureEnd(content: string, start: number): number {
    const limit = Math.min(content.length, start + 20_000);
    let i = start;
    let parenDepth = 0;
    let sawParen = false;
    let quote: string | null = null;
    // Pass the call's own `( … )` argument list first, so a route like "/x/{id}"
    // is not mistaken for the body.
    for (; i < limit; i++) {
        const ch = content[i];
        if (quote) { if (ch === '\\') { i++; continue; } if (ch === quote) quote = null; continue; }
        if (ch === '"' || ch === "'" || ch === '`') { quote = ch; continue; }
        if (ch === '(') { parenDepth++; sawParen = true; continue; }
        if (ch === ')') { parenDepth--; if (sawParen && parenDepth === 0) { i++; break; } continue; }
        if (ch === '{' && parenDepth > 0) break; // closure inside the argument list (PHP, JS)
        if (ch === '{' && parenDepth === 0) break; // trailing lambda (Ktor, Swift)
    }
    // Balance the first block from here.
    const open = content.indexOf('{', i - (content[i - 1] === '{' ? 1 : 0));
    if (open === -1 || open >= limit) return start;
    const close = balancedBlockEnd(content, open);
    return close > open ? close : start;
}

// ─── Tier 1: API surface diff ──────────────────────────────────────────────

export interface ApiSurfaceDiff {
    /** Routes added since baseline (method + route + cluster + auth flag). */
    added: Array<{ method: string; route: string; clusterLabel?: string; auth?: 'required' | 'optional' }>;
    /** Routes removed since baseline. */
    removed: Array<{ method: string; route: string; clusterLabel?: string }>;
    /** Routes whose middleware/auth flag changed across snapshots. */
    contractChanges: Array<{
        method: string;
        route: string;
        clusterLabel?: string;
        previousAuth?: string;
        currentAuth?: string;
        addedMiddlewares?: string[];
        removedMiddlewares?: string[];
    }>;
    /** Aggregate counters for quick PR-summary lines. */
    counts: { added: number; removed: number; contractChanges: number };
}

export function getApiSurfaceDiff(snapshot: Snapshot, baseline: Snapshot): ApiSurfaceDiff {
    const fileToCluster = new Map<string, string>();
    for (const c of Object.values(snapshot.clusters ?? {})) {
        for (const f of c.files) fileToCluster.set(f, c.name ?? c.label);
    }

    const workingById = new Map<string, ApiRecord>();
    for (const a of Object.values(snapshot.apiIndex ?? {})) {
        workingById.set(`${a.method}:${a.route}::${a.filePath}`, a);
    }
    const baselineById = new Map<string, ApiRecord>();
    for (const a of Object.values(baseline.apiIndex ?? {})) {
        baselineById.set(`${a.method}:${a.route}::${a.filePath}`, a);
    }

    const added: ApiSurfaceDiff['added'] = [];
    const removed: ApiSurfaceDiff['removed'] = [];
    const contractChanges: ApiSurfaceDiff['contractChanges'] = [];

    for (const [id, a] of workingById) {
        if (!baselineById.has(id)) {
            added.push({
                method: a.method,
                route: a.route,
                clusterLabel: fileToCluster.get(a.filePath),
                auth: a.meta?.auth,
            });
        } else {
            const b = baselineById.get(id)!;
            const prevAuth = b.meta?.auth;
            const curAuth = a.meta?.auth;
            const prevMws = new Set(b.meta?.middlewares ?? []);
            const curMws = new Set(a.meta?.middlewares ?? []);
            const addedMws = [...curMws].filter((m) => !prevMws.has(m));
            const removedMws = [...prevMws].filter((m) => !curMws.has(m));
            if (prevAuth !== curAuth || addedMws.length > 0 || removedMws.length > 0) {
                contractChanges.push({
                    method: a.method,
                    route: a.route,
                    clusterLabel: fileToCluster.get(a.filePath),
                    previousAuth: prevAuth,
                    currentAuth: curAuth,
                    addedMiddlewares: addedMws.length > 0 ? addedMws : undefined,
                    removedMiddlewares: removedMws.length > 0 ? removedMws : undefined,
                });
            }
        }
    }
    for (const [id, a] of baselineById) {
        if (!workingById.has(id)) {
            removed.push({
                method: a.method,
                route: a.route,
                clusterLabel: fileToCluster.get(a.filePath),
            });
        }
    }

    return { added, removed, contractChanges, counts: { added: added.length, removed: removed.length, contractChanges: contractChanges.length } };
}

// ─── Tier 1: pre-edit briefing ─────────────────────────────────────────────

export interface PreEditBrief {
    target: { filePath: string; symbolName?: string };
    /** Function source (when symbolName is supplied). */
    source?: FunctionSource | null;
    /** Entry points reached BY this function (downstream). */
    impactedEntryPoints: EntryPointSummary[];
    /** Sibling functions defined in the same file. */
    siblingFunctions: string[];
    /** Imports / external modules this file uses. */
    importsUsed: string[];
    /** Recent diff state — has this file been touched in the current working snapshot? */
    diff?: { fileChanged: boolean; hash?: string; baselineHash?: string };
    /** Total tokens of the brief (rough), so the LLM can budget. */
    approximateTokens: number;
}

export function getPreEditBrief(
    snapshot: Snapshot,
    baseline: Snapshot,
    filePath: string,
    symbolName: string | undefined,
    resolveContent: (path: string) => string | undefined,
): PreEditBrief | null {
    const file = snapshot.files?.[filePath];
    if (!file) return null;

    const source = symbolName ? getFunctionSource(snapshot, filePath, symbolName, resolveContent) ?? null : undefined;
    const impact = getImpactOfChange(snapshot, filePath, symbolName);

    const siblingFunctions = (file.symbols?.functions ?? [])
        .filter((f) => f.name !== symbolName)
        .map((f) => f.name);
    const importsUsed = (file.symbols?.imports ?? []).map((i) => i.source);

    const baselineFile = baseline.files?.[filePath];
    const fileChanged = !baselineFile || baselineFile.hash !== file.hash;
    const diff = fileChanged
        ? { fileChanged, hash: file.hash, baselineHash: baselineFile?.hash }
        : undefined;

    const brief: PreEditBrief = {
        target: { filePath, symbolName },
        source,
        impactedEntryPoints: impact.entryPoints,
        siblingFunctions,
        importsUsed,
        diff,
        approximateTokens: 0,
    };
    brief.approximateTokens = Math.ceil(Buffer.byteLength(JSON.stringify(brief), 'utf8') / 4);
    return brief;
}

// ─── Tier 1: health report ─────────────────────────────────────────────────

export function getHealthReport(snapshot: Snapshot): HealthReport | null {
    return snapshot.health ?? null;
}
