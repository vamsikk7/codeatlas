# verify:real baseline notes

`expectations.json` holds strict floors: each count must stay at or above its recorded value. A floor is lowered
only when a per-item diff shows that every change is intended (one entry point, cluster or graph at a time). This
file is that evidence, newest first.

## 2026-12-29: 22 repos refreshed (D-4)

**Why the suite was red.** 38 floors were recorded on 2026-06-11 (`b83f93a`). The precision fixes made since then
removed entries that were never entry points: test files, vendored code, class-level prefixes, UI components.
They lowered counts below the June floors. 20 of 43 repos failed, and the failures were read as a regression for
months.

**Method.**
1. Index each repo at `b83f93a` and at HEAD, from a `git archive` of the commit, with no checkout. The June tree
   reproduces the June floors exactly.
2. Diff every entry point by file, method, route and handler.
3. Put every lost entry in exactly one class:
   - test path;
   - vendored;
   - class-level marker;
   - rerouted (same handler, new route);
   - renamed (same route, new handler id);
   - moved (same route and handler, new file);
   - other.
4. Every "other" needs a rule. Clusters and graphs were diffed the same way.

The two real losses the diff found were fixed before this refresh:
- JAX-RS methods with no block body (`1e62d35`);
- Django `as_view(arguments)` (`ad794fa`).

**apiCount is now the stored index size (F36, `bec5d50`).**
- Before, initialize() kept a hand tally that later passes did not always decrement.
- kotlin-android reported 302 for an index of 98.
- js-serverless-examples and swift-ios had 209 and 255 entries at both commits, but floors of 222 and 271. Their
  only change is that floor.

### Rules that removed entries, and their guard tests

| Rule | Guard test |
|---|---|
| Test-path routes are not entry points (BUG-EXP-12) | `src/core/parser/__tests__/testPathFilter.test.ts` |
| JAX-RS class `@Path` is a prefix, not an endpoint; method `@Path` merges into its verb (BUG-EXP-16) | `jaxrsPathInflation.test.ts`, `jaxrsBodylessMethods.test.ts` |
| One Rocket MOUNT row per `mount()` call, not per handler | `rocketMountInflation.test.ts` |
| Django regex routes keep their backslashes | `djangoRouteBackslash.test.ts` |
| Spring/Room `@Query("SELECT …")` is not a GraphQL query | `springQueryNotGraphql.test.ts` |
| A composable is a screen only as a NavHost destination or `*Screen`; `@Preview`s skipped (TICKET-MOBILE-1) | `mobileScreenReclassifier.test.ts` |
| A Flutter widget is a screen only when it is named like one (BUG-EXPLORE-10) | `mobile/__tests__/flutterScreenName.test.ts` |
| Next.js / Expo special files (`_app`, `_document`, `layout`, `loading`, `error`, `_layout`, `+not-found`) are not screens | `mobile/__tests__/react.test.ts` |
| FastAPI `Depends` providers are not entry points | `fastapiIntegration.test.ts` |
| An Alembic migration is one entry (`upgrade`), not two (BUG-EXP-1) | `tier1EntryPoints.test.ts` |
| Root tooling scripts do not create a phantom `main` service (BUG-EXP-3) | `serviceDetector.test.ts` |

### Per repo (entry points at `b83f93a` → HEAD)

