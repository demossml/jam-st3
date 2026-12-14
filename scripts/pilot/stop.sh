#!/usr/bin/env bash
set -euo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"
source "$DIR/common.sh"
kill_tree() {
  local pid="$1"
  [ -n "$pid" ] || return 0
  for child in $(pgrep -P "$pid" 2>/dev/null || true); do kill_tree "$child"; done
  kill -TERM "$pid" 2>/dev/null || true
}
for port in "$BRIDGE_PORT" "$UI_PORT" "$API_PORT"; do
  pid="$(port_pid "$port")"
  [ -n "$pid" ] && kill_tree "$pid"
done
for port in "$BRIDGE_PORT" "$UI_PORT" "$API_PORT"; do
  for _ in $(seq 1 25); do port_open "$port" || break; sleep 0.2; done
  pid="$(port_pid "$port")"; [ -n "$pid" ] && kill -KILL "$pid" 2>/dev/null || true
done
for name in bridge ui api; do rm -f "$PIDS/$name.pid"; done
echo "pilot stopped"
