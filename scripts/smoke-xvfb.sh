#!/bin/sh
# Headless smoke test for the desktop shell (Linux): start EndZone under Xvfb with a throwaway
# config dir, optionally grab a frame, and require a clean exit. Needs webkit2gtk-4.1 runtime
# libs, xvfb-run and (for the screenshot) ffmpeg. Never touches your real settings.
#
#   cargo build -p endzone --features tauri/custom-protocol   # embeds dist/ (run `npm run build` first)
#   scripts/smoke-xvfb.sh [path/to/endzone] [shot.png]
set -eu
BIN=${1:-target/debug/endzone}
SHOT=${2:-}
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
export XDG_CONFIG_HOME="$TMP/config" XDG_DATA_HOME="$TMP/data" XDG_CACHE_HOME="$TMP/cache"
export WEBKIT_DISABLE_COMPOSITING_MODE=1 ENDZONE_SMOKE_EXIT_MS=${ENDZONE_SMOKE_EXIT_MS:-15000}
xvfb-run -a -s "-screen 0 1440x900x24 -nocursor" sh -c '
  "$0" & APP=$!
  if [ -n "$1" ]; then sleep 11; ffmpeg -loglevel error -y -f x11grab -draw_mouse 0 -video_size 1440x900 -i "$DISPLAY" -frames:v 1 "$1"; fi
  wait $APP' "$BIN" "$SHOT"
echo "smoke: clean exit"
