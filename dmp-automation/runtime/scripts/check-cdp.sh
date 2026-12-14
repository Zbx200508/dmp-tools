#!/bin/zsh
set -euo pipefail

PORT="${DMP_CDP_PORT:-9222}"
URL="http://127.0.0.1:${PORT}/json/version"

echo "Checking CDP endpoint: $URL"
curl --silent --show-error --noproxy '*' "$URL"
echo
