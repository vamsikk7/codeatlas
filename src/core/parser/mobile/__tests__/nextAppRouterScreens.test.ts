/**
 * F37 (2026-12-29): Next.js App Router pages are screens at their URL.
 *
 * Only `export default function Name()` was read as a screen, but App Router
 * pages are usually async server components (`export default async function
 * Page()`), so js-nextjs found 1 of its 5 `page.tsx` files. The root
 * `app/page.tsx` was also routed `/page` instead of `/`.
 */
import { describe, it, expect } from 'vitest';
import { reactPlugin } from '../react';

const screens = (source: string, filePath: string) =>
    reactPlugin.detect(source, filePath, 'typescript')
        .filter((r) => r.method === 'SCREEN')
        .map((r) => `${r.route} ${r.handlerName}`);

describe('Next.js App Router screens (F37)', () => {
    it('routes the root page at /', () => {
        expect(screens('export default function HomePage() { return null; }', 'app/page.tsx')).toEqual(['/ HomePage']);
    });

    it('reads async server-component pages', () => {
        expect(screens('export default async function SearchPage(props: Props) { return null; }', 'app/search/page.tsx'))
            .toEqual(['/search SearchPage']);
        expect(screens('export default async function ProductPage() { return null; }', 'src/app/product/[handle]/page.tsx'))
            .toEqual(['/product/[handle] ProductPage']);
    });

    it('reads `export default Name;` pages', () => {
        expect(screens('const About = () => null;\nexport default About;\n', 'pages/about.tsx')).toEqual(['/about About']);
    });

    it('does not read Expo Router +middleware as a screen', () => {
        expect(screens('export default async function middleware(req: Request) { return null; }', 'app/+middleware.ts'))
            .toEqual([]);
    });

    it('still ignores components next to the page', () => {
        expect(screens('export default function ChildrenWrapper() { return null; }', 'app/search/children-wrapper.tsx'))
            .toEqual([]);
    });
});
