package arena_rewards

import (
	"chain"
	"chain/banker"
	"chain/runtime/unsafe"
	"strings"
	"testing"
)

func TestMajoritySettlesOnce(t *testing.T) {
	alice := address("g16aehkv63k62ege7z7c7g5zc58mljklvtdkxd3u")
	bob := address("g1wymu47drhr0kuq2098m792lytgtj2nyx77yrsm")
	carol := address("g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5")
	m := &match{
		roster: []address{alice, bob, carol},
		votes:  make(map[address]string),
		totals: make(map[string]int),
		boost:  1200,
	}
	before := community
	table := "1:3,5:1,2:4"
	approve(m, alice, table)
	if m.closed || Claimable(bob) != 0 {
		t.Fatal("one vote settled a three-player match")
	}
	approve(m, bob, table)
	if !m.closed || m.result != table {
		t.Fatal("majority did not settle")
	}
	if Claimable(bob) != 2880 || Claimable(carol) != 1440 || Claimable(alice) != 480 {
		t.Fatal("incorrect prize split")
	}
	if community-before != 2400 {
		t.Fatal("incorrect community contribution")
	}
	defer func() {
		if recover() == nil {
			t.Fatal("closed match accepted another vote")
		}
	}()
	approve(m, carol, table)
}

func TestConflictingVotesAndRefunds(t *testing.T) {
	alice := address("g16aehkv63k62ege7z7c7g5zc58mljklvtdkxd3u")
	bob := address("g1wymu47drhr0kuq2098m792lytgtj2nyx77yrsm")
	carol := address("g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5")
	m := &match{roster: []address{alice, bob, carol}, votes: make(map[address]string), totals: make(map[string]int), boost: 700, entry: 3501}
	aliceBefore := Claimable(alice)
	bobBefore := Claimable(bob)
	carolBefore := Claimable(carol)
	before := community
	approve(m, alice, "1:0,0:1,0:0")
	approve(m, bob, "0:1,1:0,0:0")
	if m.closed {
		t.Fatal("different proposals were combined")
	}
	refund(m)
	if !m.closed || Claimable(alice)-aliceBefore != 3501 || Claimable(bob)-bobBefore != 3501 ||
		Claimable(carol)-carolBefore != 3501 || community-before != 700 {
		t.Fatal("expiry failed to return escrow and release boost")
	}
}

func TestBoostHasThreeDailyWindows(t *testing.T) {
	day := int64(30000)
	secret := "example secret with at least 32 bytes"
	boostDays[day] = boostHash(day, secret)
	var hours int
	for hour := int64(0); hour < 24; hour++ {
		if boosted(day*86400 + hour*3600) {
			hours++
		}
	}
	if hours != 3 || boosted((day+1)*86400) {
		t.Fatal("incorrect boost windows")
	}
}

func TestThreeWalletMatchAndClaim(cur realm, t *testing.T) {
	oldClaims := claims
	claims = make(map[address]int64)
	defer func() { claims = oldClaims }()
	const id = "testmatch001"
	alice := address("g16aehkv63k62ege7z7c7g5zc58mljklvtdkxd3u")
	bob := address("g1wymu47drhr0kuq2098m792lytgtj2nyx77yrsm")
	carol := address("g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5")
	const entry int64 = 2501
	payment := chain.Coins{{Denom: "ugnot", Amount: entry}}
	realmAddress := unsafe.CurrentRealm().Address()
	testing.IssueCoins(realmAddress, chain.Coins{{Denom: "ugnot", Amount: 3 * entry}})
	communityBefore := community

	testing.SetRealm(testing.NewUserRealm(alice))
	testing.SetOriginSend(payment)
	OpenPaid(cross(cur), id, "foundry", 3, entry)
	if !strings.HasSuffix(MatchStatus(id), "|false|2501") {
		t.Fatal("private match did not publish its price")
	}
	testing.SetRealm(testing.NewUserRealm(bob))
	testing.SetOriginSend(chain.Coins{{Denom: "ugnot", Amount: legacyEntry}})
	func() {
		defer func() {
			if recover() != "send exactly 2501ugnot" {
				t.Fatal("join accepted the default payment for a custom-priced room")
			}
		}()
		enter(get(id), bob)
	}()
	testing.SetOriginSend(payment)
	JoinMatch(cross(cur), id)
	testing.SetRealm(testing.NewUserRealm(carol))
	testing.SetOriginSend(payment)
	JoinMatch(cross(cur), id)
	testing.SetOriginSend(nil)
	testing.SetRealm(testing.NewUserRealm(alice))
	Start(cross(cur), id)

	testing.SkipHeights(16)
	testing.SetRealm(testing.NewUserRealm(alice))
	Vote(cross(cur), id, "3:1,2:2,1:3")
	if Claimable(alice) != 0 {
		t.Fatal("first vote paid before majority")
	}
	testing.SetRealm(testing.NewUserRealm(carol))
	Dispute(cross(cur), id)
	if !strings.Contains(Render("ballot/"+id+"/"+carol.String()), "disputed") {
		t.Fatal("dispute was not recorded")
	}
	testing.SetRealm(testing.NewUserRealm(bob))
	Vote(cross(cur), id, "3:1,2:2,1:3")
	if Claimable(alice) != 2703 || Claimable(bob) != 1350 || Claimable(carol) != 450 || community-communityBefore != 3000 {
		t.Fatal("custom entry was not fully allocated")
	}
	testing.SetRealm(testing.NewUserRealm(alice))
	b := banker.NewReadonlyBanker()
	before := b.GetCoin(alice, "ugnot")
	ClaimRewards(cross(cur))
	if b.GetCoin(alice, "ugnot")-before != 2703 || Claimable(alice) != 0 {
		t.Fatal("claim did not move GNOT and clear liability")
	}
}

func TestPublicQuickPlayCostsTwoGNOT(cur realm, t *testing.T) {
	const id = "publicroom01"
	previousPublic := publicID
	defer func() {
		publicID = previousPublic
		delete(matches, id)
	}()
	const price int64 = 2000000
	testing.SetRealm(testing.NewUserRealm(address("g16aehkv63k62ege7z7c7g5zc58mljklvtdkxd3u")))
	testing.SetOriginSend(chain.Coins{{Denom: "ugnot", Amount: price}})
	Open(cross(cur), id, "foundry", 3, true)
	if PublicMatch() != id || !strings.HasSuffix(MatchStatus(id), "|true|2000000") {
		t.Fatal("Quick Play did not publish its two GNOT price")
	}
	testing.SetRealm(testing.NewUserRealm(address("g1wymu47drhr0kuq2098m792lytgtj2nyx77yrsm")))
	testing.SetOriginSend(chain.Coins{{Denom: "ugnot", Amount: price}})
	JoinMatch(cross(cur), id)
	if len(get(id).roster) != 2 {
		t.Fatal("Quick Play did not register both funded seats")
	}
}
