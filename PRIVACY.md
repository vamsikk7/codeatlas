# Privacy

What CodeAtlas sends, when, and how to stop it.

The short version: **your source code is never sent anywhere by CodeAtlas
itself.** All parsing, graph building, and diagram rendering happen on your
machine. CodeAtlas has no accounts, no sign-in and no analytics. The only ways
data can leave are services you connect yourself: (1) AI features with your own
LLM provider, (2) the PR watcher, which talks to GitHub with your token, and
(3) the optional overlay that reads your own Sentry project. All are off until
you set them up.

Last updated: 2027-01-01. **This describes extension 9.4.5 (Open VSX) and @codeatlas/mcp
5.4.6 (npm), both released on 2027-01-01.** In the earlier 9.3.0 / 5.3.0, telemetry is on by
default (turn it off with `CODEATLAS_TELEMETRY=0`, `DO_NOT_TRACK=1`, or VS Code's
`"telemetry.telemetryLevel": "off"`), the browser view asks you to sign in, and once
you are signed in its analytics events also carry your CodeAtlas user ID, email and
name.
From 9.4.0, sign-in, accounts, every account identifier and all analytics code
are gone. The VS Code Marketplace, Open VSX and npm all offer the 9.4 line; if you
still have 9.3.0 or earlier, update.

## Verify this yourself

This is why the project is open source. Network calls to LLM providers are in
`src/core/llm/`, GitHub calls in the PR watcher, and the Sentry overlay in
`src/core/overlays/sentryAdapter.ts`. Nothing described here is hidden in a
build step you cannot read.

## No analytics

CodeAtlas has no usage analytics and no crash reporting: no Mixpanel, no
Sentry reporting, no opt-in, no keys, no code that could send either. It is
open source, so you can check: the guard test
`src/lib/__tests__/noAnalytics.test.ts` fails the build if any of it comes back.

## AI features — your provider, your data

When you use AI Review, code **is** sent — to the endpoint *you* configured,
using *your* API key. CodeAtlas is not an intermediary: it does not proxy,
log, or retain these requests, and the project operates no inference service.

What is sent is bounded by the review scope you choose: the changed functions,
their immediate structural context, and relevant blast-radius metadata. Not
your whole repository.

Your data is then governed by your provider's policy — OpenRouter, OpenAI,
Anthropic, or your own server. For zero egress, point CodeAtlas at a local
model (Ollama, or any OpenAI-compatible endpoint); the request then never
leaves your machine.

Your API key is stored in the OS keychain through VS Code's `SecretStorage`, or
in `~/.codeatlas/secrets.json` with `0600` permissions when running standalone.
It is attached only to allowlisted provider hosts unless you explicitly opt in
for a custom endpoint — a deliberate guard against a hostile endpoint
harvesting it.

## GitHub access (PR watcher)

Reads pull request metadata and clones PR branches through the GitHub API,
using `GITHUB_TOKEN`/`GH_TOKEN` from the environment or your VS Code GitHub
session. Scoped to repositories your token already reaches. No data is sent to
CodeAtlas servers.

## Your own Sentry project (optional overlay)

If you create `.codeatlas/sentry.json` with your Sentry organisation, project
and token, CodeAtlas reads that project's error counts from Sentry and paints
them on your diagrams. The request goes from your machine to your Sentry
account with your token. Without that file nothing is fetched.

## Accounts

None. CodeAtlas 9.4.0 has no sign-in and stores no account. Versions up to
9.3.0 asked you to sign in to the browser view through a page on codeatlas.live;
that page stays up only so those versions keep working.

## Local storage

Graph state lives in `.codeatlas/` inside your workspace and never leaves your
machine. Secret-shaped tokens in file content are redacted before being written
to that store. Add `.codeatlas/` to `.gitignore` so it is not committed.

## Questions

Open an issue at https://github.com/vamsikk7/codeatlas/issues, or email
`vamsi.kanneganti@mysunday.live` or `sandeep@mysunday.live` for anything you would
rather not raise publicly.
