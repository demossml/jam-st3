#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/common.sh"
for port in "$BRIDGE_PORT" "$UI_PORT" "$API_PORT"; do
  pid="$(port_pid "$port")"
  [ -n "$pid" ] && kill "$pid" 2>/dev/null || true
done
sleep 2
for name in bridge ui api; do rm -f "$PIDS/$name.pid"; done
echo "pilot stopped"
