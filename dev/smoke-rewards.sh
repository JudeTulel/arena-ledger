#!/usr/bin/env bash
# Exercise the arena_rewards realm's private-room path on the local chain.
#
# Since "Add automatic Quick Play boosted matches and private room fees"
# (bd6df6c) private rooms pay a 3% deployer fee, take no community share, and
# the old commit/reveal boost functions are gone. This suite pins that:
# exact entry amounts, the fee actually leaving the realm for the deployer,
# 60/30/10 prizes over the post-fee pool, claims, and every guard.
#
#   dev/smoke-rewards.sh          (dev/smoke-public.sh covers Quick Play)
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

node_up || die "node is not running; start it with dev/up.sh"
wait_realm "$REWARDS_PKG" 'CommunityPool()' || die "rewards realm is not answering queries yet"

P1=$(addr p1); P2=$(addr p2); P3=$(addr p3); P4=$(addr p4)
[ -n "$P4" ] || die "dev keys missing; run dev/keys.sh"
REALM=$(realm_addr "$REWARDS_PKG")

ID="devmatch$(printf '%04d' $((RANDOM % 10000)))"
ENTRY=2501
MIN=3
TABLE="5:0,2:0,3:0"                 # kills:deaths in roster order: p1 > p3 > p2

# Private rooms: no community share, 3% of all entries leaves for the deployer.
FEE=$((MIN * ENTRY * 3 / 100))
POOL=$((MIN * ENTRY - FEE))
SECOND=$((POOL * 30 / 100))
THIRD=$((POOL * 10 / 100))
FIRST=$((POOL - SECOND - THIRD))

echo "realm     $REWARDS_PKG"
echo "match     $ID private, min $MIN, entry ${ENTRY}ugnot"
echo "money     entries $((MIN * ENTRY))  fee $FEE (deployer)  pool $POOL"
echo "prizes    first $FIRST  second $SECOND  third $THIRD"
echo

held() { bank_ugnot "$REALM"; }
claimable() { qint "$REWARDS_PKG" "Claimable(\"$1\")"; }
status_field() {
  qeval "$REWARDS_PKG" "MatchStatus(\"$1\")" | sed -n 's/^("//p' | sed -n 's/".*//p' | cut -d'|' -f"$2"
}
render_str() {
  qeval "$REWARDS_PKG" "$1" | sed -n 's/^("//p' | sed -n 's/".*//p'
}

echo "-- open a custom-priced private room --"
held0=$(held)
SEND=${ENTRY}ugnot tx p1 "$REWARDS_PKG" OpenPaid "$ID" foundry "$MIN" "$ENTRY"
check_eq "host seat is escrowed" "$((held0 + ENTRY))" "$(held)"
check_eq "private room takes no community share" "0" "$(qint "$REWARDS_PKG" 'CommunityPool()')"
check_eq "MatchStatus pool counts seats so far" "$((ENTRY - ENTRY * 3 / 100))" "$(status_field "$ID" 14)"
check_fail "duplicate id reverts" p1 "$REWARDS_PKG" OpenPaid "$ID" foundry "$MIN" "$ENTRY"
check_fail "zero price reverts" p1 "$REWARDS_PKG" OpenPaid "zero$ID" foundry "$MIN" 0
check_fail "unknown map reverts" p1 "$REWARDS_PKG" OpenPaid "badmap$ID" volcano "$MIN" "$ENTRY"

echo
echo "-- exact entry amounts --"
check_fail "wrong amount reverts" p4 "$REWARDS_PKG" JoinMatch "$ID"
SEND=${ENTRY}ugnot tx p2 "$REWARDS_PKG" JoinMatch "$ID"
SEND=${ENTRY}ugnot tx p3 "$REWARDS_PKG" JoinMatch "$ID"
check_eq "three entries escrowed" "$((held0 + 3 * ENTRY))" "$(held)"
check_fail "double join reverts" p2 "$REWARDS_PKG" JoinMatch "$ID"

echo
echo "-- start guards --"
check_fail "non-host cannot start a private room" p2 "$REWARDS_PKG" Start "$ID"
check_fail "unknown match reverts" p1 "$REWARDS_PKG" Start "nosuchmatch"
tx p1 "$REWARDS_PKG" Start "$ID"
check_fail "second start reverts" p1 "$REWARDS_PKG" Start "$ID"
check_fail "join after start reverts" p4 "$REWARDS_PKG" JoinMatch "$ID"
check_fail "vote before the round ends reverts" p1 "$REWARDS_PKG" Vote "$ID" "$TABLE"
check_eq "private room reserves no boost" "0" "$(status_field "$ID" 7)"

echo
echo "-- round window (votes open at starts+60, block time) --"
starts=$(status_field "$ID" 5)
echo "  starts=$starts  chain=$(chain_now)"
wait_chain_time $((starts + 62)) 240 || die "chain time never reached the voting window"
echo "  open at chain=$(chain_now)"

echo
echo "-- majority settlement --"
tx p1 "$REWARDS_PKG" Vote "$ID" "$TABLE"
check_eq "first approval recorded" "1" "$(qint "$REWARDS_PKG" "Approvals(\"$ID\", \"$TABLE\")")"
check_eq "one vote credits nothing" "0" "$(claimable "$P1")"

held_before=$(held)
tx p2 "$REWARDS_PKG" Vote "$ID" "$TABLE"
check_eq "majority credits 60%" "$FIRST" "$(claimable "$P1")"
check_eq "majority credits 30%" "$SECOND" "$(claimable "$P3")"
check_eq "majority credits 10%" "$THIRD" "$(claimable "$P2")"
check_eq "prizes sum to the post-fee pool" "$POOL" \
  "$(( $(claimable "$P1") + $(claimable "$P2") + $(claimable "$P3") ))"
check_eq "the 3% fee left the realm for the deployer" "$((held_before - FEE))" "$(held)"
check_eq "private settlement adds nothing to the pool" "0" "$(qint "$REWARDS_PKG" 'CommunityPool()')"
check_fail "re-voting reverts" p3 "$REWARDS_PKG" Vote "$ID" "$TABLE"
check_fail "outsider cannot vote" p4 "$REWARDS_PKG" Vote "$ID" "$TABLE"
check_fail "settled match cannot expire" p3 "$REWARDS_PKG" Expire "$ID"

echo
echo "-- claims drain the realm exactly --"
tx p1 "$REWARDS_PKG" ClaimRewards
check_eq "claim clears the credit" "0" "$(claimable "$P1")"
tx p2 "$REWARDS_PKG" ClaimRewards
tx p3 "$REWARDS_PKG" ClaimRewards
check_eq "all prizes paid, nothing stranded" "0" "$(held)"
check_fail "second claim reverts" p1 "$REWARDS_PKG" ClaimRewards

echo
echo "-- read views --"
check_eq "Render(claim/<addr>) matches Claimable" "0" "$(render_str "Render(\"claim/$P1\")")"
check_eq "Render(votes/<id>/<table>) matches Approvals" "2" "$(render_str "Render(\"votes/$ID/$TABLE\")")"
check_contains "realm renders" "# Arena Rewards" "$(qrender "$REWARDS_PKG")"

echo
summary
