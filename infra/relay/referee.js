// Arena Ledger match referee: authoritative scorekeeper for online matches.
//
// Clients still play peer-to-peer, but every shot and every hit is also
// reported here. A shot only costs health when BOTH the shooter reported it
// ('hit') and the victim acknowledged it ('hurt') with the same damage within
// a short window, so neither side can mint kills or deaths on its own. The
// referee keeps the seat roster (seeded from the on-chain MatchStatus for
// paid matches), health, respawns and the final kills:deaths table used for
// settlement.
//
// HTTP API (all JSON):
//   POST /referee/join            {matchId, playerId, wallet, name, network, host}
//   POST /referee/events          {matchId, playerId, wallet, events:[...]}
//   GET  /referee/match/:id       -> match state snapshot
//   GET  /referee/health          -> {ok, matches}
//
// Events: {type:'hit', targetId, damage, weapon}
//         {type:'hurt', attackerId, damage, weapon}
//         {type:'respawn'}  {type:'death', attackerId?}  {type:'end'}

const REWARD_REALM = 'gno.land/r/g15kxg0rv5nf5hvjf5myc4cm2pm9c5tdzgkcum76/arena_ledger';
const CHAINS = {
  onyxTestnet: 'https://rpc.onyx.testnets.gno.land:443',
  mainnet: 'https://rpc.gno.land:443',
};
const PAIR_WINDOW_MS = 2500;
const PAIR_KEEP_MS = 4500;
const MAX_EVENTS_PER_BATCH = 100;
const MAX_PAIRS = 400;
const STALE_MS = 6 * 60 * 60 * 1000;

const matches = new Map();

function hexUtf8(value) {
  return '0x' + Buffer.from(String(value), 'utf8').toString('hex');
}

function clampInt(value, min, max) {
  const number = Math.round(Number(value));
  if (!Number.isFinite(number)) return 0;
  return Math.max(min, Math.min(max, number));
}

/** Reads the on-chain MatchStatus for a paid match (roster order, clocks). */
async function fetchChainMatch(network, id) {
  const rpc = CHAINS[network];
  if (!rpc) return null;
  const url = rpc.replace(/\/$/, '') + '/abci_query?path=' + encodeURIComponent('"vm/qrender"')
    + '&data=' + encodeURIComponent(hexUtf8(REWARD_REALM + ':' + id));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) return null;
    const body = await response.json();
    const responseBase = body && body.result && body.result.response;
    const base = responseBase && (responseBase.ResponseBase || responseBase);
    if (!base || base.Error || !base.Data) return null;
    const parts = Buffer.from(base.Data, 'base64').toString('utf8').split('|');
    if (parts.length < 12) return null;
    return {
      host: String(parts[0] || '').toLowerCase(),
      map: parts[1],
      minimum: Number(parts[2]),
      joinUntil: Number(parts[3]),
      starts: Number(parts[4]),
      voteUntil: Number(parts[5]),
      boost: Number(parts[6]),
      closed: parts[7] === '1',
      roster: String(parts[8] || '').split(',').filter(Boolean).map((a) => a.toLowerCase()),
      result: parts[9] || '',
      proposal: parts[10] || '',
      public: parts[11] === 'true',
      entry: Number(parts[12] || 0),
      prizePool: parts[13] !== undefined ? Number(parts[13]) : null,
      round: Number(parts[14] || 0) || 60,
    };
  } catch (error) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function newMatch(id) {
  return {
    id,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    network: '',
    roster: [],
    byPlayer: new Map(),
    byWallet: new Map(),
    pairs: [],
    table: '',
    locked: false,
    endedAt: 0,
    version: 0,
    events: 0,
    chain: null,
  };
}

function seatByKey(match, key) {
  for (const seat of match.roster) if (seat.key === key) return seat;
  return null;
}

