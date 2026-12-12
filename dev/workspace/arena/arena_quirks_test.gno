// Local-only tests for the arena realm's time- and arithmetic-dependent
// behaviour. Keeping them beside the fetched realm source means `gno test`
// proves the quirks that a live run cannot reach without waiting for a
// specific UTC hour.
package arena

import (
	"testing"
	"time"
)

func TestFormatTokens(t *testing.T) {
	cases := []struct {
		mtok int64
		want string
	}{
		{1200, "1.2"}, {2400, "2.4"}, {800, "0.8"}, {2000, "2"},
		{-1200, "-1.2"}, {50, "0.05"}, {5, "0.005"}, {0, "0"},
	}
	for _, c := range cases {
		if got := formatTokens(c.mtok); got != c.want {
			t.Errorf("formatTokens(%d) = %q, want %q", c.mtok, got, c.want)
		}
	}
}

func TestEntrySplitIsExact(t *testing.T) {
	bounty, community := entrySplit()
	if bounty != baseBounty || community != poolShare {
		t.Fatalf("split = (%d, %d)", bounty, community)
	}
	if bounty+community != entryFee {
		t.Fatalf("split %d+%d does not equal the %d entry fee", bounty, community, entryFee)
	}
}

func TestBoostWindows(t *testing.T) {
	day := func(hour int) time.Time {
		return time.Date(2026, 1, 15, hour, 0, 0, 0, time.UTC)
	}
	for _, h := range boostedHours {
		if !isBoosted(day(h)) {
			t.Errorf("hour %d should be boosted", h)
		}
		// The window is the whole hour, so the first and last minute count.
		if !isBoosted(time.Date(2026, 1, 15, h, 59, 59, 0, time.UTC)) {
			t.Errorf("hour %d minute 59 should still be boosted", h)
		}
	}
	for _, h := range []int{0, 5, 7, 11, 13, 17, 19, 23} {
		if isBoosted(day(h)) {
			t.Errorf("hour %d should not be boosted", h)
		}
	}

	// A boosted kill pays 2400, of which 1200 comes from the community pool.
	if payout, fromPool := bountyForKill(day(6)); payout != 2400 || fromPool != 1200 {
		t.Errorf("boosted kill = (%d, %d), want (2400, 1200)", payout, fromPool)
	}
	if payout, fromPool := bountyForKill(day(9)); payout != 1200 || fromPool != 0 {
		t.Errorf("normal kill = (%d, %d), want (1200, 0)", payout, fromPool)
	}
}

func TestLevelBoundaries(t *testing.T) {
	cases := []struct {
		xp   int64
		want int
	}{
		{0, 0}, {99, 0}, {100, 1}, {299, 1}, {300, 2}, {699, 2}, {700, 3}, {5000, 3},
	}
	for _, c := range cases {
		if got := levelForXP(c.xp); got != c.want {
			t.Errorf("levelForXP(%d) = %d, want %d", c.xp, got, c.want)
		}
	}
}

func TestAwardXPMultiplier(t *testing.T) {
	cases := []struct {
		xp     int64
		base   int64
		gained int64
	}{
		{0, xpPerKill, 40},     // level 0: 100%
		{150, xpPerKill, 44},   // level 1: 110%
		{400, xpPerKill, 48},   // level 2: 120%
		{800, xpPerKill, 52},   // level 3: 130%
		{800, xpPerWin, 78},    // 60 * 130 / 100
		{150, xpPerWin, 66},    // 60 * 110 / 100
	}
	for _, c := range cases {
		p := &Player{XP: c.xp}
		if got := awardXP(p, c.base); got != c.gained {
			t.Errorf("awardXP(xp=%d, base=%d) = %d, want %d", c.xp, c.base, got, c.gained)
		}
		if p.XP != c.xp+c.gained {
			t.Errorf("XP not accumulated: %d", p.XP)
		}
	}
}

func TestFaucetCooldown(t *testing.T) {
	const now int64 = 1000000
	if !canFaucet(0, now) {
		t.Error("a never-used faucet should be available")
	}
	if canFaucet(now-1, now) {
		t.Error("a recent grant should block")
	}
	if canFaucet(now-faucetCooldown+1, now) {
		t.Error("one second before the cooldown should block")
	}
	if !canFaucet(now-faucetCooldown, now) {
		t.Error("the exact 6h boundary should be allowed")
	}
}

func TestWithdrawGuard(t *testing.T) {
	if canWithdraw(1000, 1000, 0) {
		t.Error("zero is not a withdrawal")
	}
	if canWithdraw(1000, 1000, 1001) {
		t.Error("cannot withdraw above the internal balance")
	}
	if canWithdraw(1000, 500, 600) {
		t.Error("cannot withdraw above the realm backing")
	}
	if !canWithdraw(1000, 1000, 1000) {
		t.Error("a fully backed withdrawal should pass")
	}
}

func TestRankingOrder(t *testing.T) {
	a := &Player{Addr: address("g1vew3208ynnpc8dxd76xjdwpr4fmrw2apukjxh0"), XP: 100}
	b := &Player{Addr: address("g17dmzvpnwemtn49vyh5ju7ej3t8edtdkp2h3zry"), XP: 100}
	if better(a, b) == better(b, a) {
		t.Fatal("equal XP/kills/wins must be broken by address, not both ways")
	}
	c := &Player{Addr: a.Addr, XP: 101}
	if !better(c, a) {
		t.Error("higher XP must rank first")
	}
	d := &Player{Addr: a.Addr, XP: 100, Kills: 1}
	if !better(d, a) {
		t.Error("at equal XP, more kills rank first")
	}
	e := &Player{Addr: a.Addr, XP: 100, Wins: 1}
	if !better(e, a) {
		t.Error("at equal XP and kills, more wins rank first")
	}
}
