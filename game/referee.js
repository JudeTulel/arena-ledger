// Server match referee client.
//
// Gameplay stays peer-to-peer, but every shot and every hit is also reported
// to the referee on the relay. The referee pairs the shooter's report with the
// victim's acknowledgement and keeps the authoritative kills:deaths table in
// roster order. Settlement uses that table instead of the peers' own counters.
//
// Nothing here blocks rendering: events are queued and flushed every ~220 ms,
// and the referee snapshot is polled while a match is active.

const REFEREE_BASE = 'https://84-12-107-131.sslip.io/referee';
const FLUSH_MS = 220;
const POLL_MS = 1500;
const MAX_QUEUE = 200;

export function createReferee() {
  let matchId = '';
  let me = { playerId: '', wallet: '', name: '', network: '', host: false };
  let players = [];
  let table = '';
  let locked = false;
  let queue = [];
  let flushing = false;
  let flushTimer = null;
  let pollTimer = null;
  let generation = 0;
  const listeners = new Set();

  function snapshot() {
    return { matchId, table, locked, players: players.slice(), me: me.playerId };
  }

  function emit() {
    const info = snapshot();
    listeners.forEach((listener) => {
      try { listener(info); } catch (error) { /* listener failures must not break reporting */ }
    });
  }

  function adopt(state) {
    if (!state || typeof state !== 'object') return;
    if (Array.isArray(state.roster)) players = state.roster;
    if (typeof state.table === 'string') table = state.table;
    locked = !!state.locked;
    emit();
  }

  function post(path, body) {
    return fetch(REFEREE_BASE + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }).then((response) => (response.ok ? response.json() : null)).catch(() => null);
  }

  async function poll() {
    if (!matchId) return;
    const generationAtCall = generation;
    try {
      const response = await fetch(REFEREE_BASE + '/match/' + encodeURIComponent(matchId), { cache: 'no-store' });
      if (!response.ok || generation !== generationAtCall) return;
      adopt(await response.json());
    } catch (error) { /* referee offline: keep the last snapshot */ }
  }

  async function flush() {
    if (flushing || !matchId || queue.length === 0) return;
    flushing = true;
    const generationAtCall = generation;
    const events = queue.splice(0, 100);
    const out = await post('/events', { matchId, playerId: me.playerId, wallet: me.wallet, events });
    if (out && out.state && generation === generationAtCall) adopt(out.state);
    flushing = false;
    if (queue.length && generation === generationAtCall) {
      // More arrived while this batch was in flight; send them right away.
      setTimeout(() => { flush(); }, 0);
    }
  }

  function push(event) {
    if (!matchId) return;
    queue.push(Object.assign({ at: Date.now() }, event));
    if (queue.length > MAX_QUEUE) queue.splice(0, queue.length - MAX_QUEUE);
  }

  function startTimers() {
    if (!flushTimer) flushTimer = setInterval(() => { if (queue.length) flush(); }, FLUSH_MS);
    if (!pollTimer) pollTimer = setInterval(() => { poll(); }, POLL_MS);
  }

  function stop() {
    generation++;
    clearInterval(flushTimer);
    clearInterval(pollTimer);
    flushTimer = null;
    pollTimer = null;
    matchId = '';
    queue = [];
    flushing = false;
    players = [];
    table = '';
    locked = false;
    me = { playerId: '', wallet: '', name: '', network: '', host: false };
  }

  async function join(id, info = {}) {
    stop();
    matchId = String(id || '').toLowerCase();
    if (!matchId) return;
    me = {
      playerId: String(info.playerId || ''),
      wallet: String(info.wallet || '').toLowerCase(),
      name: String(info.name || ''),
      network: String(info.network || ''),
      host: !!info.host,
    };
    const generationAtCall = generation;
    const out = await post('/join', { matchId, playerId: me.playerId, wallet: me.wallet, name: me.name, network: me.network, host: me.host });
    if (out && out.state && generation === generationAtCall) adopt(out.state);
    if (generation === generationAtCall) startTimers();
  }

  async function finish() {
    if (!matchId) return null;
    push({ type: 'end' });
    await flush();
    await poll();
    return snapshot();
  }

  return {
    join,
    stop,
    finish,
    poll,
    flush,
    sendHit(targetId, damage, weapon) {
      push({ type: 'hit', targetId: String(targetId || ''), damage: Math.round(Number(damage) || 0), weapon: String(weapon || '') });
    },
    sendHurt(attackerId, damage, weapon) {
      push({ type: 'hurt', attackerId: String(attackerId || ''), damage: Math.round(Number(damage) || 0), weapon: String(weapon || '') });
    },
    sendRespawn() { push({ type: 'respawn' }); },
    sendDeath(attackerId) { push({ type: 'death', attackerId: attackerId ? String(attackerId) : '' }); },
    onState(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    table: () => table,
    players: () => players.slice(),
    locked: () => locked,
    active: () => !!matchId,
    id: () => matchId,
    snapshot,
  };
}
