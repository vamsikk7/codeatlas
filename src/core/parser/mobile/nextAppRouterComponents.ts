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
 * root, unless it also holds an Expo Router `_layout.*` file (Next.js names its
 * layouts `layout.*`). A file that imports react-native or expo is never treated
 * as a Next.js component, whatever its directory.
 */

const SCRIPT_EXT = '(?:[cm]?[jt]sx?)';
const PAGE_UNDER_APP = new RegExp(`^(.*?(?:^|/)app/)(?:.*/)?page\\.${SCRIPT_EXT}$`);
const EXPO_LAYOUT_UNDER_APP = new RegExp(`^(.*?(?:^|/)app/)(?:.*/)?_layout\\.${SCRIPT_EXT}$`);
const PAGE_FILE = new RegExp(`(?:^|/)page\\.${SCRIPT_EXT}$`);
const NATIVE_IMPORT = /from\s+['"](?:react-native(?:-[\w-]+)?|expo(?:-[\w-]+)?)(?:\/[^'"]*)?['"]/;

/** The app/ directories (workspace-relative, ending in `app/`) that hold a page.* file. */
export function nextAppRouterRoots(filePaths: Iterable<string>): Set<string> {
    const roots = new Set<string>();
    const expoRoots = new Set<string>();
    for (const raw of filePaths) {
        const p = raw.replace(/\\/g, '/');
        const page = PAGE_UNDER_APP.exec(p);
        if (page) roots.add(page[1]);
        const layout = EXPO_LAYOUT_UNDER_APP.exec(p);
        if (layout) expoRoots.add(layout[1]);
    }
    for (const r of expoRoots) roots.delete(r);
    return roots;
}

/**
 * True for a file under a Next.js App Router root that is not a page.* file.
 * Pass the file's `source` so a React Native or Expo file is never excluded.
 */
export function isNextAppRouterComponent(filePath: string, roots: ReadonlySet<string>, source?: string): boolean {
    if (roots.size === 0) return false;
    const p = filePath.replace(/\\/g, '/');
    if (PAGE_FILE.test(p)) return false;
    if (source && NATIVE_IMPORT.test(source)) return false;
    for (const root of roots) {
        if (p.startsWith(root)) return true;
    }
    return false;
}
