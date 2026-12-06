// Arena Rewards escrows native ugnot independently of the legacy demo ledger.
package arena_rewards

import (
	"chain"
	"chain/banker"
	"chain/runtime/unsafe"
	"crypto/sha256"
	"strconv"
	"strings"
	"time"
)

const (
	legacyEntry  int64 = 2000
	publicEntry  int64 = 2000000
	maxEntry     int64 = 1000000000000
	minPlayers         = 3
	maxPlayers         = 10
	lobbySeconds int64 = 600
	roundSeconds int64 = 60
	voteSeconds  int64 = 600
)

type match struct {
	host      address
	roster    []address
	mapID     string
	public    bool
	minimum   int
	entry     int64
	joinUntil int64
	starts    int64
	voteUntil int64
	boost     int64
	closed    bool
	votes     map[address]string
	totals    map[string]int
	result    string
	proposal  string
}

var matches = make(map[string]*match)
var claims = make(map[address]int64)
var boostCommits = make(map[int64]string)
var boostDays = make(map[int64][32]byte)
var community int64
var publicID string
var admin address

func init() { admin = unsafe.OriginCaller() }

func user(cur realm) address {
	if !cur.IsCurrent() || !cur.Previous().IsUserCall() {
		panic("wallet call required")
	}
	return cur.Previous().Address()
}

func noFunds() {
	if len(unsafe.OriginSend()) != 0 {
		panic("unexpected payment")
	}
}

func validID(id string) bool {
	if len(id) != 12 {
		return false
	}
	for _, c := range id {
		if !(c >= 'a' && c <= 'z' || c >= '0' && c <= '9') {
			return false
		}
	}
	return true
}

func get(id string) *match {
	if matches[id] == nil {
		panic("match missing")
	}
	return matches[id]
}

func seat(m *match, a address) int {
	for i, p := range m.roster {
		if p == a {
			return i
		}
	}
	return -1
}

func (m *match) entryCost() int64 {
	if m.entry == 0 {
		return legacyEntry
	}
	return m.entry
}

func (m *match) communityShare() int64 {
	return m.entryCost() * 40 / 100
}

func (m *match) prizePool() int64 {
	return int64(len(m.roster)) * (m.entryCost() - m.communityShare())
}

func enter(m *match, a address) {
	if m.closed || m.starts != 0 || time.Now().Unix() >= m.joinUntil {
		panic("registration closed")
	}
	if len(m.roster) >= maxPlayers || seat(m, a) >= 0 {
		panic("seat unavailable")
	}
	coins := unsafe.OriginSend()
	entryCost := m.entryCost()
	if len(coins) != 1 || coins[0].Denom != "ugnot" || coins[0].Amount != entryCost {
		panic("send exactly " + strconv.FormatInt(entryCost, 10) + "ugnot")
	}
	m.roster = append(m.roster, a)
}

// Open registers the host and publishes public lobbies at the Quick Play price.
func Open(cur realm, id string, mapID string, minimum int, public bool) {
	entry := legacyEntry
	if public {
		entry = publicEntry
	}
	openMatch(user(cur), id, mapID, minimum, public, entry)
}

// OpenPaid registers the host of a private match at a fixed price in ugnot.
func OpenPaid(cur realm, id string, mapID string, minimum int, entry int64) {
	openMatch(user(cur), id, mapID, minimum, false, entry)
}

func openMatch(a address, id string, mapID string, minimum int, public bool, entry int64) {
	if !validID(id) || matches[id] != nil || minimum < minPlayers || minimum > maxPlayers {
		panic("invalid match settings")
	}
	if entry < 1 || entry > maxEntry {
		panic("entry price must be between 1 and " + strconv.FormatInt(maxEntry, 10) + "ugnot")
	}
	if mapID != "foundry" && mapID != "jungle" && mapID != "atoll" {
		panic("invalid map")
	}
	if public && PublicMatch() != "" {
		panic("public match already available")
	}
	m := &match{host: a, mapID: mapID, public: public, minimum: minimum, entry: entry, joinUntil: time.Now().Unix() + lobbySeconds, votes: make(map[address]string), totals: make(map[string]int)}
	enter(m, a)
	matches[id] = m
	if public {
		publicID = id
	}
}

