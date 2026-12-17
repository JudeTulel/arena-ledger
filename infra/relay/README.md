# Arena Ledger relay (VPS)

Two systemd services run on the relay host (`84-12-107-131.sslip.io`):

- `peerjs.service` — `node server.js`: PeerJS signalling on `:9000` (http) and
  `:443` (https/wss) at `/peerjs` (key `arena`), plus `GET /turn-cred`
  (short-lived TURN REST credentials, secret from `/etc/arena-relay/turn.env`)
  and the match referee API under `/referee`.
- `coturn.service` — STUN/TURN on `:3478` (udp/tcp) and `:5349` (tls) using
  `use-auth-secret` (same secret file). Relay ports `49160-49200`.

## Match referee (`referee.js`)

HTTP JSON API, CORS `*`:

| Method | Path | Body / result |
| --- | --- | --- |
| POST | `/referee/join` | `{matchId, playerId, wallet, name, network, host}` → `{ok, state}` |
| POST | `/referee/events` | `{matchId, playerId, wallet, events:[...]}` → `{ok, state}` |
| GET | `/referee/match/:id` | match snapshot (roster, hp, kills, deaths, table, locked) |
| GET | `/referee/health` | `{ok, matches}` |

The referee is the authoritative scorekeeper for paid matches. Seats are
seeded in chain roster order from `MatchStatus(id)` on the selected network's
RPC (`onyxTestnet` → rpc.onyx.testnets.gno.land, `mainnet` → rpc.gno.land) so
the table lines up with the roster the realm expects.

Clients report every shot (`hit`: attacker → victim, damage) and every
received hit (`hurt`: victim acknowledges, damage). Damage is only applied when
both sides reported the same pair with the same damage inside a 2.5 s window
(in either arrival order). Health starts at 100, crossings to 0 credit one
kill to the attacker and one death to the victim; `respawn` restores 100.
`death` covers falls/self deaths; `end` freezes the table.

Limits: events are trust-checked against seat membership, liveness, damage
range 1–300 and paired reports; movement, line of sight and weapon fire rate
are not simulated, so this stops self-reported counters and lone-wolf
spoofing, not two colluding clients.

Deploy: copy `server.js` and `referee.js` to `/home/ubuntu/peerjs-server/`
and `sudo systemctl restart peerjs`.
