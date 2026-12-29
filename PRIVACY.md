# Privacy

What CodeAtlas sends, when, and how to stop it.

The short version: **your source code is never sent anywhere by CodeAtlas
itself.** All parsing, graph building, and diagram rendering happen on your
machine. CodeAtlas has no accounts and no sign-in, and official 9.4.0 builds send
no usage analytics or crash reports at all. The only ways data can leave are
(1) AI features you configure with your own LLM provider and (2) the PR watcher,
which talks to GitHub with your token. Both are off until you set them up.

Last updated: 2026-12-29. **This describes 9.4.0 and @codeatlas/mcp 5.4.0, which are
not released yet.** In the currently published 9.3.0 / 5.3.0, telemetry is on by
default (turn it off with `CODEATLAS_TELEMETRY=0`, `DO_NOT_TRACK=1`, or VS Code's
`"telemetry.telemetryLevel": "off"`), the browser view asks you to sign in, and once
you are signed in its analytics events also carry your CodeAtlas user ID, email and
name.
From 9.4.0, sign-in, accounts and every account identifier are gone, and the
official builds contain no telemetry keys, so they send nothing. The VS Code
Marketplace still offers 9.3.0; install from Open VSX or npm for 9.4.0.

## Verify this yourself

This is why the project is open source. Telemetry lives in
`src/analytics/mixpanelService.ts`, `src/mcp/analytics/mcpAnalytics.ts`, and
`src/errors/sentryNode.ts`. Network calls to LLM providers are in
`src/core/llm/`. Nothing described here is hidden in a build step you cannot
read.

## No build has telemetry keys

The Mixpanel token and Sentry DSN are **not in this repository**. A bundle gets
them only when `CODEATLAS_MIXPANEL_TOKEN` and `CODEATLAS_SENTRY_DSN` are set at
build time (`esbuild.js`). Without them the telemetry code returns before any
network call: not a disabled request, no request at all.

The official 9.4.0 extension (Open VSX) and `@codeatlas/mcp` 5.4.0 (npm) are built
without them, so they send no usage analytics and no crash reports, even if you
turn telemetry on. If a later release ships keys, this file will say so first, and
the opt-in below will apply.

The next two sections describe what the telemetry code would send in a build
that has keys, after you opt in.

## Usage analytics (only in a build with keys, after you opt in)

Sent to Mixpanel (US region). Events carry an anonymous per-machine id, never a
name, email or account id.

**On every event:**

| Field | Value |
|---|---|
| `distinct_id` | The device ID (there are no accounts) |
| `$device_id` | `vscode.env.machineId` — the anonymous ID VS Code assigns |
| `$insert_id`, `time` | Deduplication and timestamp |
| `vscode_version`, `platform`, `arch` | e.g. `1.95.0`, `darwin`, `arm64` |
| `extension_version` | e.g. `9.3.0` |
| editor context | Which editor variant is running (VS Code, Cursor, Windsurf) |

**Per-event properties** are feature-usage facts: which diagram layer was
opened, whether a command succeeded, counts, durations, and flags such as
`has_profile: true` or `source: 'deep_link'`.

### What is not sent

No source code. No file contents. No file or directory paths as deliberate
fields. No repository names, remote URLs, or branch names. No API keys. No
diagram contents.

### One honest caveat

Some failure events include an error message truncated to 200 characters —
for example `cascade_error` and `ws_bridge_start_failed` carry
`String(err.message).slice(0, 200)`. Operating-system errors sometimes embed a
path (`ENOENT: no such file or directory, open '/Users/you/project/src/x.ts'`).
So a path fragment can reach telemetry **incidentally, inside an error string**,
even though no code path sends paths on purpose.

This is a real exception to "no paths are sent" and it is written down rather
than glossed over. If that matters in your environment, disable telemetry.

## Crash reporting (only in a build with keys, after you opt in)

Sent to Sentry: exception type, message, stack trace, and the same platform and
version fields. Stack traces reference CodeAtlas's own files, not yours. Events
are tagged by context (extension host / MCP standalone / webview) and carry an
anonymous machine-derived ID so repeated crashes from one install can be
grouped.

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

## Accounts

None. CodeAtlas 9.4.0 has no sign-in and stores no account. Versions up to
9.3.0 asked you to sign in to the browser view through a page on codeatlas.live;
that page stays up only so those versions keep working.

## Local storage

Graph state lives in `.codeatlas/` inside your workspace and never leaves your
machine. Secret-shaped tokens in file content are redacted before being written
to that store. Add `.codeatlas/` to `.gitignore` so it is not committed.

## Turning it on (and off)

Telemetry is **off by default**, and official 9.4.0 builds have no keys, so
turning it on there sends nothing. In a build with keys, opt in with either:

- VS Code setting `"codeatlas.telemetry.enabled": true` (extension), or
- `export CODEATLAS_TELEMETRY=1` (the MCP server and standalone browser view).

These always keep it off, even after you opt in:

```bash
export DO_NOT_TRACK=1            # honoured as the industry-standard signal
export CODEATLAS_TELEMETRY=0     # or: off, false, no
```

Also in VS Code: `"telemetry.telemetryLevel": "off"` keeps the extension's
analytics and crash reporting off.

Building from source produces a bundle with no telemetry keys at all.

All surfaces (extension usage analytics, MCP server analytics, and crash
reporting in the extension, the MCP server and the browser view) answer to the
same predicate, `isTelemetryOff` in `src/lib/telemetryOptOut.ts`. The browser
view starts crash reporting only after its host says you opted in. Tests:
`src/lib/__tests__/telemetryOptOut.test.ts`,
`src/analytics/__tests__/mixpanelService.test.ts`,
`webview-ui/src/errors/__tests__/sentryBrowser.test.ts`.

## Questions

Open an issue at https://github.com/vamsikk7/codeatlas/issues, or email
`vamsi.kanneganti@mysunday.live` or `sandeep@mysunday.live` for anything you would
rather not raise publicly.
