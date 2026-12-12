#!/usr/bin/env bash
# Start the local Gno chain with both Arena Ledger realms loaded.
#
#   dev/up.sh              start (or report) the node
#   dev/up.sh --restart    restart with a clean state
#
# Endpoints:  RPC http://127.0.0.1:26657   gnoweb http://127.0.0.1:8888
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

need gnodev
need gnokey

"$GNO_DEV_DIR/keys.sh" >/dev/null 2>&1 || bash "$GNO_DEV_DIR/keys.sh" >/dev/null

if node_up; then
  if [ "${1:-}" = "--restart" ]; then
    "$GNO_DEV_DIR/down.sh"
  else
    echo "node already running: rpc $RPC  web $WEB"
    echo "use 'dev/up.sh --restart' for a clean chain"
    exit 0
  fi
fi

# Workspace = dev/workspace (gnowork.toml + the arena realm fetched from
# onyx). contracts/ is an extra root so the rewards realm is loaded straight
# from the repository source, not a copy.
cd "$WORKSPACE"
nohup gnodev \
  -extra-root "$REPO_DIR/contracts" \
  -deploy-key p1 \
  -add-account p1=1000000000ugnot \
  -add-account p2=1000000000ugnot \
  -add-account p3=1000000000ugnot \
  -add-account p4=1000000000ugnot \
  -add-account p5=1000000000ugnot \
  -without-quarantined-examples \
  -empty-blocks \
  -web-with-html=true \
  >"$LOG_FILE" 2>&1 &

echo $! >"$PID_FILE"
if ! wait_node; then
  echo "node failed to start; last log lines:" >&2
  tail -25 "$LOG_FILE" >&2
  exit 1
fi
sleep 1

echo "node up"
echo "  rpc     $RPC"
echo "  gnoweb  $WEB"
for r in "$ARENA_PKG" "$REWARDS_PKG"; do
  echo "  realm   $WEB/r/${r#gno.land/r/}"
done
echo "  log     $LOG_FILE"
echo
printf 'dev accounts (passphrase: %s)\n' "$PASS"
for k in p1 p2 p3 p4 p5; do
  printf '  %-3s %s\n' "$k" "$(addr "$k")"
done
