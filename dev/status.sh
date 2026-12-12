#!/usr/bin/env bash
# Snapshot of the local chain: node, realms, arena ledger and rewards pool.
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

if ! node_up; then
  echo "node is down; start it with dev/up.sh"
  exit 1
fi

height=$(curl -s --max-time 3 "$RPC/status" |
  python3 -c 'import sys, json; d = json.load(sys.stdin)["result"]["sync_info"]; print(d["latest_block_height"], d["latest_block_time"][:19])')

echo "node      $RPC   web $WEB"
echo "chain     $CHAIN_ID   head $height   chain-time $(chain_now)"
echo
echo "arena     $ARENA_PKG"
printf '  players %s   entries %s   kills %s   boosted %s\n' \
  "$(qint "$ARENA_PKG" 'Players()')" "$(qint "$ARENA_PKG" 'TotalEntries()')" \
  "$(qint "$ARENA_PKG" 'TotalKills()')" "$(qint "$ARENA_PKG" 'TotalBoostKills()')"
printf '  pool %s mtok   distributed %s mtok   backing %s ugnot\n' \
  "$(qint "$ARENA_PKG" 'Pool()')" "$(qint "$ARENA_PKG" 'TotalDistributed()')" \
  "$(qint "$ARENA_PKG" 'Backing()')"
echo "  ugnot actually held by the realm: $(bank_ugnot "$(realm_addr "$ARENA_PKG")")"
echo
qrender "$ARENA_PKG" | sed -n '/Leaderboard/,$p' | sed '1,2d'
echo
echo "rewards   $REWARDS_PKG"
echo "  community pool $(qint "$REWARDS_PKG" 'CommunityPool()') ugnot   public lobby [$(qeval "$REWARDS_PKG" 'PublicMatch()')]"
echo "  ugnot held: $(bank_ugnot "$(realm_addr "$REWARDS_PKG")")"
echo
echo "accounts"
for k in p1 p2 p3 p4 p5; do
  printf '  %-3s %s  %s ugnot\n' "$k" "$(addr "$k")" "$(bank_ugnot "$(addr "$k")")"
done
