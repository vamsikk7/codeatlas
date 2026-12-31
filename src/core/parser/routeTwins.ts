/**
 * routeTwins.ts — when a cross-file router-tracker route (Go, Kotlin) and an
 * existing per-file record are the same registration.
 *
 * The per-file extractor sees one file: it emits a route without the prefix
 * of a group defined elsewhere (`/:cityID`, or `/` for `group.Get("", h)`).
 * The tracker emits the full path for the same call (and, before F52, joined
 * `/api/products` and `/` into `/api/products/`, while the per-file extractor
 * wrote `/api/products`). Both are kept only if these checks say they differ
 * (F50, F52).
 */

/** A route path without its trailing slash (`/` stays `/`). CodeAtlas spells a
 *  route on a group's own path without the slash (the per-file extractor always
 *  has; the tracker does too since F52), so two spellings of one registration
 *  are one route. The frameworks differ on the wire: Fiber answers both by
 *  default, Gin redirects to the registered spelling, Echo treats them as two
 *  paths; the listed spelling is not always the one Gin or Echo registered. */
export function normRoutePath(p: string): string {
    return p.length > 1 ? p.replace(/\/+$/, '') || '/' : p;
}

/** Same route path, ignoring a trailing slash. */
export function sameRoutePath(a: string, b: string): boolean {
    return normRoutePath(a) === normRoutePath(b);
}

/**
 * True when `existingRoute` is the per-file, unprefixed copy of the tracker
 * route `trackerPath`, registered with `trackerRelPath` at its call site.
 * A bare `/` is a twin only when the tracker route was itself registered on
 * the group's own path (`""` or `/`): a handler really registered at `/`
 * and again under a group keeps both routes (F52).
 */
export function isUnprefixedTwin(trackerPath: string, trackerRelPath: string | undefined, existingRoute: string): boolean {
    const t = normRoutePath(trackerPath);
    const e = normRoutePath(existingRoute);
    if (t === e) return true;
    if (e === '/') return trackerRelPath !== undefined && normRoutePath(trackerRelPath || '/') === '/';
    return t.endsWith(e);
}
