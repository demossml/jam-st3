#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/common.sh"
for name in bridge ui api; do
  if pid_alive "$PIDS/$name.pid"; then
    kill "$(cat "$PIDS/$name.pid")" 2>/dev/null || true
    for _ in $(seq 1 20); do pid_alive "$PIDS/$name.pid" || break; sleep 1; done
  fi
  rm -f "$PIDS/$name.pid"
done
echo "pilot stopped"
