#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/common.sh"
SRC="${1:?usage: restore.sh <backup-dir> [target-api-dir] [target-db]}"
TARGET_API="${2:-$API_DIR}"
TARGET_DB="${3:-$BRIDGE_DB}"
[ -d "$SRC/wrangler" ] && rm -rf "$TARGET_API/.wrangler" && cp -a "$SRC/wrangler" "$TARGET_API/.wrangler"
[ -f "$SRC/bridge.sqlite" ] && cp -a "$SRC/bridge.sqlite" "$TARGET_DB"
echo "restored: $SRC -> $TARGET_API, $TARGET_DB"
