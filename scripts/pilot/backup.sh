#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/common.sh"
STAMP="$(date +%Y-%m-%d-%H%M)"
DEST="${ST3_BACKUP_DIR:-$ROOT/backups}/$STAMP"
mkdir -p "$DEST"
cp -a "$API_DIR/.wrangler" "$DEST/wrangler" 2>/dev/null || true
[ -f "$BRIDGE_DB" ] && cp -a "$BRIDGE_DB" "$DEST/bridge.sqlite"
[ -f "$HOME/.config/st3/config.json" ] && cp -a "$HOME/.config/st3/config.json" "$DEST/config.json" && chmod 600 "$DEST/config.json"
cat >"$DEST/MANIFEST" <<MANIFEST
created=$STAMP
commit=$(git -C "$ROOT" rev-parse HEAD)
board=$JAM_DOCS
MANIFEST
echo "backup: $DEST"
