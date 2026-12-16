// Set this to the path of the deployed and funded Onyx arena_rewards realm.
// An empty value keeps the existing demo paths available.
const REWARDS_REALM = document.querySelector('meta[name="arena:rewards-realm"]').content.trim();
const LEGACY_ENTRY = 2000;
const PUBLIC_ENTRY = 2_000_000;
const MAX_ENTRY = 1_000_000_000_000;
const $ = (id) => document.getElementById(id);
const el = (id) => document.getElementById(id);
  // How many arguments the deployed OpenPaid takes: 4 before per-room rounds.
  const OPENPAID_ARGS = Number(document.querySelector('meta[name="arena:openpaid-args"]')?.content || 4) || 4;
const validCode = (code) => /^[a-z0-9]{12}$/.test(code);
const now = () => Math.floor(Date.now() / 1000);
const formatGnot = (ugnot) => (ugnot / 1e6).toFixed(6);

function entryPrice(value) {
  const decimal = /^(\d{1,7})(?:\.(\d{1,6}))?$|^\.(\d{1,6})$/.exec(value.trim());
  const amount = decimal
    ? Number(decimal[1] || 0) * 1e6 + Number((decimal[2] || decimal[3] || '').padEnd(6, '0'))
    : 0;
  if (amount < 1 || amount > MAX_ENTRY) {
    throw new Error('Enter a price from 0.000001 to 1,000,000 GNOT with up to six decimal places.');
  }
  return amount;
}

