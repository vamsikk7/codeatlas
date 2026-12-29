/**
 * F35 (2026-12-29): Expo Router API routes are the URL Expo serves (D-8).
 *
 * Expo serves any `name+api.ts` file under `app/` at its path without the
 * `+api` suffix and without route groups: `app/api/chat+api.ts` → `/api/chat`,
 * `app/(auth)/login+api.ts` → `/login`. They need not live under `app/api/`.
 * The Next.js App Router pattern only looked under `app/api/` and kept the
 * suffix, so the corpus showed `POST /api/chat+api`, and an Expo API route
 * elsewhere under `app/` was not detected at all.
 */
import { describe, it, expect } from 'vitest';
import { detectFrameworkApis } from '../frameworkDetector';

const routes = (src: string, file: string) =>
    detectFrameworkApis(src, file, 'typescript').map((a) => `${a.method} ${a.route}`).sort();

describe('Expo Router +api routes (F35)', () => {
    it('drops the +api suffix under app/api/', () => {
        expect(routes('export async function POST(req: Request) { return Response.json({}); }',
            'with-router-ai/src/app/api/chat+api.ts')).toEqual(['POST /api/chat']);
    });

    it('keeps dynamic segments', () => {
        expect(routes('export async function GET(req: Request) { return new Response(""); }',
            'with-satori/app/api/icon/[icon]+api.tsx')).toEqual(['GET /api/icon/[icon]']);
    });

    it('detects +api files outside app/api and drops route groups', () => {
        expect(routes('export function GET() { return Response.json({ ok: true }); }',
            'app/(auth)/login+api.ts')).toEqual(['GET /login']);
        expect(routes('export async function GET() { return Response.json({}); }',
            'app/hello+api.ts')).toEqual(['GET /hello']);
    });

    it('leaves Next.js route handlers as they are', () => {
        expect(routes('export async function GET() { return Response.json([]); }',
            'app/api/users/route.ts')).toEqual(['GET /api/users']);
    });
});