func JoinMatch(cur realm, id string) { enter(get(id), user(cur)) }

func Start(cur realm, id string) {
	a := user(cur)
	noFunds()
	m := get(id)
	now := time.Now().Unix()
	if m.closed || m.starts != 0 || now >= m.joinUntil || len(m.roster) < m.minimum {
		panic("match cannot start")
	}
	if a != m.host && (!m.public || seat(m, a) < 0) {
		panic("wallet cannot start this match")
	}
	// Reserve an optional bonus before advertising payouts. Other matches cannot spend it.
	m.starts = now + 15
	m.voteUntil = m.starts + roundSeconds + voteSeconds
	if boosted(m.starts) {
		m.boost = m.prizePool()
		if m.boost > community {
			m.boost = community
		}
		community -= m.boost
	}
}

func credit(a address, amount int64) {
	claims[a] += amount
}

func Claimable(a address) int64 { return claims[a] }

func ClaimRewards(cur realm) {
	a := user(cur)
	noFunds()
	amount := Claimable(a)
	if amount <= 0 {
		panic("nothing to claim")
	}
	delete(claims, a)
	b := banker.NewBanker(banker.BankerTypeRealmSend, cur)
	b.SendCoins(cur.Address(), a, chain.Coins{{Denom: "ugnot", Amount: amount}})
}

func parseScores(table string, count int) []int {
	if len(table) > 8*maxPlayers {
		panic("invalid table length")
	}
	rows := strings.Split(table, ",")
	if len(rows) != count {
		panic("invalid table size")
	}
	scores := make([]int, count)
	for i, row := range rows {
		stats := strings.Split(row, ":")
		if len(stats) != 2 {
			panic("invalid score row")
		}
		kills, killErr := strconv.Atoi(stats[0])
		deaths, deathErr := strconv.Atoi(stats[1])
		if killErr != nil || deathErr != nil || kills < 0 || kills > 999 || deaths < 0 || deaths > 999 ||
			strconv.Itoa(kills) != stats[0] || strconv.Itoa(deaths) != stats[1] {
			panic("invalid score")
		}
		scores[i] = kills
	}
	return scores
}

// Vote uses one immutable approval per registered wallet. Tables are canonical
// comma-separated kills:deaths pairs in frozen roster order. Payouts are derived on-chain.
func Vote(cur realm, id string, table string) {
	a := user(cur)
	noFunds()
	approve(votingMatch(id), a, table)
}

// Dispute records a wallet's decision to withhold approval.
func Dispute(cur realm, id string) {
	a := user(cur)
	noFunds()
	m := votingMatch(id)
	if seat(m, a) < 0 || m.votes[a] != "" {
		panic("wallet cannot vote")
	}
	m.votes[a] = "disputed"
}

func votingMatch(id string) *match {
	m := get(id)
	now := time.Now().Unix()
	if m.closed || m.starts == 0 || now < m.starts+roundSeconds || now >= m.voteUntil {
		panic("vote closed")
	}
	return m
}

func approve(m *match, a address, table string) {
	if m.closed || seat(m, a) < 0 || m.votes[a] != "" {
		panic("wallet cannot vote")
	}
	scores := parseScores(table, len(m.roster))
	m.votes[a] = table
	m.totals[table]++
	count := m.totals[table]
	if count > m.totals[m.proposal] {
		m.proposal = table
	}
	if count <= len(m.roster)/2 {
		return
	}

	m.closed = true
	m.result = table
	community += int64(len(m.roster)) * m.communityShare()
	pool := m.prizePool() + m.boost
	// Split 60/30/10 among the top three. Earlier roster seats win ties.
	order := make([]int, len(scores))
	for i := range order {
		order[i] = i
	}
	for i := 1; i < len(order); i++ {
		for j := i; j > 0 && scores[order[j]] > scores[order[j-1]]; j-- {
			order[j], order[j-1] = order[j-1], order[j]
		}
	}
	second, third := pool*30/100, pool*10/100
	credit(m.roster[order[0]], pool-second-third)
	credit(m.roster[order[1]], second)
	credit(m.roster[order[2]], third)
}

