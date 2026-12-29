/**
 * F37b (2026-12-29): in a Next.js App Router tree only `page.*` files are screens.
 *
 * F37 excluded components under app/ only when they carried a Next.js marker
 * ('use client', 'use server', a `next` import or a `_private` folder), because a
 * per-file rule can't tell Next.js from Expo Router, where every file under app/
 * is a route. Plain components such as `app/Header.tsx` or `app/avatar.tsx` were
 * still read as screens: 22 of the 502 screens on the ts-nextjs-pages corpus repo.
 * The project can tell: an app/ directory that holds any `page.*` file is a
 * Next.js App Router root, and its other files are not routes.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { setGrammarsDir, resetTreeSitterForTesting } from '../../parser/treeSitterParser';
import { SyncOrchestrator } from '../syncOrchestrator';
import { SnapshotStore } from '../../storage/snapshotStore';
import { CommentStore } from '../../storage/commentStore';
import { nextAppRouterRoots, isNextAppRouterComponent } from '../../parser/mobile/nextAppRouterComponents';

beforeAll(() => {
    resetTreeSitterForTesting();
    setGrammarsDir(path.join(process.cwd(), 'grammars'));
});

function write(root: string, rel: string, content: string): void {
    const abs = path.join(root, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content);
}

function screens(store: SnapshotStore): string[] {
    return Object.values(store.getWorking().apiIndex)
        .filter((a) => a.method === 'SCREEN')
        .map((a) => `${a.filePath} ${a.handlerName}`)
        .sort();
}

function workspace(): string {
    const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'f37b-'));
    write(ws, 'package.json', JSON.stringify({ name: 'mono', private: true, workspaces: ['web', 'mobile'] }));
    // Next.js App Router app: one page, two plain components without any marker.
    write(ws, 'web/package.json', JSON.stringify({ name: 'web', dependencies: { next: '15.0.0', react: '19.0.0' } }));
    write(ws, 'web/app/page.tsx', 'import Header from "./Header";\nexport default async function Home() { return <Header />; }\n');
    write(ws, 'web/app/Header.tsx', 'export default function Header() { return <h1>Hi</h1>; }\n');
    write(ws, 'web/app/blog/avatar.tsx', 'export default function Avatar() { return <img />; }\n');
    write(ws, 'web/app/blog/page.tsx', 'import Avatar from "./avatar";\nexport default function BlogPage() { return <Avatar />; }\n');
    // Expo Router app: every file under app/ is a route, and none is named page.*.
    write(ws, 'mobile/package.json', JSON.stringify({ name: 'mobile', dependencies: { expo: '52.0.0', 'expo-router': '4.0.0' } }));
    write(ws, 'mobile/app/index.tsx', 'import { Text } from "react-native";\nexport default function Index() { return <Text>Home</Text>; }\n');
    write(ws, 'mobile/app/profile.tsx', 'import ProfileCard from "../components/ProfileCard";\nexport default function Profile() { return <ProfileCard />; }\n');
    return ws;
}

describe('nextAppRouterRoots / isNextAppRouterComponent (F37b)', () => {
    it('finds an app/ root only where a page.* file lives under it', () => {
        const roots = nextAppRouterRoots([
            'web/app/page.tsx', 'web/app/Header.tsx', 'web/app/blog/page.tsx',
            'mobile/app/index.tsx', 'mobile/app/profile.tsx',
            'src/app/(shop)/product/[id]/page.js', 'apps/site/package.json',
        ]);
        expect([...roots].sort()).toEqual(['src/app/', 'web/app/']);
    });

    it('never treats an Expo Router app/ (it has _layout.*) as a Next.js root, even with a page.* route', () => {
        const roots = nextAppRouterRoots(['mobile/app/_layout.tsx', 'mobile/app/page.tsx', 'mobile/app/profile.tsx']);
        expect([...roots]).toEqual([]);
    });

    it('keeps a file that imports react-native or expo, whatever its root', () => {
        const roots = new Set(['web/app/']);
        expect(isNextAppRouterComponent('web/app/Native.tsx', roots, 'import { View } from "react-native";')).toBe(false);
        expect(isNextAppRouterComponent('web/app/Expo.tsx', roots, 'import { Link } from "expo-router";')).toBe(false);
        expect(isNextAppRouterComponent('web/app/Header.tsx', roots, 'export default function Header() {}')).toBe(true);
    });

    it('treats every non-page file under a Next.js root as a component', () => {
        const roots = new Set(['web/app/']);
        expect(isNextAppRouterComponent('web/app/Header.tsx', roots)).toBe(true);
        expect(isNextAppRouterComponent('web/app/blog/avatar.tsx', roots)).toBe(true);
        expect(isNextAppRouterComponent('web/app/blog/page.tsx', roots)).toBe(false);
        expect(isNextAppRouterComponent('mobile/app/profile.tsx', roots)).toBe(false);
        expect(isNextAppRouterComponent('web/pages/about.tsx', roots)).toBe(false);
    });
});

describe('Next.js App Router components are not screens (F37b)', () => {
    it('initialize() keeps pages and Expo routes, and drops plain app/ components', async () => {
        const ws = workspace();
        const store = new SnapshotStore(ws);
        await store.load();
        await new SyncOrchestrator(ws, store, new CommentStore([])).initialize();

        expect(screens(store)).toEqual([
            'mobile/app/index.tsx Index',
            'mobile/app/profile.tsx Profile',
            'web/app/blog/page.tsx BlogPage',
            'web/app/page.tsx Home',
        ]);
    });

    it('rebuildFile() does not add a component created later under a Next.js root', async () => {
        const ws = workspace();
        const store = new SnapshotStore(ws);
        await store.load();
        const orch = new SyncOrchestrator(ws, store, new CommentStore([]));
        await orch.initialize();

        write(ws, 'web/app/Footer.tsx', 'export default function Footer() { return <footer />; }\n');
        await orch.rebuildFile(path.join(ws, 'web/app/Footer.tsx'));
        write(ws, 'web/app/about/page.tsx', 'export default function AboutPage() { return null; }\n');
        await orch.rebuildFile(path.join(ws, 'web/app/about/page.tsx'));

        const s = screens(store);
        expect(s).not.toContain('web/app/Footer.tsx Footer');
        expect(s).toContain('web/app/about/page.tsx AboutPage');
    });
});
