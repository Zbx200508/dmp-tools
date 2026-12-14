#!/bin/zsh
set -euo pipefail

PROJECT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
PROFILE_DIR="${PROJECT_DIR}/.chrome-profile"
PORT="${DMP_CDP_PORT:-9222}"
CHROME_BIN="${DMP_CHROME_BIN:-/Applications/Google Chrome.app/Contents/MacOS/Google Chrome}"
CHROME_APP_DIR="$(dirname "$(dirname "$(dirname "$CHROME_BIN")")")"

mkdir -p "$PROFILE_DIR"

echo "Project dir: $PROJECT_DIR"
echo "Chrome profile: $PROFILE_DIR"
echo "CDP port: $PORT"
echo "Chrome binary: $CHROME_BIN"
echo "Chrome app dir: $CHROME_APP_DIR"

if [ ! -x "$CHROME_BIN" ]; then
  echo "Chrome binary not found or not executable: $CHROME_BIN" >&2
  exit 1
fi

if [ -d "$CHROME_APP_DIR" ]; then
  exec /usr/bin/open -na "$CHROME_APP_DIR" --args \
    --user-data-dir="$PROFILE_DIR" \
    --remote-debugging-port="$PORT" \
    --no-first-run \
    --no-default-browser-check
fi

exec "$CHROME_BIN" \
  --user-data-dir="$PROFILE_DIR" \
  --remote-debugging-port="$PORT" \
  --no-first-run \
  --no-default-browser-check
