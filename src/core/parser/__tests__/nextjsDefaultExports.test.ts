/**
 * F29 (2026-12-29): Next.js API routes written in the other common shapes.
 *
 * The Pages Router pattern only matched `export default function name(...)`,
 * and the App Router pattern only `export function GET(...)`. In the Next.js
 * repo's own examples 175 of 464 API files produced no entry point: arrow
 * default exports, `export default handler;`, anonymous functions, wrapped
 * handlers, `export const GET = …` and `export { handler as GET }`.
 */
import { describe, it, expect } from 'vitest';
import { detectFrameworkApis } from '../frameworkDetector';
import { findAnonymousRouteBody } from '../anonRouteFinder';

const rows = (src: string, file: string) =>
    detectFrameworkApis(src, file, 'typescript').map((a) => `${a.method} ${a.route} ${a.handlerName}`).sort();

describe('Next.js Pages Router default exports (F29)', () => {
    it('detects an arrow default export', () => {
        expect(rows('export default (req, res) => {\n  res.status(200).json({ ok: true });\n};\n', 'pages/api/hello.js'))
            .toEqual(['ANY /api/hello anonymous@ANY:/api/hello']);
        expect(rows('export default async (_req) => new Response("ok");\n', 'pages/api/edge.ts'))
            .toEqual(['ANY /api/edge anonymous@ANY:/api/edge']);
    });

    it('detects an anonymous function default export', () => {
        expect(rows('export default function (req, res) {\n  res.end();\n}\n', 'src/pages/api/users/[id].ts'))
            .toEqual(['ANY /api/users/[id] anonymous@ANY:/api/users/[id]']);
    });

    it('detects `export default handler;` with the real handler name', () => {
        const src = 'async function handler(req, res) {\n  res.json([]);\n}\n\nexport default handler;\n';
        expect(rows(src, 'pages/api/posts.ts')).toEqual(['ANY /api/posts handler']);
    });

    it('detects a wrapped handler', () => {
        expect(rows('const handler = (req, res) => res.end();\nexport default withAuth(handler);\n', 'pages/api/me.ts'))
            .toEqual(['ANY /api/me handler']);
        // No handler function in the file: the handler is what the wrapper returns,
        // named after the wrapper.
        expect(rows('export default NextAuth(authOptions);\n', 'pages/api/auth/[...nextauth].ts'))
            .toEqual(['ANY /api/auth/[...nextauth] NextAuth']);
        expect(rows("const app = new Hono().basePath('/api');\nexport default handle(app);\n", 'pages/api/[...route].ts'))
            .toEqual(['ANY /api/[...route] handle']);
    });

    it('detects a generic wrapped handler', () => {
        expect(rows('export default createYoga<{ req: NextApiRequest }>({ schema });\n', 'pages/api/graphql.ts'))
            .toEqual(['ANY /api/graphql createYoga']);
    });

    it('ignores the same shapes outside pages/api (pages are screens, not API routes)', () => {
        expect(rows('export default () => <div />;\n', 'pages/about.tsx').filter((r) => r.startsWith('ANY'))).toEqual([]);
    });
});

describe('Next.js App Router route handlers (F29)', () => {
    it('detects `export const GET = …`', () => {
        const src = 'export const GET = async (req: NextRequest) => Response.json([]);\nexport const POST = withAuth(async (req) => Response.json({}));\n';
        expect(rows(src, 'app/api/items/route.ts')).toEqual(['GET /api/items GET', 'POST /api/items POST']);
    });

    it('detects re-exported and destructured method exports', () => {
        expect(rows('export { GET, POST } from "@/auth";\n', 'app/api/auth/[...nextauth]/route.ts'))
            .toEqual(['GET /api/auth/[...nextauth] GET', 'POST /api/auth/[...nextauth] POST']);
        expect(rows('export const { GET, POST, PUT } = serve(inngestConfig);\n', 'src/app/api/inngest/route.ts'))
            .toEqual(['GET /api/inngest GET', 'POST /api/inngest POST', 'PUT /api/inngest PUT']);
    });

    it('detects `export { handler as GET, handler as POST }`', () => {
        const src = 'const handler = NextAuth(authOptions);\nexport { handler as GET, handler as POST };\n';
        expect(rows(src, 'app/api/auth/[...nextauth]/route.ts')).toEqual([
            'GET /api/auth/[...nextauth] handler',
            'POST /api/auth/[...nextauth] handler',
        ]);
    });
});

describe('anonymous Next.js handlers resolve to their body (F29)', () => {
    it('finds the default-exported arrow and function bodies', async () => {
        const arrow = await findAnonymousRouteBody('export default (req, res) => {\n  res.json({ ok: true });\n};\n', 'javascript', 'ANY', '/api/hello');
        expect(arrow?.text).toContain('res.json');
        const fn = await findAnonymousRouteBody('export default async function (req, res) {\n  res.end("x");\n}\n', 'typescript', 'ANY', '/api/x');
        expect(fn?.text).toContain('res.end');
    });
});