function findSeat(match, playerId, wallet) {
  const walletKey = String(wallet || '').toLowerCase();
  if (walletKey && match.byWallet.has(walletKey)) return match.byWallet.get(walletKey);
  const playerKey = String(playerId || '');
  if (playerKey && match.byPlayer.has(playerKey)) return match.byPlayer.get(playerKey);
  return null;
}

function addSeat(match, wallet, playerId, name, host) {
  const walletKey = String(wallet || '').toLowerCase();
  const key = walletKey || ('p:' + String(playerId || ''));
  let seat = seatByKey(match, key);
  if (!seat) {
    seat = { key, wallet: walletKey, playerId: String(playerId || ''), name: '', host: false, hp: 100, alive: true, kills: 0, deaths: 0, respawns: 0, joinedAt: Date.now() };
    match.roster.push(seat);
  }
  if (playerId) { seat.playerId = String(playerId); match.byPlayer.set(seat.playerId, seat); }
  if (walletKey) { seat.wallet = walletKey; match.byWallet.set(walletKey, seat); }
  if (name) seat.name = String(name).slice(0, 24);
  if (host) seat.host = true;
  return seat;
}

function seedFromChain(match, chain) {
  if (!chain || !Array.isArray(chain.roster)) return;
  for (const wallet of chain.roster) {
    const seat = addSeat(match, wallet, '', '', wallet === chain.host);
    seat.host = wallet === chain.host;
  }
}

function computeTable(match) {
  return match.roster.map((seat) => seat.kills + ':' + seat.deaths).join(',');
}

function serialize(match) {
  return {
    id: match.id,
    network: match.network,
    locked: match.locked,
    table: match.table || computeTable(match),
    version: match.version,
    updatedAt: match.updatedAt,
    roster: match.roster.map((seat) => ({
      key: seat.key,
      wallet: seat.wallet,
      playerId: seat.playerId,
      name: seat.name,
      host: seat.host,
      kills: seat.kills,
      deaths: seat.deaths,
      hp: seat.hp,
      alive: seat.alive,
      respawns: seat.respawns,
    })),
    chain: match.chain ? { closed: match.chain.closed, starts: match.chain.starts, round: match.chain.round } : null,
  };
}

function prune() {
  const now = Date.now();
  for (const [id, match] of matches) {
    if (now - match.updatedAt > STALE_MS) matches.delete(id);
  }
}

async function join(payload) {
  prune();
  const id = String(payload.matchId || '').toLowerCase();
  if (!/^[a-z0-9]{5,12}$/.test(id)) return { error: 'invalid match id' };
  let match = matches.get(id);
  if (!match) { match = newMatch(id); matches.set(id, match); }

  const network = CHAINS[payload.network] ? payload.network : '';
  if (!match.network && network) match.network = network;

  // First contact for a paid match: seat the roster from chain order so the
  // table always lines up with the roster the realm will expect.
  if (!match.chain && !match.locked && match.network && match.roster.length === 0) {
    match.chain = await fetchChainMatch(match.network, id);
    if (match.chain) seedFromChain(match, match.chain);
  }

  const wallet = String(payload.wallet || '').toLowerCase();
  const playerId = String(payload.playerId || '');
  let seat = findSeat(match, playerId, wallet);
  if (match.chain && match.chain.roster.length > 0) {
    // Paid match with a known roster: only seated wallets may join.
    if (!wallet || !match.chain.roster.includes(wallet)) return { error: 'wallet is not seated in this match' };
    if (!seat) seat = addSeat(match, wallet, playerId, payload.name, wallet === match.chain.host);
  } else if (!seat) {
    if (!wallet && !playerId) return { error: 'playerId or wallet required' };
    seat = addSeat(match, wallet, playerId, payload.name, !!payload.host || match.roster.length === 0);
  }
  if (playerId) match.byPlayer.set(playerId, seat);
  if (wallet) match.byWallet.set(wallet, seat);
  if (payload.name) seat.name = String(payload.name).slice(0, 24);
  if (payload.host) seat.host = true;
  match.version++;
  match.updatedAt = Date.now();
  return { ok: true, state: serialize(match) };
}

