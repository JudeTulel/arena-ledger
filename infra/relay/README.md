# Arena Ledger relay (VPS)

Two systemd services run on the relay host (`84-12-107-131.sslip.io`):

- `peerjs.service` — `node server.js`: PeerJS signalling on `:9000` (http) and
  `:443` (https/wss) at `/peerjs` (key `arena`), plus `GET /turn-cred`
  (short-lived TURN REST credentials, secret from `/etc/arena-relay/turn.env`)
  and the match referee API under `/referee`.
- `coturn.service` — STUN/TURN on `:3478` (udp/tcp) and `:5349` (tls) using
  `use-auth-secret` (same secret file). Relay ports `49160-49200`.

## TURN configuration (coturn 4.5.1, Ubuntu 20.04)

- `/etc/turnserver.conf` must stay readable by the `turnserver` user (unit uses
  `User=turnserver`): keep it `root:turnserver 640`. `sed -i` / `tee` recreate
  the file as `0600 root` — the service then silently falls back to built-in
  defaults (no auth secret, no TLS listener, private relay addresses) and
  browsers gather no `relay` candidates.
- Parsing stops at the first unknown key: an unsupported option (e.g.
  `bsp-quota`; use `user-quota=`) disables every line below it (`cert`,
  `pkey`, `tls-listening-port`, `dh-file`, `log-file`).
- OpenSSL 1.1.1 rejects the default 1066-bit DH key (`set_ctx: ERROR: cannot
  set DH`) and the TLS listener never opens. Use `dh-file=/etc/coturn/dhparams.pem`
  (hyphenated option; 2048-bit `openssl dhparam`) or `dh2066`.
- Verify: `ss -ltnup | grep turnserver` shows `:3478` and `:5349`;
  `openssl s_client -connect 84.12.107.131:5349` handshakes; an ICE gather
  with credentials from `/turn-cred` produces `typ relay` candidates on the
  public IP.
- Logs: `/var/log/turnserver.log` (`log-file=` + `simple-log`).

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
and `sudo systemctl restart peerjs`. PeerJS logs `peer up <id>` / `peer down
<id>` to the journal, which is enough to tell whether a host id was online
when a guest tried to connect (`journalctl -u peerjs -f`).
