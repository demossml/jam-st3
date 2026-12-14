#!/usr/bin/env bash
set -euo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"
source "$DIR/common.sh"
if [ -f "$HOME/.config/st3/pilot.env" ]; then set -a; source "$HOME/.config/st3/pilot.env"; set +a; fi
: "${JAM_DOCS:?JAM_DOCS required}"
: "${T3_MCP_ENDPOINT:?T3_MCP_ENDPOINT required}"
: "${T3_CREDENTIAL:?T3_CREDENTIAL required}"
: "${BRIDGE_DB:?BRIDGE_DB required}"
: "${ST3_CODE_ROOTS:?ST3_CODE_ROOTS required}"

LOCKDIR="$STATE/pilot.lockdir"
if ! mkdir "$LOCKDIR" 2>/dev/null; then echo "pilot start already running"; exit 1; fi
trap 'rmdir "$LOCKDIR" 2>/dev/null || true' EXIT
kill_tree_port() {
  local port="$1" pid
  pid="$(port_pid "$port")"
  [ -n "$pid" ] || return 0
  for child in $(pgrep -P "$pid" 2>/dev/null || true); do kill -TERM "$child" 2>/dev/null || true; done
  kill -TERM "$pid" 2>/dev/null || true
  for _ in $(seq 1 25); do port_open "$port" || return 0; sleep 0.2; done
  pid="$(port_pid "$port")"; [ -n "$pid" ] && kill -KILL "$pid" 2>/dev/null || true
}

FORCE_BUILD="${ST3_FORCE_BUILD:-0}"
[ "${1:-}" = "--build" ] && FORCE_BUILD=1

build_skill() {
  if [ "$FORCE_BUILD" = "1" ] || [ ! -f "$SKILL_DIR/dist/bridge.js" ] || [ -n "$(find "$SKILL_DIR/src" "$SKILL_DIR/bin" -type f -newer "$SKILL_DIR/dist/bridge.js" -print -quit 2>/dev/null)" ]; then
    echo "building skill"
    (cd "$SKILL_DIR" && pnpm build >/dev/null)
  fi
}
build_ui() {
  if [ "$FORCE_BUILD" = "1" ] || [ ! -f "$UI_DIR/packages/app/dist/index.html" ] || [ -n "$(find "$UI_DIR/packages/board/src" "$UI_DIR/packages/app/src" -type f -newer "$UI_DIR/packages/app/dist/index.html" -print -quit 2>/dev/null)" ]; then
    echo "building ui"
    (cd "$UI_DIR" && pnpm --filter @uikit/app build >/dev/null)
  fi
}

build_skill
if port_open "$BRIDGE_PORT" && [ "$FORCE_BUILD" = "1" ]; then
  "$DIR/stop.sh" >/dev/null 2>&1 || true
fi
build_ui

start_api() {
  if port_open "$API_PORT"; then
    if curl -fsS -m 2 -o /dev/null "http://127.0.0.1:$API_PORT/api/docs" 2>/dev/null; then return 0; fi
    kill_tree_port "$API_PORT"
  fi
  ( cd "$API_DIR" && nohup pnpm exec wrangler dev --ip 127.0.0.1 --local --enable-containers=false >>"$LOGS/api.log" 2>&1 & echo $! >"$PIDS/api.pid" )
}
start_ui() {
  if port_open "$UI_PORT"; then
    if curl -fsS -m 2 -o /dev/null "http://localhost:$UI_PORT/" 2>/dev/null; then return 0; fi
    kill_tree_port "$UI_PORT"
  fi
  ( cd "$UI_DIR" && nohup pnpm --filter @uikit/app exec vite preview --host 127.0.0.1 --port "$UI_PORT" --strictPort >>"$LOGS/ui.log" 2>&1 & echo $! >"$PIDS/ui.pid" )
}
start_bridge() {
  if port_open "$BRIDGE_PORT"; then
    if curl -fsS -m 2 -o /dev/null "http://127.0.0.1:$BRIDGE_PORT/healthz" 2>/dev/null; then return 0; fi
    kill_tree_port "$BRIDGE_PORT"
  fi
  ( cd "$SKILL_DIR" && JAM_API="http://127.0.0.1:$API_PORT" \
    ST3_TENANT_ID="${ST3_TENANT_ID:-pilot-project}" \
    JAM_DOCS="$JAM_DOCS" T3_MCP_ENDPOINT="$T3_MCP_ENDPOINT" T3_CREDENTIAL="$T3_CREDENTIAL" \
    T3_PROJECT_ID="${T3_PROJECT_ID:-}" T3_THREAD_ID="${T3_THREAD_ID:-}" \
    BRIDGE_PORT="$BRIDGE_PORT" BRIDGE_DB="$BRIDGE_DB" BRIDGE_LOCK="${BRIDGE_LOCK:-$BRIDGE_DB.lock}" \
    ST3_CODE_ROOTS="$ST3_CODE_ROOTS" ST3_ANALYSIS_LLM="${ST3_ANALYSIS_LLM:-off}" \
    nohup node dist/bridge.js >>"$LOGS/bridge.log" 2>&1 & echo $! >"$PIDS/bridge.pid" )
}

start_api
wait_http "http://127.0.0.1:$API_PORT/api/docs" 90 || { echo "api did not become healthy"; tail -40 "$LOGS/api.log"; exit 1; }
start_ui
wait_http "http://localhost:$UI_PORT/" 90 || { echo "ui did not become healthy"; tail -40 "$LOGS/ui.log"; exit 1; }
start_bridge
wait_http "http://127.0.0.1:$BRIDGE_PORT/healthz" 90 || { echo "bridge did not become healthy"; tail -40 "$LOGS/bridge.log"; exit 1; }
port_pid "$API_PORT" >"$PIDS/api.pid" || true
port_pid "$UI_PORT" >"$PIDS/ui.pid" || true
port_pid "$BRIDGE_PORT" >"$PIDS/bridge.pid" || true
echo "pilot up: $board_url"