| Repo | Entries | Every lost entry, by class |
|---|---|---|
| java-jaxrs | 534 → 284 | 239 class `@Path` markers (a brace in the route or in `@Produces({…})` also made 6 class prefixes look like endpoints), 121 rerouted to the composed method route, 18 test, 1 renamed. Gained 7 that used to collapse into `GET /` |
| java-micronaut | 989 → 981 | 4 markers, 2 rerouted, 4 test, 2 renamed |
| rust-rocket | 191 → 131 | 102 per-handler MOUNT rows (`//events`) became 46 per-mount rows; 4 test (`examples/testing/`) |
| ts-nextjs-pages | 2335 → 1039 | 698 test, 364 vendored, 238 special-file screens (all 238 checked), 100 rerouted to `/api/…` (D-8), 12 renamed; 4 server actions gained |
| kotlin-android | 470 → 98 | 363 composable components, 2 `@Preview`s, 7 Room `@Query` SQL rows. All 17 NavHost destinations (balanced-brace parse) are kept |
| dart-flutter | 367 → 190 | 177 widgets; every one fails the current screen-name rule; all 5 compass_app GoRoute targets kept |
| py-drf | 128 → 10 | 117 test; `logout/` re-anchored; 2 rows with the bogus handler `views` replaced by `LoginView`/`LogoutView` |
| py-fastapi | 57 → 43 | 9 `Depends` providers, 5 duplicate Alembic `downgrade` rows. Microservices 3 → 2: the empty root `main` service (BUG-EXP-3) |
| ts-react-native | 150 → 114 | 33 Expo special files (including `_layout.web.tsx`), 1 script (`reset-project.js`), 8 rerouted, 1 renamed |
| py-django-celery | 146 → 131 | 15 test, 2 Django regex routes corrected |
| ruby-rails-sidekiq | 54 → 47 | 7 test; 36 anonymous ids lost their `@offset`; 6 `routes.rb` rows re-anchored to their controller actions |
| py-starlette | 16 → 5 | 11 test |
| js-nextjs | 10 → 4 | 5 special-file screens, 1 component (`children-wrapper.tsx`), 1 rerouted to `/api/revalidate` |
| ts-hono | 49 → 47 | `_app`, `_document` |
| ts-trpc | 12 → 11 | `404` |
| java-spring | 17 → 16 | 1 `@Query("SELECT …")` row |
| js-fastify | 15 → 14 | 1 test |
| kotlin-ktor | clusters 66 → 65 | `routing` merged into `example`; its file and 3 APIs kept |
| rust-actix | clusters 77 → 75 | `star_wars`, `static` merged into neighbours; no file or API lost |
| rust-axum | flow 774 → 771 | 3 flows of `examples/testing/src/main.rs` (test path); cluster `serve` merged |

**Derived metrics.**
- **Sequence, flow and graph counts** follow the entry points: each route entry has one sequence graph and its
  flows.
- **Lost clusters.** java-jaxrs (17), py-django-celery (8), kotlin-android (6), java-micronaut (3) and the three
  above: every file of every lost cluster is still in a cluster at HEAD. These are partition merges, not losses.
- **Microservices.** java-jaxrs 18 → 17 is the same empty root `main` as py-fastapi.
- **Mobile item counts** follow the screen rules above.
- **ts-nextjs-pages anonymous-handler resolution, 0.29 → 0.07.** The 4 resolved handlers lived in test files and
  were removed. The other 13 are unchanged: 12 GraphQL schema fields whose resolvers live elsewhere, and an MSW
  mock.

### Gaps found on the way (not losses since June)

These were found during the refresh and fixed the same day. All of them only raise counts or change route text, so
the floors above still hold.
- Next.js App Router pages, routed `/page`: e085864 and 1d5b991. js-nextjs now finds all 5 `page.tsx`.
- JAX-RS class `@Path` prefix: 7b866a3.
- Expo `+api` suffix: 19a44f3.
- Next.js API routes in arrow, wrapped and re-exported forms: 9faf40e.

Still open: Django routes whose view comes from another package are anchored to the sibling `views.py`.

## 2026-12-29 (evening): floors raised for five repos, and F37b

The fixes above raised the entry-point counts of five repos, so their `minApiCount`, `minRouteApiCount` and
`minMobileItemCount` floors move up to the observed values. Graph and cluster floors are unchanged. Every entry
was classified from `d8823d7` (the refresh above) to the F37b tree with `ops/tools/api-diff/classify2.py`.

| Repo | Entry points | Lost | Gained | What changed |
|---|---|---|---|---|
| js-nextjs | 4 → 8 | 1 rerouted | 5 | `app/page.tsx` routed `/`; 4 async `page.tsx` screens (F37) |
| ts-trpc | 11 → 14 | 0 | 3 | `pages/api/trpc/[trpc].ts` (F29); 2 Pages Router screens |
| ts-hono | 47 → 48 | 0 | 1 | `pages/api/[...route].ts` (F29) |
| ts-react-native | 114 → 117 | 8 rerouted | 11 | Expo `+api` URLs without the suffix (F35); 3 new routes |
| ts-nextjs-pages | 1039 → 1190 | 81 rerouted, 49 removed | 281 | see below |

ts-nextjs-pages, checked entry by entry:
- All 200 new entries are `page.*` screens under `app/` or Pages Router files (149), or API routes under
  `pages/api/` and `route.*` files (51).
