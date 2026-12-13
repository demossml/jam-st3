#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
STATE="${ST3_PILOT_STATE:-$HOME/.local/state/st3}"
LOGS="$STATE/logs"
PIDS="$STATE/pids"
mkdir -p "$LOGS" "$PIDS"
API_DIR="${ST3_API_DIR:-$HOME/Projects/jam/packages/api}"
UI_DIR="$ROOT"
SKILL_DIR="$ROOT/tools/st3-skill"
API_PORT="${ST3_API_PORT:-8787}"
UI_PORT="${ST3_UI_PORT:-5175}"
BRIDGE_PORT="${BRIDGE_PORT:-8790}"
board_url="http://localhost:$UI_PORT/board/${JAM_DOCS%%,*}"
pid_alive() { [ -f "$1" ] && kill -0 "$(cat "$1")" 2>/dev/null; }
port_pid() { lsof -tiTCP:"$1" -sTCP:LISTEN 2>/dev/null | head -1; }
port_open() { [ -n "$(port_pid "$1")" ]; }
wait_http() {
  local url="$1" tries="${2:-60}"
  for _ in $(seq 1 "$tries"); do
    if curl -fsS -o /dev/null "$url" 2>/dev/null; then return 0; fi
    sleep 1
  done
  return 1
}
