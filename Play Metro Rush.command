#!/usr/bin/env bash
set -euo pipefail

DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$DIR"

PORT=5173

# Detect Mac's local Wi-Fi IP so you can open it on your mobile phone too
LAN_IP="$(ipconfig getifaddr en0 2>/dev/null || ipconfig getifaddr en1 2>/dev/null || true)"

# If a Vite server for this project is already listening on 5173, open it right away.
if lsof -iTCP:"$PORT" -sTCP:LISTEN -t >/dev/null 2>&1; then
  PID="$(lsof -iTCP:"$PORT" -sTCP:LISTEN -t | head -n1)"
  CMD="$(ps -p "$PID" -o args= 2>/dev/null || true)"
  if [[ "$CMD" == *"vite"* ]]; then
    URL="http://localhost:${PORT}/"
    echo "Metro Rush is already running at: $URL"
    if [ -n "$LAN_IP" ]; then
      echo "Mobile phone (same Wi-Fi): http://${LAN_IP}:${PORT}/"
    fi
    open "$URL"
    exit 0
  fi
  while lsof -iTCP:"$PORT" -sTCP:LISTEN -t >/dev/null 2>&1; do
    PORT=$((PORT + 1))
  done
fi

URL="http://localhost:${PORT}/"

if [ ! -d "node_modules" ]; then
  echo "Installing dependencies..."
  npm install
fi

echo "Starting Metro Rush..."
echo "  Mac URL:   $URL"
if [ -n "$LAN_IP" ]; then
  echo "  Phone URL: http://${LAN_IP}:${PORT}/  (same Wi-Fi)"
fi
echo "(Keep this terminal window open while playing)"

(sleep 1.5 && open "$URL") &
exec npm run dev -- --host --port "$PORT" --strictPort