- All 81 reroutes are `app/**/page.*` screens moving from `/page` to the folder's URL.
- All 49 removed entries are components under an App Router `app/` directory, such as `Header.tsx`, `avatar.tsx` or
  `components/CheckoutForm.tsx`. None is a `page.*` file. 28 went with 1d5b991 (files with a Next.js marker).
  The other 21 went with **F37b**: an `app/` directory that holds any `page.*` file is a Next.js root, and its other
  files are not screens. F37b removed 22 in all; the 22nd, `app/Dashboard.tsx`, had been added by F37 the same day. Expo Router `app/` directories have no `page.*`, so they keep every file as a route;
  ts-react-native is unchanged by F37b. Guard: `src/core/sync/__tests__/nextAppRouterComponents.test.ts`.

The full run that produced these values (all 43 repos, `UPDATE_EXPECTATIONS=1` into a scratch copy) put no repo
below its floor. Other repos also sit above their floors (java-spring-kafka, go-fiber, js-serverless-examples,
ruby-rails and others), but their floors stay where they are until each gain is explained per entry.

## 2026-12-30: go-fiber floors lowered for F49/F50 (duplicates and phantoms removed)

F49: a Go route's handler is the call's last argument (the first for Echo), so middleware before the handler
(`auth.Post("/logout", middleware.Protected(), authHandler.Logout)`) no longer makes the route anonymous or names it
after the middleware or the enclosing function. F50: when a route had been re-anchored onto its handler's file, the
cross-file router tracker kept its own router-file copy of the same route as well; the twin check now keys by the
registration file (`meta.routeDeclFile`), keeps the anchored record, and anchors the tracker's new records too.