func Expire(cur realm, id string) {
	user(cur)
	noFunds()
	m := get(id)
	deadline := m.joinUntil
	if m.starts != 0 {
		deadline = m.voteUntil
	}
	if m.closed || time.Now().Unix() < deadline {
		panic("match cannot expire")
	}
	refund(m)
}

func refund(m *match) {
	m.closed = true
	community += m.boost
	for _, a := range m.roster {
		credit(a, m.entryCost())
	}
}

func PublicMatch() string {
	if publicID == "" {
		return ""
	}
	m := get(publicID)
	if m.closed || m.starts != 0 || time.Now().Unix() >= m.joinUntil || len(m.roster) >= maxPlayers {
		return ""
	}
	return publicID
}

func CommunityPool() int64 { return community }

func dayKey(day int64) string { return strconv.FormatInt(day, 10) }

// The operator commits at least one UTC day ahead. The secret can be
// disclosed by anyone on the booked day. A missed reveal means no boost.
func CommitBoost(cur realm, day int64, commitment string) {
	if user(cur) != admin {
		panic("boost operator required")
	}
	noFunds()
	if day <= time.Now().Unix()/86400 || len(commitment) != 64 || boostCommits[day] != "" {
		panic("invalid boost commitment")
	}
	for _, c := range commitment {
		if !(c >= '0' && c <= '9' || c >= 'a' && c <= 'f') {
			panic("invalid commitment encoding")
		}
	}
	boostCommits[day] = commitment
}

func boostHash(day int64, secret string) [32]byte {
	return sha256.Sum256([]byte("arena-rewards-boost-v1:" + dayKey(day) + ":" + secret))
}

func RevealBoost(cur realm, secret string) {
	user(cur)
	noFunds()
	day := time.Now().Unix() / 86400
	_, revealed := boostDays[day]
	if len(secret) < 32 || len(secret) > 128 || boostCommits[day] == "" || revealed {
		panic("boost cannot reveal")
	}
	sum := boostHash(day, secret)
	const hex = "0123456789abcdef"
	var encoded strings.Builder
	for _, b := range sum {
		encoded.WriteByte(hex[b>>4])
		encoded.WriteByte(hex[b&15])
	}
	if encoded.String() != boostCommits[day] {
		panic("incorrect boost secret")
	}
	boostDays[day] = sum
}

func boosted(unix int64) bool {
	sum, revealed := boostDays[unix/86400]
	if !revealed {
		return false
	}
	hour := (unix % 86400) / 3600
	window := hour / 8
	return hour == window*8+int64(sum[window]%8)
}

// MatchStatus is a compact view for the browser. All text fields are restricted
// at creation or derived from canonical numeric tables and wallet addresses.
func MatchStatus(id string) string {
	m := get(id)
	roster := make([]string, len(m.roster))
	for i, a := range m.roster {
		roster[i] = a.String()
	}
	closed := "0"
	if m.closed {
		closed = "1"
	}
	return strings.Join([]string{m.host.String(), m.mapID, strconv.Itoa(m.minimum),
		strconv.FormatInt(m.joinUntil, 10), strconv.FormatInt(m.starts, 10),
		strconv.FormatInt(m.voteUntil, 10), strconv.FormatInt(m.boost, 10),
		closed, strings.Join(roster, ","), m.result, m.proposal, strconv.FormatBool(m.public),
		strconv.FormatInt(m.entryCost(), 10)}, "|")
}

func Approvals(id string, table string) int { return get(id).totals[table] }

func Render(path string) string {
	if path == "public" {
		return PublicMatch()
	}
	if strings.HasPrefix(path, "claim/") {
		return strconv.FormatInt(Claimable(address(strings.TrimPrefix(path, "claim/"))), 10)
	}
	parts := strings.Split(path, "/")
	if len(parts) == 3 && parts[0] == "ballot" && matches[parts[1]] != nil {
		return matches[parts[1]].votes[address(parts[2])]
	}
	if len(parts) == 3 && parts[0] == "votes" && validID(parts[1]) && matches[parts[1]] != nil {
		return strconv.Itoa(Approvals(parts[1], parts[2]))
	}
	if validID(path) && matches[path] != nil {
		return MatchStatus(path)
	}
	return "# Arena Rewards\n\nCommunity pool: " + strconv.FormatInt(community, 10) + " ugnot"
}
