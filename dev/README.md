# Local Gno development environment

A throwaway chain in memory with both Arena Ledger realms deployed at the same
paths they use on Onyx, so the game, docs and deployment scripts behave
identically without spending testnet GNOT.

Realm paths (deliberately the Onyx address):

    arena           gno.land/r/g16aehkv63k62ege7z7c7g5zc58mljklvtdkxd3u/arena
    arena_rewards   gno.land/r/g16aehkv63k62ege7z7c7g5zc58mljklvtdkxd3u/arena_rewards

## Quick start

    dev/up.sh                     # start the chain (creates the dev keys)
    dev/status.sh                 # ledger snapshot + endpoints
    dev/test-all.sh               # unit tests + both live suites

    dev/up.sh --restart           # fresh chain, wipes all state
    dev/down.sh                   # stop

Endpoints: RPC `http://127.0.0.1:26657`, gnoweb `http://127.0.0.1:8888`.
The realm pages render the same `gno-form` buttons the game uses, so a click
test is just opening the gnoweb URL.

## What is loaded

- `dev/workspace/arena/arena.gno` — the **on-chain** arena source, fetched
  from Onyx with `gno_read` so local behaviour matches what players hit. Edit
  it and gnodev hot-reloads and replays state.
- `dev/workspace/arena/arena_quirks_test.gno` — local unit tests for the
  pure, time-dependent behaviour (boost windows, level multipliers, rounding).
- `contracts/rewards/` — loaded directly through `-extra-root`, so the
  repository source is the only copy and edits hot-reload too.
- `dev/workspace/gno.land/p/nt/...` — vendored `avl` and `sanitize` stdlib
  packages from `$GNOROOT/examples` (v1.8.1, same release as Onyx). They are
  vendored because letting gnodev fetch them per query made queries hang for
  minutes; with them local, `qeval` answers in ~30 ms and the environment
  needs no network.

## Dev keys

`dev/keys.sh` creates `p1..p5` in `~/.config/gno` with the constant
passphrase `arena1234`. They are premined with 1,000,000,000 ugnot each
(1000 GNOT) and are **throwaway test keys** — never reuse this keybase for
anything real.

`gnodev -deploy-key p1` makes `p1` the rewards realm operator, which is what
lets the boost commitment functions be exercised locally (the real Onyx
operator is the deployer of that realm).

## Scripts

| Script | Purpose |
| --- | --- |
| `up.sh [--restart]` | start/restart the chain, print endpoints and accounts |
| `down.sh` | stop it (state is in memory; restarting wipes everything) |
| `status.sh` | node head, arena counters, leaderboard, escrowed ugnot |
| `keys.sh` | (re)create the dev keys idempotently |
| `smoke-arena.sh` | 31 assertions against the arena realm |
| `smoke-rewards.sh` | 32 assertions: private rooms, 3% deployer fee, claims (~80 s wait) |
| `smoke-public.sh` | 20 assertions: Quick Play and the automatic boost (3 rounds, ~5 min) |
| `test-all.sh [--full]` | unit tests, lint, then the live suites |
| `lib.sh` | required helpers: `tx`, `qint`, `qeval`, `bank_ugnot`, `check_eq` |

Handy shell helpers after `. dev/lib.sh`:

    tx p1 "$ARENA_PKG" Enter                     # crossing call as p1
    SEND=5000ugnot tx p4 "$ARENA_PKG" Buy        # payable call
    qint "$ARENA_PKG" 'Pool()'                   # int getter
    qrender "$ARENA_PKG" | head -40              # rendered markdown
    bank_ugnot "$(addr p1)"                      # ugnot balance

## Quirks these suites pin down

Arena:

- A brand-new player is created with a 2-token onboarding grant on their first
  crossing call, so a first faucet shows 12 tokens, not 10.
- An entry splits exactly 1200/800 mtok into bounty and community pool.
- Kills pay 1200 mtok from the *victim's* bounty; during the 06:00, 12:00 and
  18:00 UTC hours they pay 2400 with the extra 1200 taken from the pool. The
  suite reads the current UTC hour and asserts the matching payout.
- Self-kills, unknown victims, bounty-less victims and empty claims each have
  their own revert.
- XP uses the level *before* the award: the third level-0 kill crosses 100 XP
  and the next kill pays 44 instead of 40.
- The faucet is one grant per 6 hours (21600 s), not per day.
- `Buy` needs exactly one positive `ugnot` coin and credits 1 mtok per ugnot;
  `backing` must always equal the ugnot the realm address actually holds, and
  after draining it the realm refuses further withdrawals.

Rewards (contract revision bd6df6c: automatic Quick Play boosts, private-room fees):

- Entries must be the exact price; the host is seated at creation.
- `Start` sets `starts = now+15` and voting only opens at `starts+60`
  (block time, not wall clock) — the suites wait for the node clock.
- Settlement needs a strict majority of the frozen roster; one vote credits
  nothing. 60/30/10 of the prize pool.
- Private rooms take no community share and pay the deployer 3% of the
  combined entries, rounded down. That fee leaves the realm in the settling
  `Vote` transaction, so the paid prizes plus the fee equal every entry paid
  — the suite asserts the realm drains to exactly zero after claims.
- Quick Play keeps the 40% community share and reserves a boost equal to the
  base prize pool (1.2 GNOT per seat) at `Start` **only if the pool can cover
  it**. With three seats the threshold is 3.6 GNOT, so it takes two settled
  rounds (2.4 GNOT each) before a third round actually doubles its prizes.
- Votes, claims and expiry after settlement all revert.
- Public lobbies are single-slot; any seated wallet may start one, only the
  host may start a private room.
- The old `CommitBoost`/`RevealBoost` operator functions are gone; do not
  expect them in this realm at this revision.

## Notes and limits

- State lives in memory and is replayed from `dev/.gnodev.log`-backed journal
  on hot reload, so edits keep your balances; a restart wipes them.
- The browser game talks to Onyx through Adena, which does not know this
  chain. Test realm behaviour via gnoweb or the scripts here; use the game in
  demo mode for client-side work. Pointing `game/wallet.js` at
  `http://127.0.0.1:26657` would need a wallet that accepts a custom chain.
- `-empty-blocks` is on so block time tracks wall clock; with it off, the
  chain only advances when a transaction lands and time-based logic
  (`Start`, `Vote`, faucet cooldown) drifts behind.
- gnoweb is configured with `-web-with-html=true` so realm markdown that
  embeds HTML renders like Onyx.
