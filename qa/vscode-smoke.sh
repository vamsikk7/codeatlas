#!/usr/bin/env bash
# qa/vscode-smoke.sh: load THIS checkout's extension into an isolated VS Code and
# check that it activates and serves every screen.
#
# Usage: bash qa/vscode-smoke.sh <workspace> <outDir> [port]
#   env EXTRA_SETTINGS='"codeatlas.x": true, ...': extra settings.json entries.
#   env VSIX=<file.vsix>: install that packaged extension into the isolated profile and
#   test it, instead of loading this checkout with --extensionDevelopmentPath. Use it
#   before a release: it exercises .vscodeignore and the packaged dependencies.
#
# The instance gets its own temporary --user-data-dir and --extensions-dir, so the
# developer's own VS Code, settings, installed extensions and port 7742 are never
# touched. Run `npm run package` first so dist/ holds the code under test.
# The default port is 7795: never 7742 (the owner's VS Code) or 7790 (old tabs).
# Steps: launch, wait for the browser server, screenshot the main routes with
# qa/screens.mjs, scan the extension-host log for CodeAtlas errors, quit.
# Exit code 1 on any failure.
set -uo pipefail

WS="${1:?workspace}"; OUT="${2:?outDir}"; PORT="${3:-7795}"
HERE="$(cd "$(dirname "$0")/.." && pwd)"
# fixture:<name> runs on a fresh copy of qa/fixtures/<name> (see qa/fixtures/materialize.mjs).
case "$WS" in
  fixture:*) WS="$(node "$HERE/qa/fixtures/materialize.mjs" "${WS#fixture:}")" || exit 1;;
  *qa/fixtures/*) echo "FAIL vscode-smoke: $WS is a QA fixture; pass fixture:<name> so its manifests are restored"; exit 1;;
esac
U="$(mktemp -d)"; E="$(mktemp -d)"
mkdir -p "$U/User"
cat > "$U/User/settings.json" <<JSON
{ "codeatlas.browserPort": $PORT, "codeatlas.openBrowserOnFirstRun": false, "telemetry.telemetryLevel": "off", "workbench.startupEditor": "none",
  "security.workspace.trust.enabled": false, "update.mode": "none", "extensions.autoUpdate": false${EXTRA_SETTINGS:+, $EXTRA_SETTINGS} }
JSON

cleanup() {
  # Electron's main process can outlive a single TERM; wait, then force.
  pkill -f "$U" >/dev/null 2>&1 || true
  for _ in $(seq 1 10); do pgrep -f "$U" >/dev/null 2>&1 || return 0; sleep 1; done
  pkill -9 -f "$U" >/dev/null 2>&1 || true
}
trap cleanup EXIT

if [ -n "${VSIX:-}" ]; then
  code --user-data-dir "$U" --extensions-dir "$E" --install-extension "$VSIX" >/dev/null 2>&1 \
    || { echo "FAIL vscode-smoke: could not install $VSIX"; exit 1; }
  installed=$(ls "$E" | grep -c "^codeatlaslive.codeatlas-live-" || true)
  [ "$installed" = 1 ] || { echo "FAIL vscode-smoke: $VSIX not found in the profile's extensions"; exit 1; }
  echo "installed: $(ls "$E" | grep "^codeatlaslive.codeatlas-live-")"
  code -n --user-data-dir "$U" --extensions-dir "$E" "$WS" >/dev/null 2>&1
else
  code -n --user-data-dir "$U" --extensions-dir "$E" --extensionDevelopmentPath="$HERE" "$WS" >/dev/null 2>&1
fi

ready=0
for _ in $(seq 1 120); do
  if curl -s -o /dev/null -w "%{http_code}" "http://127.0.0.1:$PORT/" 2>/dev/null | grep -q 200; then ready=1; break; fi
  sleep 1
done
if [ "$ready" != 1 ]; then echo "FAIL vscode-smoke: extension never served :$PORT"; exit 1; fi
sleep 8

node "$HERE/qa/screens.mjs" "http://localhost:$PORT" "$OUT" home system-design features map health api-testing
screens=$?

LOG="$(find "$U/logs" -name exthost.log 2>/dev/null | head -1)"
activated=$(grep -c "_doActivateExtension codeatlaslive.codeatlas-live" "$LOG" 2>/dev/null || echo 0)
errors=$(grep -i -E "codeatlas" "$LOG" 2>/dev/null | grep -i -c -E "\[error\]|activation failed|exception" || true)
echo "exthost: activated=$activated codeatlas-errors=$errors ($LOG)"

if [ "$screens" != 0 ] || [ "$activated" -lt 1 ] || [ "$errors" != 0 ]; then
  echo "FAIL vscode-smoke"; exit 1
fi
echo "PASS vscode-smoke"
