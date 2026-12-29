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
- Next.js App Router pages, routed `/page`: 1e62d35..e085864 and 1d5b991. js-nextjs now finds all 5 `page.tsx`.
- JAX-RS class `@Path` prefix: 7b866a3.
- Expo `+api` suffix: 19a44f3.
- Next.js API routes in arrow, wrapped and re-exported forms: 9faf40e.

Still open: Django routes whose view comes from another package are anchored to the sibling `views.py`.
