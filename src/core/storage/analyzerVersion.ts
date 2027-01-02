/**
 * The generation of the analyzer that produced a stored index (`state.db`).
 *
 * Bump `ANALYZER_VERSION` when the same source code would now produce a
 * different index: other routes, apiIds, nodes or edges. A process that opens
 * an index stamped with a lower version rebuilds it instead of serving it.
 * Indexes written by 9.3.0 / mcp 5.3.0 and earlier carry no stamp and count as
 * version 1.
 *
 * The VS Code extension rebuilds on every activation, so this matters for the
 * MCP daemon (`@codeatlas/mcp`), which reuses an existing `state.db` and only
 * re-parses files whose content changed.
 *
 * History:
 *   1  implicit: unstamped indexes (9.3.0 / mcp 5.3.0 and earlier).
 *   2  routes are the URLs the framework serves (D-8): Express nested mounts,
 *      Fastify `register` prefixes, NestJS `@Controller` prefixes, Next.js
 *      `/api` (route files and `defaultHandler` under pages/api); Nest class
 *      prefixes are no longer endpoints. The stored Knowledge Map no longer
 *      marks every node of a fresh index as added (F30). JAX-RS methods with
 *      no block body are detected, and a `@Path` with braces in it is read as
 *      class or method correctly (F34). Django CBVs whose `as_view()` takes
 *      arguments are detected (F12). Expo `+api` routes drop the suffix and
 *      route groups (F35). JAX-RS routes include the resource class `@Path`
 *      (F39). Next.js API routes in arrow, anonymous, identifier, wrapped,
 *      `export const GET`, destructured and re-exported forms (F29). Next.js
 *      async pages are screens and `app/page.tsx` is `/` (F37); under an app/
 *      directory that holds a page.* file, other files are not screens (F37b).
 *      Released in 9.4.0.
 *   3  Go route handlers are the call's last argument (the first for Echo), so
 *      middleware no longer names or hides the handler (F49); the cross-file
 *      router tracker no longer keeps a router-file copy of a route already
 *      anchored on its handler's file (F50). Released in 9.4.1.
 *   4  A Go or Kotlin route on a router group's own path (`g.Get("", h)`,
 *      `g.Get("/", h)`) is listed once: the per-file bare `/` and the
 *      trailing-slash spelling are recognised as the tracker route's twins
 *      (F52). A Go handler whose name ties with a same-named method in an
 *      equally near file is anchored to the one that takes a request context
 *      (`fiber.Ctx`, `*gin.Context`, `echo.Context`, `http.ResponseWriter`)
 *      (F53). Released in 9.4.2.
 *   5  JS/TS call graph: a call on an imported module object
 *      (`tokenService.verifyToken()`) links to that function, not the module's
 *      first function, and imports through barrel files (`require('../services')`,
 *      `export * from`, `export * as ns from`, `module.exports.x = require(...)`)
 *      reach the file that defines the function (F60). Fewer functions are
 *      reported dead, and feature clusters can regroup. Released in 9.4.5.
 *   6  JS/TS sequence diagrams: a call through an imported receiver
 *      (`authService.login()` from a barrel `require('../services')`) goes to
 *      the file that defines the function and continues there, instead of
 *      stopping at a `services` participant; a same-named function in another
 *      file no longer captures it (no more self-calls), and its return message
 *      comes from the same participant; a call into an npm package stays on the
 *      package; an import participant is anchored from the file that imports it
 *      (F63); with a direct import too, the first file to define a name keeps it
 *      (the controller's `createUser`, not the service's). A handler a route
 *      delegator already reaches gets no second arrow
 *      straight from the client (F62).
 *      FastAPI routers mounted in another file get the mount prefix
 *      (`app.include_router(r, prefix=settings.API_V1_STR)` → `/api/v1/...`) (F70).
 *      Spring mappings with a path in braces, `value =` / `path =` or extra
 *      attributes are read (`@GetMapping({ "/vets" })`, `@PostMapping(path = …)`) (F71).
 *
 * One bump per release: while the current number is unreleased, add the new
 * change to its line instead of bumping again.
 */
export const ANALYZER_VERSION = 6;

/** Key of the stamp in the `settings` table. `SqliteStore.clear()` wipes that
 *  table, in old builds too, so a full rebuild by any version drops the stamp. */
export const ANALYZER_VERSION_KEY = 'analyzer_version';