function applyDamage(match, fromKey, toKey, damage, now) {
  const attacker = seatByKey(match, fromKey);
  const victim = seatByKey(match, toKey);
  if (!attacker || !victim || attacker === victim || !victim.alive) return;
  victim.hp -= damage;
  if (victim.hp <= 0) {
    victim.hp = 0;
    victim.alive = false;
    victim.deaths++;
    attacker.kills++;
    victim.lastKillBy = attacker.key;
    victim.lastKillAt = now;
  }
}

/** Pairs hit/hurt reports in either arrival order and applies matched damage. */
function resolvePairs(match, now) {
  const pairs = match.pairs;
  for (let i = 0; i < pairs.length; i++) {
    const first = pairs[i];
    if (first.used) continue;
    for (let j = i + 1; j < pairs.length; j++) {
      const second = pairs[j];
      if (second.used || second.kind === first.kind) continue;
      if (first.from !== second.from || first.to !== second.to) continue;
      if (first.damage !== second.damage) continue;
      if (Math.abs(first.at - second.at) > PAIR_WINDOW_MS) continue;
      first.used = true;
      second.used = true;
      applyDamage(match, first.from, first.to, first.damage, now);
      break;
    }
  }
  match.pairs = pairs.filter((pair) => !pair.used && now - pair.at < PAIR_KEEP_MS);
  if (match.pairs.length > MAX_PAIRS) match.pairs.splice(0, match.pairs.length - MAX_PAIRS);
}

function applyEvents(payload) {
  const id = String(payload.matchId || '').toLowerCase();
  const match = matches.get(id);
  if (!match) return { error: 'match not found' };
  const seat = findSeat(match, payload.playerId, payload.wallet);
  if (!seat) return { error: 'player is not seated in this match' };
  if (match.locked) return { ok: true, state: serialize(match) };

  const events = Array.isArray(payload.events) ? payload.events.slice(0, MAX_EVENTS_PER_BATCH) : [];
  const now = Date.now();
  for (const event of events) {
    if (!event || typeof event !== 'object') continue;
    if (event.type === 'hit') {
      if (!seat.alive) continue;
      const target = findSeat(match, event.targetId, event.targetId);
      const damage = clampInt(event.damage, 1, 300);
      if (!target || target === seat || !target.alive || !damage) continue;
      match.pairs.push({ kind: 'hit', from: seat.key, to: target.key, damage, at: now });
    } else if (event.type === 'hurt') {
      if (!seat.alive) continue;
      const attacker = findSeat(match, event.attackerId, event.attackerId);
      const damage = clampInt(event.damage, 1, 300);
      if (!attacker || attacker === seat || !damage) continue;
      match.pairs.push({ kind: 'hurt', from: attacker.key, to: seat.key, damage, at: now });
    } else if (event.type === 'respawn') {
      seat.alive = true;
      seat.hp = 100;
      seat.respawns++;
    } else if (event.type === 'death') {
      if (!seat.alive) continue;
      seat.alive = false;
      seat.hp = 0;
      seat.deaths++;
      const attacker = findSeat(match, event.attackerId, event.attackerId);
      if (attacker && attacker !== seat) attacker.kills++;
    } else if (event.type === 'end') {
      match.locked = true;
      match.endedAt = now;
      match.table = computeTable(match);
    }
  }
  resolvePairs(match, now);
  match.events += events.length;
  match.version++;
  match.updatedAt = now;
  if (match.locked) match.table = computeTable(match);
  return { ok: true, state: serialize(match) };
}

function getMatch(id) {
  const match = matches.get(String(id || '').toLowerCase());
  return match ? serialize(match) : null;
}

module.exports = { join, applyEvents, getMatch, count: () => matches.size };
