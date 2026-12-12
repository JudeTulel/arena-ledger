#!/usr/bin/env bash
# Exercise the Quick Play (public) path of arena_rewards, including the
# automatic boost added in bd6df6c.
#
# A public start reserves a bonus equal to the base prize pool when the
# community pool can cover it, and settlement pays prizes + boost while the
# 40% share flows back into the pool. Reaching that state takes three real
# rounds (~80s each of chain time), so this suite is slow by design.
#
#   dev/smoke-public.sh
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

node_up || die "node is not running; start it with dev/up.sh"
wait_realm "$REWARDS_PKG" 'CommunityPool()' || die "rewards realm is not answering queries yet"

P1=$(addr p1); P2=$(addr p2); P3=$(addr p3)
REALM=$(realm_addr "$REWARDS_PKG")
ENTRY=2000000                       # Quick Play price, fixed by the realm
SHARE=$((ENTRY * 40 / 100))         # 800000 per seat to the community pool
POOL=$((3 * (ENTRY - SHARE)))       # 3600000 base prize pool for three seats
SECOND=$((POOL * 30 / 100))
THIRD=$((POOL * 10 / 100))
FIRST=$((POOL - SECOND - THIRD))
TABLE="5:0,2:0,3:0"

held() { bank_ugnot "$REALM"; }
claimable() { qint "$REWARDS_PKG" "Claimable(\"$1\")"; }
community() { qint "$REWARDS_PKG" 'CommunityPool()'; }
status_field() {
  qeval "$REWARDS_PKG" "MatchStatus(\"$1\")" | sed -n 's/^("//p' | sed -n 's/".*//p' | cut -d'|' -f"$2"
}
pub_lobby() {
  qeval "$REWARDS_PKG" 'PublicMatch()' | sed -n 's/^("//p' | sed -n 's/".*//p'
}

echo "realm     $REWARDS_PKG"
echo "quick play entry ${ENTRY}ugnot  community share ${SHARE}  base pool ${POOL}"
echo "prizes    first ${FIRST}  second ${SECOND}  third ${THIRD}"
echo

round() { # round <n> <expected-boost>
  local n="$1" boost_want="$2"
  local id="devpub$(printf '%06d' $(( (RANDOM + n * 1000) % 1000000 )))"
  echo "-- round $n: $id (expect boost $boost_want) --"

  SEND=${ENTRY}ugnot tx p1 "$REWARDS_PKG" Open "$id" foundry 3 true
  check_eq "  lobby advertised" "$id" "$(pub_lobby)"
  SEND=${ENTRY}ugnot tx p2 "$REWARDS_PKG" JoinMatch "$id"
  SEND=${ENTRY}ugnot tx p3 "$REWARDS_PKG" JoinMatch "$id"
  tx p2 "$REWARDS_PKG" Start "$id"
  check_eq "  reserved boost" "$boost_want" "$(status_field "$id" 7)"

  local starts; starts=$(status_field "$id" 5)
  wait_chain_time $((starts + 62)) 240 || die "chain time never reached the voting window"

  local c0 f0 s0 t0
  c0=$(community); f0=$(claimable "$P1"); s0=$(claimable "$P3"); t0=$(claimable "$P2")
  tx p1 "$REWARDS_PKG" Vote "$id" "$TABLE"
  tx p2 "$REWARDS_PKG" Vote "$id" "$TABLE"
  check_eq "  first place" "$((f0 + POOL - SECOND - THIRD + boost_want * 60 / 100))" "$(claimable "$P1")"
  check_eq "  second place" "$((s0 + SECOND + boost_want * 30 / 100))" "$(claimable "$P3")"
  check_eq "  third place" "$((t0 + THIRD + boost_want * 10 / 100))" "$(claimable "$P2")"
  check_eq "  community pool after settlement" "$((c0 + 3 * SHARE))" "$(community)"
  echo
}

# Round 1 and 2: the pool cannot yet cover a full pool-sized boost, so the
# reservation must stay at zero while the 40% shares accumulate.
round 1 0
round 2 0
# Round 3: 4800000 held >= 3600000 pool, so the boost is reserved in full.
round 3 3600000

echo "-- claims --"
tx p1 "$REWARDS_PKG" ClaimRewards
tx p2 "$REWARDS_PKG" ClaimRewards
tx p3 "$REWARDS_PKG" ClaimRewards
check_eq "realm holds exactly the community pool" "3600000" "$(held)"
check_eq "community pool after three rounds" "3600000" "$(community)"

echo
summary
