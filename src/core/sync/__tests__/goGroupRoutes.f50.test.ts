/**
 * F49 + F50 (2026-12-30) at the orchestrator level, init and rebuild.
 *
 * A Fiber app registers routes on router groups in router/router.go, with the
 * handlers in handlers/auth.go and middleware between the path and the
 * handler. Before: a route with middleware was anonymous or named after the
 * middleware, and every route re-anchored onto its handler's file was listed
 * twice (that record plus the cross-file tracker's router-file copy).
 */
import { describe, it, expect, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { SnapshotStore } from '../../storage/snapshotStore';
import { SyncOrchestrator } from '../syncOrchestrator';
import { CommentStore } from '../../storage/commentStore';

const ROUTER = `package router

import (
	"github.com/gofiber/fiber/v2"

	"example.com/app/handlers"
	"example.com/app/middleware"
)

func SetupRoutes(app *fiber.App) {
	api := app.Group("/api")
	auth := api.Group("/auth")
	auth.Post("/login", handlers.Login)
	auth.Post("/logout", middleware.Protected(), handlers.Logout)
}
`;

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

function write(root: string, rel: string, content: string) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), content);
}

async function setup() {
    const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'go-f50-'));
    dirs.push(ws);
    write(ws, 'go.mod', 'module example.com/app\n\ngo 1.22\n\nrequire github.com/gofiber/fiber/v2 v2.52.0\n');
    write(ws, 'main.go', 'package main\n\nimport (\n\t"github.com/gofiber/fiber/v2"\n\n\t"example.com/app/router"\n)\n\nfunc main() {\n\tapp := fiber.New()\n\trouter.SetupRoutes(app)\n\tapp.Listen(":3000")\n}\n');
    write(ws, 'router/router.go', ROUTER);
    write(ws, 'handlers/auth.go', 'package handlers\n\nimport "github.com/gofiber/fiber/v2"\n\nfunc Login(c *fiber.Ctx) error {\n\treturn c.SendString("ok")\n}\n\nfunc Logout(c *fiber.Ctx) error {\n\treturn c.SendString("bye")\n}\n');
    write(ws, 'middleware/auth.go', 'package middleware\n\nimport "github.com/gofiber/fiber/v2"\n\nfunc Protected() fiber.Handler {\n\treturn func(c *fiber.Ctx) error { return c.Next() }\n}\n');
    const store = new SnapshotStore(ws, { inMemoryOnly: true });
    const orch = new SyncOrchestrator(ws, store, new CommentStore());
    await orch.initialize();
    return { ws, store, orch };
}

/** Route entries as `METHOD route -> handler @ file`, sorted. */
function routes(store: SnapshotStore): string[] {
    return Object.values(store.getWorking().apiIndex)
        .filter((a) => a.method === 'POST' || a.method === 'GET')
        .map((a) => `${a.method} ${a.route} -> ${a.handlerName} @ ${a.filePath}`)
        .sort();
}

describe('Go group routes with middleware (F49, F50)', () => {
    it('lists each route once, with its real handler, anchored on the handler file', async () => {
        const { store } = await setup();
        expect(routes(store)).toEqual([
            'POST /api/auth/login -> Login @ handlers/auth.go',
            'POST /api/auth/logout -> Logout @ handlers/auth.go',
        ]);
        const logout = Object.values(store.getWorking().apiIndex).find((a) => a.route === '/api/auth/logout');
        expect((logout?.meta as { routeDeclFile?: string } | undefined)?.routeDeclFile).toBe('router/router.go');
    }, 60_000);

    it('keeps the index unchanged on a rebuild without changes, drops a deleted route, and restores it on revert', async () => {
        const { ws, store, orch } = await setup();
        const initial = routes(store);
        const abs = path.join(ws, 'router/router.go');

        await orch.rebuildFile(abs, undefined);
        expect(routes(store)).toEqual(initial);

        fs.writeFileSync(abs, ROUTER.replace('\tauth.Post("/logout", middleware.Protected(), handlers.Logout)\n', ''));
        await orch.rebuildFile(abs, undefined);
        expect(routes(store)).toEqual(['POST /api/auth/login -> Login @ handlers/auth.go']);

        fs.writeFileSync(abs, ROUTER);
        await orch.rebuildFile(abs, undefined);
        expect(routes(store)).toEqual(initial);
    }, 60_000);

    // F51: a route belongs to the file that registers it. Editing the handler
    // file (where the route is anchored) must not drop the route.
    it('keeps the routes when the handler file is edited', async () => {
        const { ws, store, orch } = await setup();
        const initial = routes(store);
        const handlers = path.join(ws, 'handlers/auth.go');
        fs.appendFileSync(handlers, '\n// edited\n');
        await orch.rebuildFile(handlers, undefined);
        expect(routes(store)).toEqual(initial);
    }, 60_000);
});
