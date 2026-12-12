#!/usr/bin/env bash
# Stop the local dev chain. The node keeps its state in memory, so a restart
# wipes every match, balance and faucet timestamp.
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

stopped=no
if [ -f "$PID_FILE" ]; then
  pid=$(cat "$PID_FILE")
  if kill -0 "$pid" 2>/dev/null; then
    kill "$pid" 2>/dev/null || true
    for _ in $(seq 1 24); do
      kill -0 "$pid" 2>/dev/null || break
      sleep 0.25
    done
    stopped=yes
  fi
  rm -f "$PID_FILE"
fi

if node_up; then
  echo "a node is still answering on $RPC (started outside dev/up.sh?)" >&2
  echo "stop it with: pkill -f gnodev" >&2
  exit 1
fi
[ "$stopped" = yes ] && echo "node stopped" || echo "node was not running"