export function createRewards({ connectWallet, selectedMap, selectedMinimum, play }) {
  const dialog = $('rewards-dialog');
  const input = $('rewards-id');
  const reports = new Map();
  let match = null;
  let ballot = null;
  let pendingOpen = '';
  let busy = false;
  let refreshTimer = null;

  function status(message) {
    $('rewards-status').textContent = message;
  }

  function code() {
    const value = input.value.trim().toLowerCase();
    if (!validCode(value)) throw new Error('Enter a 12-character Onyx match code.');
    return value;
  }

  async function read(view) {
    if (!REWARDS_REALM) throw new Error('An Onyx rewards realm has to be deployed and configured first.');
    return window.ArenaWallet.readRewardView(REWARDS_REALM, view);
  }

  async function address() {
    const wallet = window.ArenaWallet;
    const account = wallet.getAddress();
    if (!account || !(await wallet.verifyConnectedAddress(account))) {
      throw new Error('Connect the wallet you want to use on Onyx Testnet.');
    }
    return account;
  }

  async function transaction(name, args = [], payment = '') {
    if (!REWARDS_REALM) throw new Error('An Onyx rewards realm has to be deployed and configured first.');
    await address();
    const result = await window.ArenaWallet.callRealm(name, args, payment, REWARDS_REALM);
    if (!result.ok) throw new Error(result.error);
    status(result.message);
    return result;
  }

  /** Waits for a chain write to become visible, since Adena may only broadcast. */
  async function awaitChain(check, tries = 8, delay = 1200) {
    for (let attempt = 0; attempt < tries; attempt++) {
      try {
        const value = await check();
        if (value) return value;
      } catch (error) { /* not visible yet */ }
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
    return null;
  }

  async function load(id) {
    const fields = (await read(id)).split('|');
    if (fields.length < 12 || fields.length > 15) throw new Error('Onyx match not found.');
    const [host, map, minimum, joinUntil, starts, voteUntil, boost, closed, addresses, result, proposal, publicRoom, price = String(LEGACY_ENTRY), basePool, roundField] = fields;
    const entry = Number(price);
    if (!Number.isSafeInteger(entry) || entry < 1 || entry > MAX_ENTRY) throw new Error('Invalid Onyx entry price.');
    const roster = addresses.split(',');
    // Older realms took a 40% share from every room and omitted the base pool.
    const prizePool = basePool === undefined ? roster.length * (entry - Math.floor(entry * 40 / 100)) : Number(basePool);
    if (!Number.isSafeInteger(prizePool) || prizePool < 0 || prizePool > roster.length * entry) throw new Error('Invalid Onyx prize pool.');
    // Realms older than the per-room round length omitted the last field.
    const round = Number(roundField) > 0 ? Number(roundField) : 60;
    match = { id, host, map, minimum: Number(minimum), joinUntil: Number(joinUntil), starts: Number(starts),
      voteUntil: Number(voteUntil), boost: Number(boost), closed: closed === '1', roster, result, proposal, publicRoom: publicRoom === 'true', entry, prizePool, round };
    if (pendingOpen === id) pendingOpen = '';
    return match;
  }

  function localTable() {
    const scores = reports.get(match.id);
    if (!scores || !match.roster.every((account) => scores.has(account))) return '';
    return match.roster.map((account) => scores.get(account)).join(',');
  }

  function scoreTable() {
    return match.result || match.proposal || localTable();
  }

  function renderTable(table) {
    const output = $('rewards-results');
    output.replaceChildren();
    if (!table) return;
    const scores = table.split(',').map((row) => row.split(':').map(Number));
    const order = match.roster.map((account, index) => ({account, index, kills: scores[index][0], deaths: scores[index][1]}))
      .sort((a, b) => b.kills - a.kills || a.index - b.index);
    const pool = match.prizePool + match.boost;
    const second = Math.floor(pool * 30 / 100);
    const third = Math.floor(pool * 10 / 100);
    const payouts = [pool - second - third, second, third];
    const element = document.createElement('table');
    element.innerHTML = '<thead><tr><th>Rank</th><th>Wallet</th><th>Kills</th><th>Deaths</th><th>Payout (GNOT)</th></tr></thead>';
    const body = element.createTBody();
    order.forEach(({ account, kills, deaths }, rank) => {
      const row = body.insertRow();
      [rank + 1, account, kills, deaths, formatGnot(payouts[rank] || 0)]
        .forEach((value) => { row.insertCell().textContent = value; });
    });
    output.appendChild(element);
  }

  function render() {
    const selected = input.value.trim().toLowerCase();
    const awaitingOpen = pendingOpen && selected === pendingOpen;
    if (el('rewards-public')) el('rewards-public').disabled = !REWARDS_REALM || !!awaitingOpen;
    if (!match || selected !== match.id) {
      for (const id of ['rewards-join', 'rewards-play', 'rewards-vote', 'rewards-dispute', 'rewards-expire']) {
        if (el(id)) el(id).disabled = true;
      }
      el('rewards-join').textContent = 'JOIN';
      el('rewards-results').replaceChildren();
      return;
    }
    const account = window.ArenaWallet.getAddress();
    const seated = match.roster.includes(account);
    const time = now();
    const table = scoreTable();
    const ended = match.starts && time >= match.starts + 60;
    const deadline = match.starts ? match.voteUntil : match.joinUntil;
    el('rewards-join').textContent = seated ? `SEATED · ${formatGnot(match.entry)} GNOT` : `JOIN · ${formatGnot(match.entry)} GNOT`;
    el('rewards-join').disabled = seated || match.closed || !!match.starts || time >= deadline;
    el('rewards-play').disabled = !seated || match.closed || !match.starts || ended;
    const voted = ballot?.id === match.id && ballot.account === account && !!ballot.value;
    const canVote = seated && ended && !match.closed && time < deadline && !voted;
    $('rewards-vote').disabled = !canVote || !table;
    $('rewards-dispute').disabled = !canVote;
    $('rewards-expire').disabled = match.closed || time < deadline;
    renderTable(table);
  }

  async function refresh() {
    const id = code();
    await load(id);
    if (input.value.trim().toLowerCase() !== id) return;
    const account = window.ArenaWallet.getAddress();
    if (account && match.roster.includes(account) && match.starts && !match.closed && now() >= match.starts + 60) {
      ballot = { id: match.id, account, value: await read(`ballot/${match.id}/${account}`) };
    }
    render();
    const needed = Math.floor(match.roster.length / 2) + 1;
    const table = scoreTable();
    if (match.closed) {
      status(match.result ? 'Result settled. Winners can claim GNOT.' : 'Match expired. Entrants can claim refunds.');
    } else if (!match.starts) {
      status(`${match.roster.length} seated · minimum ${match.minimum}. Share match code ${match.id}.`);
    } else if (now() < match.starts + 60) {
      status('Roster locked. Enter the arena to play.');
    } else if (now() >= match.voteUntil) {
      status('Approval window expired. Close this match to release refunds.');
    } else if (table) {
      const count = await read(`votes/${match.id}/${table}`);
      const vote = ballot?.id === id && ballot.account === account ? ballot.value : '';
      const own = vote === 'disputed' ? ' You disputed the result.'
        : vote ? ' Your vote is recorded.' : ' Approve in Adena if the table agrees with your match record.';
      const bonus = match.boost > 0 ? ` · ${formatGnot(match.boost)} GNOT boost` : '';
      status(`${count} of ${needed} approvals${bonus}.${own}`);
    } else {
      status(`Waiting for the result table. ${needed} wallet approvals are required.`);
    }
  }

  function bind(id, action) {
    $(id).addEventListener('click', async () => {
      if (busy) return;
      busy = true;
      $(id).disabled = true;
      try { await action(); }
      catch (error) { status(error.message || String(error)); }
      finally { busy = false; $(id).disabled = false; render(); }
    });
  }

  async function quickPlay() {
    const existing = await read('public');
    if (existing) {
      const lobby = await load(existing);
      input.value = existing;
      if (lobby.entry === PUBLIC_ENTRY && !lobby.roster.includes(await address())) {
        if (!(await transaction('JoinMatch', [existing], `${lobby.entry}ugnot`)).confirmed) return;
      }
      await refresh();
      return;
    }
    const entry = PUBLIC_ENTRY;
    const id = Array.from(crypto.getRandomValues(new Uint8Array(6)), (value) => value.toString(16).padStart(2, '0')).join('');
    await transaction('Open', [id, selectedMap(), '3', 'true'], `${entry}ugnot`);
    input.value = id;
    await refresh();
  }

  function record(id, account, kills, deaths) {
    if (!validCode(id) || ![kills, deaths].every((stat) => Number.isInteger(stat) && stat >= 0 && stat <= 999)) return;
    if (!reports.has(id)) reports.set(id, new Map());
    reports.get(id).set(account, `${kills}:${deaths}`);
    if (dialog.open && match?.id === id && !busy) render();
  }

  function open(id = '') {
    if (id) input.value = id;
    if (!dialog.open) dialog.showModal();
    render();
    if (!REWARDS_REALM) status('Onyx reward play is awaiting realm deployment.');
    else if (input.value) refresh().catch((error) => status(error.message));
    if (REWARDS_REALM && !refreshTimer) refreshTimer = setInterval(async () => {
      const id = input.value.trim().toLowerCase();
      if (busy || (match?.id !== id && pendingOpen !== id) || !validCode(id)) return;
      busy = true;
      try { await refresh(); }
      catch (error) {
        if (pendingOpen !== id || error.message !== 'Onyx match not found.') status(error.message);
      }
      finally { busy = false; }
    }, 4000);
  }

  dialog.addEventListener('close', () => {
    clearInterval(refreshTimer);
    refreshTimer = null;
  });
  input.addEventListener('input', render);
  bind('rewards-open-btn', () => open());
  bind('rewards-wallet', async () => {
    await connectWallet();
    const account = await address();
    const claimable = REWARDS_REALM ? Number(await read('claim/' + account)) : 0;
    status(`Connected · ${account} · Claimable ${(claimable / 1e6).toFixed(6)} GNOT`);
  });
  bind('rewards-public', quickPlay);
  let autoload = null;
  input.addEventListener('input', () => {
    render();
    clearTimeout(autoload);
    const value = input.value.trim().toLowerCase();
    if (!validCode(value)) return;
    autoload = setTimeout(() => { refresh().catch((error) => status(error.message || String(error))); }, 350);
  });
  bind('rewards-join', async () => {
    const id = code();
    if (match?.id !== id) throw new Error('Open this match to see its entry price.');
    await transaction('JoinMatch', [id], `${match.entry}ugnot`);
    await refresh();
  });
  bind('rewards-play', async () => {
    await load(code());
    const account = await address();
    if (!match.roster.includes(account) || match.closed || !match.starts || now() >= match.starts + 60) {
      throw new Error('This wallet does not have a seat in an active round.');
    }
    dialog.close();
    await play({...match, account});
  });
  bind('rewards-vote', async () => {
    const id = code();
    if (match?.id !== id) throw new Error('Open this match before approving.');
    const approved = scoreTable();
    if (!approved) throw new Error('There is no complete result table to approve.');
    const observed = localTable();
    if (observed && observed !== approved) {
      throw new Error('This proposal differs from the table observed in your room. Do not approve it.');
    }
    if ((await transaction('Vote', [id, approved])).confirmed) await refresh();
  });
  bind('rewards-dispute', async () => { if ((await transaction('Dispute', [code()])).confirmed) await refresh(); });
  bind('rewards-expire', async () => { if ((await transaction('Expire', [code()])).confirmed) await refresh(); });
  bind('rewards-claim', async () => {
    const account = await address();
    if (Number(await read('claim/' + account)) <= 0) throw new Error('This wallet has no prize or refund available.');
    await transaction('ClaimRewards');
  });

  /* ----------------------------- settlement view --------------------------- */

  const callsigns = new Map();
  const settlement = { timer: null, ticker: null, deadline: 0, id: '', onDone: null, busy: false, closing: false };

  function settlementEl(id) { return document.getElementById(id); }

  function rememberCallsign(account, name) {
    const key = String(account || '').toLowerCase();
    const label = String(name || '').trim();
    if (!key || !label) return;
    callsigns.set(key, label.slice(0, 18));
  }

  function shortAddress(account) {
    const value = String(account || '');
    return value.length > 12 ? `${value.slice(0, 6)}…${value.slice(-4)}` : value;
  }

  function prizeSplit(pool) {
    const second = Math.floor(pool * 30 / 100);
    const third = Math.floor(pool * 10 / 100);
    return [pool - second - third, second, third];
  }

  function settlementRows(list, table, ballots, account) {
    const scores = new Map();
    if (table) {
      table.split(',').forEach((row, index) => {
        const [kills, deaths] = row.split(':').map(Number);
        if (list.roster[index]) scores.set(list.roster[index], { kills, deaths });
      });
    }
    const pool = (list.prizePool || 0) + (list.boost || 0);
    const payouts = prizeSplit(pool);
    const ranked = list.roster.map((wallet, index) => {
      const score = scores.get(wallet);
      return { wallet, index, kills: score ? score.kills : null, deaths: score ? score.deaths : null };
    }).sort((a, b) => (b.kills ?? -1) - (a.kills ?? -1) || a.index - b.index);
    const me = String(account || '').toLowerCase();
    return {
      pool,
      rows: ranked.map((entry, rank) => ({
        ...entry,
        rank,
        payout: payouts[rank] || 0,
        signature: ballots.get(String(entry.wallet).toLowerCase()) || '',
        you: String(entry.wallet).toLowerCase() === me,
        callsign: callsigns.get(String(entry.wallet).toLowerCase()) || '',
      })),
    };
  }

  function closeSettlement(returnToLobby = false) {
    clearTimeout(settlement.timer);
    clearInterval(settlement.timer);
    clearInterval(settlement.ticker);
    settlement.timer = null;
    settlement.ticker = null;
    settlement.closing = false;
    settlementEl('settlement-overlay').classList.add('hidden');
    settlement.id = '';
    const done = settlement.onDone;
    settlement.onDone = null;
    if (returnToLobby && done) done();
  }

  function drawSettlement(list, ballots, account) {
    const { rows, pool } = settlementRows(list, scoreTable() || localTable(), ballots, account);
    const body = settlementEl('settlement-table').querySelector('tbody');
    body.replaceChildren();
    let signed = 0;
    let disputed = 0;
    const waiting = [];
    rows.forEach((row) => {
      const tr = body.insertRow();
      if (row.you) tr.className = 'you';
      const who = tr.insertCell();
      const name = document.createElement('span');
      name.className = 'callsign';
      name.textContent = row.callsign || shortAddress(row.wallet);
      const wallet = document.createElement('span');
      wallet.className = 'wallet';
      wallet.textContent = shortAddress(row.wallet);
      who.append(name, wallet);
      tr.insertCell().textContent = row.kills === null ? '—' : row.kills;
      tr.insertCell().textContent = row.deaths === null ? '—' : row.deaths;
      tr.insertCell().textContent = row.kills === null || row.deaths === null
        ? '—' : (row.kills / Math.max(1, row.deaths)).toFixed(2);
      const pay = tr.insertCell();
      pay.className = 'payout';
      pay.textContent = formatGnot(row.payout);
      const sig = tr.insertCell();
      const chip = document.createElement('span');
      const state = row.signature === 'disputed' ? 'disputed' : row.signature ? 'signed' : 'waiting';
      chip.className = `sig ${state}`;
      chip.textContent = state === 'signed' ? 'SIGNED' : state === 'disputed' ? 'DISPUTED' : 'WAITING';
      sig.append(chip);
      if (state === 'signed') signed += 1;
      else if (state === 'disputed') disputed += 1;
      else waiting.push(row.callsign || shortAddress(row.wallet));
    });
    const needed = Math.floor(rows.length / 2) + 1;
    settlementEl('settlement-meta').textContent =
      `Match ${list.id} · ${formatGnot(pool)} GNOT pool · ${formatGnot(list.entry)} GNOT entry`;
    const waitLabel = waiting.length ? ` · waiting on ${waiting.slice(0, 3).join(', ')}${waiting.length > 3 ? '…' : ''}` : '';
    settlementEl('settlement-status').textContent = list.closed
      ? (list.result ? 'Result settled on Onyx. Winners can claim.' : 'Match expired. Entrants can claim refunds.')
      : `${signed} of ${needed} signatures${disputed ? ` · ${disputed} disputed` : ''}${waitLabel}`;
    const mine = ballots.get(String(account || '').toLowerCase()) || '';
    const approve = settlementEl('settlement-approve');
    approve.disabled = list.closed || !!mine || !scoreTable();
    approve.textContent = mine === 'disputed' ? 'You disputed' : mine ? 'Signed ✓' : 'Approve result';
    settlementEl('settlement-dispute').disabled = list.closed || !!mine;
    settlementEl('settlement-claim').classList.toggle('hidden', !list.closed);
    renderTable(scoreTable() || localTable());
    return rows;
  }

  async function readBallots(id) {
    const ballots = new Map();
    try {
      const raw = await read('signers/' + id);
      if (raw) {
        for (const entry of raw.split(';')) {
          const cut = entry.lastIndexOf('=');
          if (cut > 0) ballots.set(entry.slice(0, cut).toLowerCase(), entry.slice(cut + 1));
        }
        return ballots;
      }
    } catch (error) { /* realm without the signers view */ }
    for (const wallet of (match?.roster || [])) {
      try { ballots.set(String(wallet).toLowerCase(), await read(`ballot/${id}/${wallet}`)); }
      catch (error) { /* skip this wallet */ }
    }
    return ballots;
  }

  async function refreshSettlement() {
    if (!settlement.id || settlement.busy) return;
    settlement.busy = true;
    try {
      const list = await load(settlement.id);
      const account = window.ArenaWallet.getAddress();
      if (account) rememberCallsign(account, window.ArenaGame?.state?.callsign);
      const rows = drawSettlement(list, await readBallots(settlement.id), account);
      const allVoted = rows.length > 0 && rows.every((row) => !!row.signature);
      if (!settlement.closing && (allVoted || list.closed)) {
        // Everyone has signed (or a majority already settled it): nothing left to wait for.
        settlement.closing = true;
        clearInterval(settlement.timer);
        settlement.timer = setTimeout(() => {
          settlement.closing = false;
          closeSettlement(true);
        }, 1400);
      }
    } catch (error) {
      settlementEl('settlement-status').textContent = error.message || String(error);
    } finally {
      settlement.busy = false;
    }
  }

  function startSettlementClock(seconds) {
    settlement.deadline = Date.now() + seconds * 1000;
    const label = settlementEl('settlement-countdown');
    const bar = settlementEl('settlement-progress');
    clearInterval(settlement.ticker);
    const tick = () => {
      const left = Math.max(0, settlement.deadline - Date.now());
      label.textContent = String(Math.ceil(left / 1000));
      bar.style.transform = `scaleX(${(left / (seconds * 1000)).toFixed(3)})`;
      if (left <= 0) closeSettlement(true);
    };
    tick();
    settlement.ticker = setInterval(tick, 200);
  }

  async function openSettlement(id, options = {}) {
    if (!REWARDS_REALM) return false;
    settlement.id = String(id || '').toLowerCase();
    settlement.onDone = options.onDone || null;
    settlementEl('settlement-overlay').classList.remove('hidden');
    settlementEl('settlement-status').textContent = 'Loading match result…';
    startSettlementClock(options.seconds || 90);
    await refreshSettlement();
    clearInterval(settlement.timer);
    settlement.timer = setInterval(() => refreshSettlement(), 2000);
    return true;
  }

  (function bindSettlement() {
    const run = (button, action) => {
      settlementEl(button).addEventListener('click', async () => {
        try { await action(); await refreshSettlement(); }
        catch (error) { settlementEl('settlement-status').textContent = error.message || String(error); }
      });
    };
    run('settlement-approve', async () => {
      const approved = scoreTable() || localTable();
      if (!approved) throw new Error('No complete result table to approve yet.');
      await transaction('Vote', [settlement.id, approved]);
    });
    run('settlement-dispute', async () => { await transaction('Dispute', [settlement.id]); });
    run('settlement-claim', async () => {
      const account = await address();
      if (Number(await read('claim/' + account)) <= 0) throw new Error('Nothing to claim for this wallet.');
      await transaction('ClaimRewards');
    });
    settlementEl('settlement-lobby').addEventListener('click', () => closeSettlement(true));
  }());

  /** Opens a paid private room on Onyx and returns true once it is confirmed. */
  async function openPaidRoom({ id, map, minimum, entry, round = 120 }) {
    try {
      const account = await address();
          // The realm on Onyx predates the per-room round and takes four
      // arguments. Set <meta name="arena:openpaid-args" content="5"> once a
      // realm with the round parameter is deployed.
      const args = [id, map, String(minimum), String(entry)];
      if (OPENPAID_ARGS >= 5) args.push(String(round));
      const result = await transaction('OpenPaid', args, `${entry}ugnot`);
      if (result.confirmed) return true;
      // Broadcast without a receipt is normal for Adena; wait for the match.
      const live = await awaitChain(async () => {
        const info = await load(id);
        return String(info.host).toLowerCase() === String(account).toLowerCase() && !info.closed ? info : null;
      });
      if (live) return true;
      throw new Error('OpenPaid submitted but the room is not visible yet. Open it from ONYX MATCHES in a moment.');
    } catch (error) {
      // Retrying a room that already reached the chain is not a failure: if the
      // caller already hosts this id, treat it as open and continue.
      try {
        const existing = await load(id);
        const account = window.ArenaWallet.getAddress();
        if (existing && String(existing.host).toLowerCase() === String(account).toLowerCase() && !existing.closed) return true;
      } catch (lookup) { /* not on chain: fall through to the original error */ }
      throw error;
    }
  }

  /** Reads a match without rendering: entry, roster and clock. */
  async function matchInfo(id) {
    const info = await load(String(id || '').toLowerCase());
    return { id: info.id, host: info.host || info.roster[0], entry: info.entry, roster: info.roster, starts: info.starts, closed: info.closed, minimum: info.minimum, round: info.round };
  }

  /** Pays the caller's seat in an existing paid match. */
  async function joinMatch(id, entry) {
    const account = await address();
    const key = String(id || '').toLowerCase();
    const result = await transaction('JoinMatch', [key], `${Number(entry) || 0}ugnot`);
    if (result.confirmed) return matchInfo(key);
    const seated = await awaitChain(async () => {
      const info = await load(key);
      return info.roster.some((wallet) => String(wallet).toLowerCase() === String(account).toLowerCase()) ? info : null;
    });
    return seated ? matchInfo(key) : null;
  }

  async function startRound(id) {
    const result = await transaction('Start', [String(id || '').toLowerCase()]);
    return !!result.confirmed || !!(await awaitChain(async () => {
      const info = await load(String(id || '').toLowerCase());
      return info.starts ? info : null;
    }, 6));
  }

  return {
    open,
    startRound,
    matchInfo,
    joinMatch,
    record,
    openSettlement,
    closeSettlement,
    rememberCallsign,
    openPaidRoom,
    parseEntry: (value) => entryPrice(value),
  };
}
