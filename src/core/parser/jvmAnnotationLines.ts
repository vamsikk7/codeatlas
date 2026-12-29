/**
 * Line-level helpers for Java/Kotlin annotation blocks, shared by the JVM
 * framework plugin (which annotation block a JAX-RS annotation belongs to, F34)
 * and the detector (which class a JAX-RS route lives in, F39).
 */

const ANNOTATION_RE = /@[\w.:]+(?:\s*\((?:[^()"']|"[^"]*"|'[^']*'|\([^()]*\))*\))?/g;

/** True for a blank line, a comment line, or a line holding only annotations. */
export function isAnnotationOrCommentLine(line: string): boolean {
    const t = line.trim();
    if (!t || /^(?:\/\/|\/\*|\*)/.test(t)) return true;
    return t.replace(ANNOTATION_RE, '').replace(/\/\/.*$/, '').replace(/\/\*.*?\*\//g, '').trim() === '';
}

/**
 * Index of the `}` that closes the `{` at `open`, skipping braces inside
 * string literals (including `"""` text blocks and Kotlin templates), char
 * literals and comments. Returns `source.length` when unbalanced.
 */
export function matchingBrace(source: string, open: number): number {
    let depth = 0;
    for (let i = open; i < source.length; i++) {
        const c = source[i];
        if (c === '/' && source[i + 1] === '/') { const e = source.indexOf('\n', i); i = e < 0 ? source.length : e; continue; }
        if (c === '/' && source[i + 1] === '*') { const e = source.indexOf('*/', i + 2); i = e < 0 ? source.length : e + 1; continue; }
        if (c === '"' && source.startsWith('"""', i)) { const e = source.indexOf('"""', i + 3); i = e < 0 ? source.length : e + 2; continue; }
        if (c === '"' || c === '\'') {
            let j = i + 1;
            while (j < source.length && source[j] !== c && source[j] !== '\n') j += source[j] === '\\' ? 2 : 1;
            i = j;
            continue;
        }
        if (c === '{') depth++;
        else if (c === '}') { depth--; if (depth === 0) return i; }
    }
    return source.length;
}

export interface JaxrsClassRange { start: number; end: number; prefix: string }

/**
 * F39 (2026-12-29): every class / interface / object body in a JVM source file,
 * with the JAX-RS class-level `@Path` prefix of that declaration ('' when it has
 * none). A route takes the prefix of the innermost body that contains it, so
 * nested helper classes and several classes per file keep their own scope.
 */
export function extractJaxrsClassRanges(source: string): JaxrsClassRange[] {
    if (!source.includes('@Path')) return [];
    const out: JaxrsClassRange[] = [];
    const classRe = /\b(?:class|interface|object)\s+[A-Za-z_]\w*/g;
    let m: RegExpExecArray | null;
    while ((m = classRe.exec(source)) !== null) {
        const lineStart = source.lastIndexOf('\n', m.index - 1) + 1;
        // The declaration's own annotations: on its line before the keyword, and
        // on the annotation/comment lines directly above it.
        let blockStart = lineStart;
        for (let i = 0; i < 30 && blockStart > 0; i++) {
            const prev = source.lastIndexOf('\n', blockStart - 2) + 1;
            if (!isAnnotationOrCommentLine(source.slice(prev, blockStart - 1))) break;
            blockStart = prev;
        }
        const block = source.slice(blockStart, m.index);
        if (/^\s*(?:\/\/|\*)/.test(source.slice(lineStart, m.index))) continue; // the word is in a comment
        const open = source.indexOf('{', m.index + m[0].length);
        if (open < 0) continue;
        // A body brace belongs to this declaration only if no statement ends first
        // (Kotlin `class X(val a: Int)` with no body, followed by other code).
        if (/[;]/.test(source.slice(m.index, open))) continue;
        const p = /@Path\s*\(\s*(?:value\s*=\s*)?["']([^"']*)["']\s*\)/.exec(block);
        const raw = p ? p[1].trim().replace(/\/+$/, '') : '';
        out.push({ start: open, end: matchingBrace(source, open), prefix: raw ? (raw.startsWith('/') ? raw : '/' + raw) : '' });
    }
    return out;
}

/** Prefix of the innermost class body containing `index` ('' outside any class). */
export function jaxrsPrefixAt(ranges: JaxrsClassRange[], index: number): string {
    let best: JaxrsClassRange | undefined;
    for (const r of ranges) {
        if (r.start < index && index < r.end && (!best || r.start > best.start)) best = r;
    }
    return best?.prefix ?? '';
}
