/**
 * F37b (2026-12-29): which files under an app/ directory are Next.js App Router
 * components rather than routes.
 *
 * In the App Router a route is a folder with a `page.*` file, and every other
 * file under app/ is a component, a helper or a special file. Expo Router also
 * uses app/, but there every file is a route, and nothing is named `page.*`. A
 * single file can't say which of the two it belongs to, so the per-file rule in
 * `react.ts` only excludes files with a Next.js marker. The project can: an app/
 * directory that holds any `page.*` file, at any depth, is a Next.js App Router
 * root.
 */

const SCRIPT_EXT = '(?:[cm]?[jt]sx?)';
const PAGE_UNDER_APP = new RegExp(`^(.*?(?:^|/)app/)(?:.*/)?page\\.${SCRIPT_EXT}$`);
const PAGE_FILE = new RegExp(`(?:^|/)page\\.${SCRIPT_EXT}$`);

/** The app/ directories (workspace-relative, ending in `app/`) that hold a page.* file. */
export function nextAppRouterRoots(filePaths: Iterable<string>): Set<string> {
    const roots = new Set<string>();
    for (const raw of filePaths) {
        const m = PAGE_UNDER_APP.exec(raw.replace(/\\/g, '/'));
        if (m) roots.add(m[1]);
    }
    return roots;
}

/** True for a file under a Next.js App Router root that is not a page.* file. */
export function isNextAppRouterComponent(filePath: string, roots: ReadonlySet<string>): boolean {
    if (roots.size === 0) return false;
    const p = filePath.replace(/\\/g, '/');
    if (PAGE_FILE.test(p)) return false;
    for (const root of roots) {
        if (p.startsWith(root)) return true;
    }
    return false;
}