go-gin, go-echo and go-chi are identical entry for entry. go-fiber, classified entry by entry against `3ef4ed9`
(full id lists in the maintainers' evidence file `go-fiber-f49-f50-2026-12-30.txt`):

| Metric | Before | After | Why |
|---|---|---|---|
| Entry points | 405 | 328 | 104 ids removed, 27 added: 99 removed ids were duplicates whose route is still present (router-file copies of re-anchored routes); 27 added ids are the same routes with the right handler or anchor |
| Route APIs | 395 | 318 | the same duplicates |
| Feature clusters | 138 | 137 | `gorm` held only `gorm/main.go`, whose 4 routes were router-file copies of `gorm/book/book.go`'s |

The 5 routes that are gone were wrong: `PUT`/`DELETE /:cityID` and `/:userID` in docker-mariadb-clean-arch are
unprefixed copies of `/api/v1/cities/:cityID` and `/api/v1/users/:userID`, which remain; `GET /private` in auth-jwt
was a phantom (no such route exists there; the real one is `/api/v1/auth/private` in docker-mariadb-clean-arch,
unchanged). Duplicate entries across go-fiber fall from 94 to 22. Handlers now named correctly include
`Logout`, `GetUser`, `UpdateUser`, `DeleteUser`, `CreateProduct`, `DeleteProduct`, `SendVerification`, `GeoLocation`.

## 2026-12-31: go-fiber floors lowered for F52 (group-root routes listed twice)

F52: a Go route on a router group's own path was listed twice. With the group passed into the handler file and
`cityRoute.Get("", h)`, the per-file record was the bare `/` next to the tracker's `/api/v1/cities`; with the group
defined in the router file and `product.Get("/", h)`, the two records were `/api/products/` and `/api/products`. The
twin check now ignores a trailing slash and treats a bare `/` as a twin only when the tracker route was itself
registered on the group's own path (a handler really registered at `/` and again under a group keeps both).
`ANALYZER_VERSION` 4.

go-gin, go-echo, go-chi, kotlin-ktor and kotlin-android are identical entry for entry. go-fiber against `ce3b07a`
(16 removed, 0 added; each removed entry with its surviving twin in the maintainers' evidence file
`go-fiber-f52-2026-12-31.txt`):

| Metric | Before | After | Why |
|---|---|---|---|
| Entry points | 328 | 312 | 11 trailing-slash spellings (`/api/`, `/api/products/`, … in auth-jwt, auth-docker-postgres-jwt, jwt, oauth2-google) whose slash-less route remains; 5 bare `/` records in docker-mariadb-clean-arch whose prefixed route remains (`/api/v1`, `/api/v1/cities` ×2, `/api/v1/users` ×2; one `Get("")`/`Post("")` each in the source) |
| Route APIs | 318 | 302 | the same 16 |

Every other go-fiber metric is unchanged or higher (graphs 2553, sequence graphs 386).

## 2026-12-31: go-fiber F53 (handler anchors), no floor changes

F53: a Go route stayed anchored on its router file when the handler's name tied with a same-named method in an
equally near file (`UserHandler.UpdateUser(c fiber.Ctx)` and `UserRepository.UpdateUser(id uint, …)`). The one
candidate that takes a request context is now chosen. go-gin, go-echo and go-chi are identical entry for entry;
go-fiber keeps its 312 entries, 11 of them re-anchored from the router file to the handler (each checked against
the source in the maintainers' evidence file `go-fiber-f53-2026-12-31.txt`). Graphs 2553 → 2569 and sequence graphs
386 → 402: the re-anchored handlers get their sequence graph under the handler file, and the router-file copy stays
(F48b, as for the 103 routes re-anchored before). Floors only rise, so none change.

## 2026-12-31 (later): go-gin and go-fiber floors lowered for F52's second half (trailing-slash spelling)

A rebuild check found F52's first fix incomplete: rebuilding a router file brought back `/api/products/` next to
`/api/products`, because the cross-file tracker joined a group path and `/` into `/api/products/` while the per-file
extractor writes `/api/products`. The tracker now spells a route on the group's own path like the per-file
extractor, so the two never differ (a new rebuild test covers edit, delete and revert of the router file). Against
`5ddef5a` (maintainers' evidence file `go-f52b-trailing-slash-2026-12-31.txt`; go-echo, go-chi, kotlin-ktor and
kotlin-android identical):

| Repo | Metric | Before | After | Why |
|---|---|---|---|---|
| go-gin | Entry points, route APIs | 28 | 22 | `users/routers.go` and `articles/routers.go` register each group-root route twice, `router.POST("", h)` and `router.POST("/", h)`, so both spellings work under Gin; the 6 `…/` copies are gone and the slash-less entry with the same handler remains |
| go-fiber | Entry points, route APIs | 312, 302 | 311, 301 | `bootstrap/pkg/router/api_router.go` `api.Get("/", func…)` was an anonymous `GET /api` plus the tracker's `GET /api/`; now one `GET /api` |

Note: the listed spelling is slash-less for every Go framework; Gin redirects to the spelling it registered and Echo
treats the two as different paths, so for a route registered only as `"/"` the listed path can differ from Echo's.

## 2027-01-01: js-express graph floor lowered for F60 (call graph through module objects and barrels)

F60: the JS/TS call graph linked a call on an imported module object (`tokenService.verifyToken()`) to the module's
first function, and a barrel import (`const { tokenService } = require('../services')`) to nothing. Calls now reach
the named function, through barrels (ANALYZER_VERSION 5). Against `7f949d6`, the 15 JS/TS repos were dumped
(call edges, feature clusters, route → feature, dead functions, graph ids; maintainers' evidence in
`ops/days/d5-evidence/f60/`). Ten are identical. Every route keeps its feature in all 15.

| Repo | Change | Why |
|---|---|---|
| js-express | call edges 64 → 84 (+28, −8); dead functions 18 → 3; feature "misc" dissolved; graphs −2 | The 8 removed edges were first-function guesses (`refreshAuth → generateToken`, `→ createUser`); the 28 added are the real calls (`login → generateAuthTokens`, `refreshAuth → verifyToken`, the controllers' service calls). "misc" held only config files and `models/index.js` (no routes); they join "middlewares" and "plugins". Its two route-list diagrams (`api-list:cluster:misc/misc`, `…/src`) go with it |
| ts-hono | edges +7, −5; dead functions 9 → 5 | `import * as model` calls (`model.getPost`) pointed at `generateID`, the file's first function |
| js-serverless-examples | edges +6; dead 333 → 330 | resolver calls through `require('../Common/mysql')`-style modules; three Python files move between two already mixed example-project clusters (tie-break) |
| ts-apollo | edges +3 | calls through the `validationRules` barrel |
| ts-nextjs-pages | edges +100, −47; dead 8826 → 8815; features 819 → 817 (11 regrouped) | namespace and default-instance imports (`querystring.urlQueryToSearchParams`, `tracer.onSpanEnd`) |

Only one floor breaks: js-express `minGraphCount` 133 → 131 (the two diagrams of the dissolved feature). The other
floors hold (verify:real passes for js-serverless-examples, ts-hono, ts-apollo and ts-nextjs-pages).
