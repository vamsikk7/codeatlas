/**
 * F52 (2026-12-31): a Go route on a router group's own path was listed twice.
 *
 * Two shapes from the go-fiber corpus:
 *  - A group defined in the router file, with `product.Get("/", h)`: the
 *    per-file record (`/api/products/`) and the cross-file tracker's record
 *    (`/api/products`) differed only by the trailing slash, so both stayed.
 *  - A group passed into a handler file that registers `cityRoute.Get("", h)`:
 *    the per-file record is the bare `/`, and the tracker's prefixed record
 *    (`/api/v1/cities`) does not end with `/`, so the bare twin stayed.
 * A handler that is really registered at `/` and again inside a group must
 * keep both routes.
 */
import { describe, it, expect, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { SnapshotStore } from '../../storage/snapshotStore';
import { SyncOrchestrator } from '../syncOrchestrator';
import { CommentStore } from '../../storage/commentStore';

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

function write(root: string, rel: string, content: string) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), content);
}

const GO_MOD = 'module example.com/app\n\ngo 1.22\n\nrequire github.com/gofiber/fiber/v2 v2.52.0\n';

async function init(files: Record<string, string>) {
    const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'go-f52-'));
    dirs.push(ws);
    write(ws, 'go.mod', GO_MOD);
    for (const [rel, content] of Object.entries(files)) write(ws, rel, content);
    const store = new SnapshotStore(ws, { inMemoryOnly: true });
    const orch = new SyncOrchestrator(ws, store, new CommentStore());
    await orch.initialize();
    return { ws, store, orch };
}

/** Route entries as `METHOD route -> handler @ file`, sorted. */
function routes(store: SnapshotStore): string[] {
    return Object.values(store.getWorking().apiIndex)
        .filter((a) => ['GET', 'POST', 'PUT', 'DELETE'].includes(a.method))
        .map((a) => `${a.method} ${a.route} -> ${a.handlerName} @ ${a.filePath}`)
        .sort();
}

const MAIN_ROUTER = 'package main\n\nimport (\n\t"github.com/gofiber/fiber/v2"\n\n\t"example.com/app/router"\n)\n\nfunc main() {\n\tapp := fiber.New()\n\trouter.SetupRoutes(app)\n\tapp.Listen(":3000")\n}\n';

const ROUTER_SAME_FILE_GROUPS = `package router

import (
	"github.com/gofiber/fiber/v2"

	"example.com/app/handlers"
	"example.com/app/middleware"
)

func SetupRoutes(app *fiber.App) {
	api := app.Group("/api")
	api.Get("/", handlers.Hello)

	product := api.Group("/products")
	product.Get("/", handlers.GetAllProducts)
	product.Get("/:id", handlers.GetProduct)
	product.Post("/", middleware.Protected(), handlers.CreateProduct)
}
`;

const HANDLERS_PRODUCT = 'package handlers\n\nimport "github.com/gofiber/fiber/v2"\n\nfunc Hello(c *fiber.Ctx) error { return c.SendString("hi") }\n\nfunc GetAllProducts(c *fiber.Ctx) error { return c.SendString("all") }\n\nfunc GetProduct(c *fiber.Ctx) error { return c.SendString("one") }\n\nfunc CreateProduct(c *fiber.Ctx) error { return c.SendString("new") }\n';
const MIDDLEWARE = 'package middleware\n\nimport "github.com/gofiber/fiber/v2"\n\nfunc Protected() fiber.Handler {\n\treturn func(c *fiber.Ctx) error { return c.Next() }\n}\n';

const MAIN_GROUP_PARAM = 'package main\n\nimport (\n\t"github.com/gofiber/fiber/v2"\n\n\t"example.com/app/city"\n)\n\nfunc main() {\n\tapp := fiber.New()\n\tcity.NewCityHandler(app.Group("/api/v1/cities"))\n\tapp.Listen(":3000")\n}\n';

