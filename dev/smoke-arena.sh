#!/usr/bin/env bash
# Exercise the arena realm's behaviour on the local chain.
#
# Covers: the 2-token onboarding grant, the 1200/800 entry split, kill
# bounties plus the 6/12/18 UTC boost window, every kill/claim guard, the XP
# level multiplier, the 6-hour faucet cooldown, and Buy/Withdraw against the
# realm's ugnot backing.
#
#   dev/smoke-arena.sh
#   dev/up.sh --restart && dev/smoke-arena.sh    # deterministic numbers
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

node_up || die "node is not running; start it with dev/up.sh"
wait_realm "$ARENA_PKG" 'Players()' || die "arena realm is not answering queries yet"

P1=$(addr p1); P2=$(addr p2); P3=$(addr p3); P4=$(addr p4); P5=$(addr p5)
[ -n "$P1" ] && [ -n "$P5" ] || die "dev keys missing; run dev/keys.sh"

BOOST=no; is_boost_hour && BOOST=yes
KILL=$([ "$BOOST" = yes ] && echo 2400 || echo 1200)
POOL_FROM_KILL=$([ "$BOOST" = yes ] && echo 1200 || echo 0)

# This suite asserts absolute XP/level/kill counters, so it needs a clean chain.
entries_before=$(qint "$ARENA_PKG" "TotalEntries()")
if [ "${entries_before:-0}" != 0 ]; then
  die "arena already has $entries_before entries; restart for a clean run: dev/up.sh --restart"
fi
echo "realm     $ARENA_PKG"
echo "utc       $(date -u +%H:%M) UTC   boost window: $BOOST (kill pays $KILL mtok)"
echo

bal()   { qint "$ARENA_PKG" "Balance(\"$1\")"; }
pend()  { qint "$ARENA_PKG" "Pending(\"$1\")"; }
pool()  { qint "$ARENA_PKG" "Pool()"; }
back()  { qint "$ARENA_PKG" "Backing()"; }
row()   { render_row "$ARENA_PKG" "$1"; }
xp()    { row "$1" | awk '{print $2}'; }
lvl()   { row "$1" | awk '{print $1}'; }

echo "-- faucet and entry split --"
# A brand-new player is created with the 2-token onboarding grant, so the
# first faucet lands on top of it.
b0=$(bal "$P1"); [ "${b0:-0}" = 0 ] && b0=2000
tx p1 "$ARENA_PKG" Faucet
check_eq "faucet grants 10 tokens" "$((b0 + 10000))" "$(bal "$P1")"

b1=$(bal "$P1"); p0=$(pool)
tx p1 "$ARENA_PKG" Enter
check_eq "entry costs 2 tokens" "$((b1 - 2000))" "$(bal "$P1")"
check_eq "entry adds 0.8 tokens to the pool" "$((p0 + 800))" "$(pool)"

p_before=$(pool)

tx p2 "$ARENA_PKG" Faucet
tx p2 "$ARENA_PKG" Enter
tx p3 "$ARENA_PKG" Faucet
tx p3 "$ARENA_PKG" Enter
p1=$(pool)

echo
echo "-- kill bounty --"
pend0=$(pend "$P1")
tx p1 "$ARENA_PKG" ReportKill "$P2"
check_eq "kill pays $KILL mtok to pending" "$((pend0 + KILL))" "$(pend "$P1")"
check_eq "pool pays only the boost part" "$((p1 - POOL_FROM_KILL))" "$(pool)"
check_eq "killer records the kill" "1" "$(qint "$ARENA_PKG" "TotalKills()")"

echo
echo "-- guards --"
check_fail "cannot score a kill on yourself" p1 "$ARENA_PKG" ReportKill "$P1"
check_fail "unknown victim reverts" p1 "$ARENA_PKG" ReportKill "$P5"
check_fail "victim without a bounty reverts" p1 "$ARENA_PKG" ReportKill "$P2"
check_fail "claim with nothing pending reverts" p2 "$ARENA_PKG" Claim

echo
echo "-- claim --"
pending=$(pend "$P1"); balance=$(bal "$P1")
tx p1 "$ARENA_PKG" Claim
check_eq "claim moves pending into balance" "$((balance + pending))" "$(bal "$P1")"
check_eq "claim empties pending" "0" "$(pend "$P1")"

echo
echo "-- XP level multiplier --"
# 40 XP per kill at level 0; level 1 starts at 100 XP and pays 44.
for _ in 1 2; do
  tx p2 "$ARENA_PKG" Enter
  tx p1 "$ARENA_PKG" ReportKill "$P2"
done
check_eq "three level-0 kills leave 120 XP" "120" "$(xp "$P1")"
check_eq "level 1 at 100 XP" "1" "$(lvl "$P1")"

tx p2 "$ARENA_PKG" Enter
xp_before=$(xp "$P1")
tx p1 "$ARENA_PKG" ReportKill "$P2"
check_eq "level 1 pays the 110% kill bonus" "$((xp_before + 44))" "$(xp "$P1")"

echo
echo "-- faucet cooldown --"
check_fail "second faucet inside 6h reverts" p1 "$ARENA_PKG" Faucet

echo
echo "-- entry guard --"
tx p4 "$ARENA_PKG" Enter
check_eq "onboarding grant is exactly one entry" "0" "$(bal "$P4")"
check_fail "entry without balance reverts" p4 "$ARENA_PKG" Enter

echo
echo "-- buy / withdraw against backing --"
check_fail "withdraw with no backing reverts" p3 "$ARENA_PKG" Withdraw 1

# The realm's derived address must hold exactly the ugnot backing the play
# tokens: every Buy adds coins, every Withdraw sends them back out.
REALM=$(realm_addr "$ARENA_PKG")
back0=$(back "$ARENA_PKG"); p4_0=$(bal "$P4"); held0=$(bank_ugnot "$REALM")
SEND=5000ugnot tx p4 "$ARENA_PKG" Buy
check_eq "buy credits 1 mtok per ugnot" "$((p4_0 + 5000))" "$(bal "$P4")"
check_eq "buy grows the backing" "$((back0 + 5000))" "$(back "$ARENA_PKG")"
check_eq "realm holds exactly the backing" "$((held0 + 5000))" "$(bank_ugnot "$REALM")"

held1=$(bank_ugnot "$REALM"); back1=$(back "$ARENA_PKG")
tx p4 "$ARENA_PKG" Withdraw 3000
check_eq "withdraw burns play tokens" "$((p4_0 + 2000))" "$(bal "$P4")"
check_eq "withdraw shrinks the backing" "$((back1 - 3000))" "$(back "$ARENA_PKG")"
check_eq "realm pays the ugnot out of its balance" "$((held1 - 3000))" "$(bank_ugnot "$REALM")"

check_fail "withdraw above balance reverts" p4 "$ARENA_PKG" Withdraw 999999999

# Drain the rest: backing must fall to zero and the realm must refuse more.
tx p4 "$ARENA_PKG" Withdraw 2000
check_eq "backing returns to zero after a full drain" "0" "$(back "$ARENA_PKG")"
check_eq "buyer keeps the play tokens until withdrawn" "0" "$(bal "$P4")"
check_fail "withdraw with empty backing reverts" p4 "$ARENA_PKG" Withdraw 1

echo
echo "-- render --"
check_contains "leaderboard renders p1" "$P1" "$(qrender "$ARENA_PKG")"
check_contains "forms render" 'gno-form exec="Enter"' "$(qrender "$ARENA_PKG")"

echo
summary