const CITY_HANDLER = `package city

import "github.com/gofiber/fiber/v2"

type CityHandler struct{}

func NewCityHandler(cityRoute fiber.Router) {
	handler := &CityHandler{}
	cityRoute.Get("", handler.getCities)
	cityRoute.Post("", handler.createCity)
	cityRoute.Get("/:cityID", handler.getCity)
}

func (h *CityHandler) getCities(c *fiber.Ctx) error { return c.SendString("all") }

func (h *CityHandler) createCity(c *fiber.Ctx) error { return c.SendString("new") }

func (h *CityHandler) getCity(c *fiber.Ctx) error { return c.SendString("one") }
`;

/** One entry per METHOD + route, ignoring a trailing slash. */
function keys(list: string[]): string[] {
    return list.map((l) => {
        const [method, route] = l.split(' ');
        return `${method} ${route.length > 1 ? route.replace(/\/+$/, '') : route}`;
    });
}

describe('Go routes on a group\'s own path (F52)', () => {
    it('lists a group-root route once when the group is defined in the router file', async () => {
        const { store } = await init({
            'main.go': MAIN_ROUTER,
            'router/router.go': ROUTER_SAME_FILE_GROUPS,
            'handlers/product.go': HANDLERS_PRODUCT,
            'middleware/auth.go': MIDDLEWARE,
        });
        expect(routes(store)).toEqual([
            'GET /api -> Hello @ handlers/product.go',
            'GET /api/products -> GetAllProducts @ handlers/product.go',
            'GET /api/products/:id -> GetProduct @ handlers/product.go',
            'POST /api/products -> CreateProduct @ handlers/product.go',
        ]);
    }, 60_000);

    it('drops the bare "/" twin of a group passed into the handler file', async () => {
        const { store } = await init({
            'main.go': MAIN_GROUP_PARAM,
            'city/handler.go': CITY_HANDLER,
        });
        expect(routes(store)).toEqual([
            'GET /api/v1/cities -> getCities @ city/handler.go',
            'GET /api/v1/cities/:cityID -> getCity @ city/handler.go',
            'POST /api/v1/cities -> createCity @ city/handler.go',
        ]);
    }, 60_000);

    it('keeps the routes the same on a rebuild of the handler file', async () => {
        const { ws, store, orch } = await init({
            'main.go': MAIN_GROUP_PARAM,
            'city/handler.go': CITY_HANDLER,
        });
        const initial = routes(store);
        const abs = path.join(ws, 'city/handler.go');
        fs.appendFileSync(abs, '\n// edited\n');
        await orch.rebuildFile(abs, undefined);
        expect(routes(store)).toEqual(initial);
    }, 60_000);

    it('keeps one spelling when the router file is rebuilt, and on delete and revert', async () => {
        const files = {
            'main.go': MAIN_ROUTER,
            'router/router.go': ROUTER_SAME_FILE_GROUPS,
            'handlers/product.go': HANDLERS_PRODUCT,
            'middleware/auth.go': MIDDLEWARE,
        };
        const { ws, store, orch } = await init(files);
        const initial = routes(store);
        const abs = path.join(ws, 'router/router.go');

        fs.appendFileSync(abs, '\n// edited\n');
        await orch.rebuildFile(abs, undefined);
        expect(routes(store)).toEqual(initial);

        fs.writeFileSync(abs, ROUTER_SAME_FILE_GROUPS.replace('\tproduct.Get("/", handlers.GetAllProducts)\n', ''));
        await orch.rebuildFile(abs, undefined);
        expect(routes(store)).toEqual(initial.filter((l) => !l.startsWith('GET /api/products ->')));

        fs.writeFileSync(abs, ROUTER_SAME_FILE_GROUPS);
        await orch.rebuildFile(abs, undefined);
        expect(routes(store)).toEqual(initial);
    }, 60_000);

    it('keeps a handler registered at "/" and again inside a group', async () => {
        const { store } = await init({
            'main.go': MAIN_ROUTER,
            'router/router.go': `package router

import (
	"github.com/gofiber/fiber/v2"

	"example.com/app/handlers"
)

func SetupRoutes(app *fiber.App) {
	app.Get("/", handlers.Hello)
	api := app.Group("/api")
	api.Get("/status", handlers.Hello)
}
`,
            'handlers/product.go': HANDLERS_PRODUCT,
        });
        expect(keys(routes(store)).sort()).toEqual(['GET /', 'GET /api/status']);
    }, 60_000);
});
