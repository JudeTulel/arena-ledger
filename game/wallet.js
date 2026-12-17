/*
 * Arena Ledger — Adena and Gno realm client.
 *
 * This adapter never asks for or stores private keys. All state-changing calls
 * are initiated by a player action and are approved/broadcast by Adena.
 */
(function (global) {
  'use strict';

  // The single place to edit RPC, chain and realms per network. Both
  // networks run the arena_ledger rewards realm, but their ABIs differ:
  // Onyx Testnet predates per-room rounds (OpenPaid takes 4 arguments,
  // rounds are fixed at 60 s), while Gno.land Mainnet takes a 5th round
  // argument and reports the round as the last MatchStatus field.
  var NETWORK_CONFIG = {
    current: 'onyxTestnet',
    siteName: 'Arena Ledger',
    networks: {
      onyxTestnet: {
        key: 'onyxTestnet',
        name: 'Onyx Testnet',
        networkTag: 'ONYX TESTNET',
        realmTag: 'ONYX',
        chainId: 'onyx-1',
        rpcUrl: 'https://rpc.onyx.testnets.gno.land:443',
        realmPath: 'gno.land/r/g16aehkv63k62ege7z7c7g5zc58mljklvtdkxd3u/aimledger',
        realmUrl: 'https://onyx.testnets.gno.land/r/g16aehkv63k62ege7z7c7g5zc58mljklvtdkxd3u/aimledger',
        realmVerified: true,
        rewards: {
          realmPath: 'gno.land/r/g15kxg0rv5nf5hvjf5myc4cm2pm9c5tdzgkcum76/arena_ledger',
          realmUrl: 'https://onyx.testnets.gno.land/r/g15kxg0rv5nf5hvjf5myc4cm2pm9c5tdzgkcum76/arena_ledger',
          verified: true,
          openPaidArgs: 4,
          roundSeconds: 60
        }
      },
      mainnet: {
        key: 'mainnet',
        name: 'Gno.land Mainnet',
        networkTag: 'GNO.LAND MAINNET',
        realmTag: 'MAINNET',
        chainId: 'gnoland-1',
        rpcUrl: 'https://rpc.gno.land:443',
        realmPath: 'gno.land/r/g16aehkv63k62ege7z7c7g5zc58mljklvtdkxd3u/aimledger',
        realmUrl: 'https://gno.land/r/g16aehkv63k62ege7z7c7g5zc58mljklvtdkxd3u/aimledger',
        realmVerified: false,
        rewards: {
          realmPath: 'gno.land/r/g15kxg0rv5nf5hvjf5myc4cm2pm9c5tdzgkcum76/arena_ledger',
          realmUrl: 'https://gno.land/r/g15kxg0rv5nf5hvjf5myc4cm2pm9c5tdzgkcum76/arena_ledger',
          verified: true,
          openPaidArgs: 5,
          roundSeconds: 120
        }
      }
    }
  };

  // Optional overrides for internal testing against a local node (dev/up.sh):
  //   <meta name="arena:rpc-url" content="https://<tunnel>/">
  //   <meta name="arena:chain-id" content="dev">
  // When present they pin the session to Onyx Testnet (with the local RPC)
  // so a devnet session is not accidentally switched to a public network.
  function metaValue(name) {
    var element = global.document && global.document.querySelector('meta[name="' + name + '"]');
    return element && element.content ? element.content.trim() : '';
  }
  var networkOverrides = {};
  (function initNetwork() {
    var rpc = metaValue('arena:rpc-url');
    var chain = metaValue('arena:chain-id');
    if (rpc || chain) {
      NETWORK_CONFIG.current = 'onyxTestnet';
      networkOverrides.onyxTestnet = {
        rpcUrl: rpc ? rpc.replace(/\/$/, '') : '',
        chainId: chain
      };
      return;
    }
    try {
      var saved = global.localStorage && global.localStorage.getItem('arena:network');
      if (saved && NETWORK_CONFIG.networks[saved]) NETWORK_CONFIG.current = saved;
    } catch (error) { /* storage unavailable */ }
  }());

  function isNetworkOverridden() {
    return !!networkOverrides[NETWORK_CONFIG.current];
  }

  var GAS_FEE = '1000000ugnot';
  var GAS_WANTED = 1000000000;
  var MAX_CLAIM_CREDITS = 1000;
  var CLAIM_STEP_CREDITS = 100;
  var currentAddress = null;
  var currentAccount = null;
  var currentNetwork = null;

  function selectedNetwork() {
    var key = NETWORK_CONFIG.current;
    var network = NETWORK_CONFIG.networks[key];
    if (!network) throw new Error('Unknown network key in NETWORK_CONFIG.current.');
    var override = networkOverrides[key];
    if (!override) return network;
    var merged = Object.assign({}, network);
    if (merged.rewards) merged.rewards = Object.assign({}, merged.rewards);
    if (override.rpcUrl) merged.rpcUrl = override.rpcUrl;
    if (override.chainId) merged.chainId = override.chainId;
    return merged;
  }

  /** Active paid-match realm details for the selected network. */
  function getRewardsConfig() {
    var network = selectedNetwork();
    var rewards = network.rewards || {};
    var overridden = isNetworkOverridden();
    var metaRealm = metaValue('arena:rewards-realm');
    var metaArgs = Number(metaValue('arena:openpaid-args') || 0);
    var realmPath = (overridden && metaRealm) || rewards.realmPath || metaRealm || '';
    return {
      networkKey: NETWORK_CONFIG.current,
      name: network.name,
      networkTag: network.networkTag,
      realmTag: network.realmTag,
      chainId: network.chainId,
      realmPath: realmPath,
      realmUrl: rewards.realmUrl || '',
      openPaidArgs: (overridden && metaArgs) || rewards.openPaidArgs || metaArgs || 4,
      roundSeconds: rewards.roundSeconds || 60,
      verified: rewards.verified !== false && !!realmPath
    };
  }

  function getAdena() {
    return (global && global.adena) || null;
  }

  function friendlyError(error) {
    if (error == null) return 'Unknown wallet error.';
    if (typeof error === 'string') return error;
    if (typeof error === 'object') {
      if (error.message) return String(error.message);
      if (error.description) return String(error.description);
      if (error.error) return friendlyError(error.error);
      if (error.Log) return String(error.Log);
    }
    return String(error);
  }

  function responseData(response) {
    if (!response || typeof response !== 'object') return null;
    return response.data || response.Data || null;
  }

  function assertWalletSuccess(response, methodName) {
    if (!response || typeof response !== 'object') {
      throw new Error('Adena returned no response for ' + methodName + '.');
    }
    if (response.error || response.Error) throw new Error(friendlyError(response.error || response.Error));
    if (response.code != null && Number(response.code) !== 0) {
      throw new Error(response.message || response.log || (methodName + ' failed (code ' + response.code + ').'));
    }
    if (response.status && String(response.status).toLowerCase() === 'failure') {
      throw new Error(response.message || (methodName + ' was not approved.'));
    }
    return response;
  }

  function isAlreadyConnected(response) {
    var details = typeof response === 'string'
      ? response
      : [response && response.type, response && response.message, response && response.log,
        response && friendlyError(response.error), response && friendlyError(response.Error),
        response && friendlyError(response)].join(' ');
    return /already[\s_-]+connected/i.test(details) || /ALREADY_CONNECTED/i.test(details);
  }

  function extractTxHash(response) {
    var data = responseData(response) || {};
    return data.hash || data.txHash || data.txhash || response.hash || response.txHash || response.txhash || null;
  }

  function normalizeTx(response) {
    try {
      assertWalletSuccess(response, 'Transaction');
      var data = responseData(response) || {};
      var delivery = data.deliverTx || data.deliver_tx;
      [data.checkTx || data.check_tx, delivery].forEach(function (result) {
        if (result && (result.error || result.Error)) throw new Error(friendlyError(result.error || result.Error));
        if (result && result.code != null && Number(result.code) !== 0) {
          throw new Error(result.log || result.Log || result.raw_log || ('Transaction failed (code ' + result.code + ').'));
        }
      });
      var txHash = extractTxHash(response);
      var confirmed = !!delivery && (data.height != null
        ? Number(data.height) > 0
        : delivery.code != null && Number(delivery.code) === 0);
      if (!confirmed && !txHash) throw new Error('Adena returned no transaction hash or execution receipt.');
      return { ok: true, confirmed: confirmed, txHash: txHash, raw: response };
    } catch (error) {
      return { ok: false, error: friendlyError(error), raw: response };
    }
  }

  function shorten(address) {
    if (!address || address.length < 16) return address || '';
    return address.slice(0, 9) + '…' + address.slice(-6);
  }

  function requireNetworkMatch(networkResult, accountResult) {
    var network = responseData(assertWalletSuccess(networkResult, 'GetNetwork')) || {};
    var account = responseData(assertWalletSuccess(accountResult, 'GetAccount')) || {};
    var expected = selectedNetwork();
    var foundChain = network.chainId || account.chainId;
    if (!foundChain) throw new Error('Adena did not return a chain ID. Reconnect after selecting the requested network.');
    if (foundChain !== expected.chainId || (network.chainId && account.chainId && account.chainId !== expected.chainId)) {
      currentAddress = null;
      currentAccount = null;
      currentNetwork = network;
      throw new Error('Adena is on ' + (network.networkName || foundChain) + ' (' + foundChain + '). Switch to ' + expected.name + ' (' + expected.chainId + ') in Adena, then reconnect.');
    }
    if (!account.address) throw new Error('Adena did not return an account address.');
    return { account: account, network: network };
  }

  async function hydrateAccount(adena) {
    var results = await Promise.all([adena.GetNetwork(), adena.GetAccount()]);
    var verified = requireNetworkMatch(results[0], results[1]);
    currentAddress = verified.account.address;
    currentAccount = verified.account;
    currentNetwork = verified.network;
    return {
      ok: true,
      address: currentAddress,
      shortAddress: shorten(currentAddress),
      account: currentAccount,
      network: currentNetwork,
      chainId: selectedNetwork().chainId
    };
  }

  async function restore() {
    var adena = getAdena();
    if (!adena) {
      currentAddress = null;
      currentAccount = null;
      currentNetwork = null;
      return { ok: false, address: null, reason: 'not-connected', error: 'Adena was not detected.' };
    }
    if (typeof adena.GetAccount !== 'function' || typeof adena.GetNetwork !== 'function') {
      return { ok: false, address: null, reason: 'not-connected', error: 'This Adena version is missing account or network methods.' };
    }
    try {
      // Adena keeps approved sites in its own whitelist; read the approved
      // account directly so page refreshes do not trigger another approval.
      return await hydrateAccount(adena);
    } catch (error) {
      currentAddress = null;
      currentAccount = null;
      var message = friendlyError(error);
      return {
        ok: false,
        address: null,
        reason: /^Adena is on /.test(message) ? 'wrong-network' : 'not-connected',
        error: message,
        network: currentNetwork
      };
    }
  }

  async function connect() {
    var adena = getAdena();
    if (!adena) {
      currentAddress = null;
      return {
        ok: false,
        address: null,
        error: 'Adena was not detected. Install the browser extension from adena.app, then reload this game.'
      };
    }
    if (typeof adena.AddEstablish !== 'function' || typeof adena.GetAccount !== 'function' || typeof adena.GetNetwork !== 'function') {
      return { ok: false, address: null, error: 'This Adena version is missing a required connection, account, or network method.' };
    }
    try {
      var establishment;
      var alreadyConnected = false;
      try {
        establishment = await adena.AddEstablish(NETWORK_CONFIG.siteName, [selectedNetwork().chainId]);
        alreadyConnected = isAlreadyConnected(establishment);
      } catch (error) {
        if (!isAlreadyConnected(error)) throw error;
        alreadyConnected = true;
      }
      if (!alreadyConnected) assertWalletSuccess(establishment, 'AddEstablish');
      return await hydrateAccount(adena);
    } catch (error) {
      if (currentAddress == null) currentAccount = null;
      return { ok: false, address: null, error: friendlyError(error), network: currentNetwork };
    }
  }

  function utf8Hex(value) {
    var bytes = new TextEncoder().encode(value);
    return Array.prototype.map.call(bytes, function (byte) {
      return byte.toString(16).padStart(2, '0');
    }).join('');
  }

  async function rpcJSON(path, params) {
    var network = selectedNetwork();
    var url = network.rpcUrl.replace(/\/$/, '') + path;
    if (params) url += '?' + new URLSearchParams(params).toString();
    var controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = controller ? setTimeout(function () { controller.abort(); }, 10000) : null;
    try {
      var response = await fetch(url, controller ? { signal: controller.signal } : undefined);
      if (!response.ok) throw new Error('RPC returned HTTP ' + response.status + '.');
      return await response.json();
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function qevalNumber(expression) {
    var result = await rpcJSON('/abci_query', {
      path: '"vm/qeval"',
      data: '0x' + utf8Hex(expression)
    });
    var response = result && result.result && result.result.response;
    var base = response && (response.ResponseBase || response);
    if (!base) throw new Error('RPC returned no qeval result.');
    if (base.Error) throw new Error(friendlyError(base.Error));
    if (!base.Data) throw new Error('The realm returned an empty read result.');
    var decoded = atob(base.Data);
    var match = decoded.match(/\(-?\d+\s+int\d+\)/) || decoded.match(/-?\d+/);
    if (!match) throw new Error('Could not parse the realm read result.');
    var number = Number((match[0].match(/-?\d+/) || [])[0]);
    if (!Number.isSafeInteger(number)) throw new Error('Realm result is outside the supported number range.');
    return number;
  }

  function realmExpression(functionName, args) {
    var realm = selectedNetwork().realmPath;
    return realm + '.' + functionName + '(' + (args || []).join(', ') + ')';
  }

  async function readCredits(address) {
    var target = address || currentAddress;
    if (!target) throw new Error('Connect Adena to read your realm credits.');
    if (!/^g1[a-z0-9]+$/.test(target)) throw new Error('The connected account address is not a valid Gno address.');
    return qevalNumber(realmExpression('Credits', ['"' + target + '"']));
  }

  async function requireCurrentChain() {
    if (!currentAddress) throw new Error('Connect Adena before using the realm.');
    var adena = getAdena();
    if (!adena || typeof adena.GetNetwork !== 'function' || typeof adena.GetAccount !== 'function') {
      throw new Error('Adena is no longer available. Reconnect your wallet.');
    }
    var results = await Promise.all([adena.GetNetwork(), adena.GetAccount()]);
    var verified = requireNetworkMatch(results[0], results[1]);
    if (verified.account.address !== currentAddress) {
      currentAddress = verified.account.address;
      currentAccount = verified.account;
      currentNetwork = verified.network;
      throw new Error('The selected Adena account changed. Reconnect and refresh the realm panel before submitting.');
    }
    currentAccount = verified.account;
    currentNetwork = verified.network;
    return { adena: adena, network: selectedNetwork() };
  }

  async function callRealm(func, args, send, rewardPath) {
    try {
      var configuredNetwork = selectedNetwork();
      if (rewardPath) {
        var rewards = getRewardsConfig();
        if (!rewards.verified) {
          throw new Error(rewards.name + ' rewards realm has not been verified. Contract writes are disabled until it is confirmed on this network.');
        }
        if (!/^gno\.land\/r\/[a-z0-9_]+\/[a-z0-9_]+$/.test(rewardPath)) {
          throw new Error('Invalid rewards realm configuration.');
        }
        if (!isNetworkOverridden() && rewardPath !== (configuredNetwork.rewards && configuredNetwork.rewards.realmPath)) {
          throw new Error('Rewards realm does not match the selected network.');
        }
      } else if (!configuredNetwork.realmVerified) {
        throw new Error(configuredNetwork.name + ' realm path has not been verified. Contract writes are disabled until the realm is confirmed on this network.');
      }
      var context = await requireCurrentChain();
      if (typeof context.adena.DoContract !== 'function') throw new Error('Adena DoContract is unavailable. Update the extension and reconnect.');
      var response = await context.adena.DoContract({
        messages: [{
          type: '/vm.m_call',
          value: {
            caller: currentAddress,
            send: send || '',
            pkg_path: rewardPath || context.network.realmPath,
            func: func,
            args: args || []
          }
        }],
        memo: 'Arena Ledger · ' + func
      });
      var result = normalizeTx(response);
      if (result.ok) {
        result.message = func + (result.confirmed ? ' confirmed on ' + context.network.name : ' submitted. Awaiting chain confirmation');
        if (result.txHash) result.message += ' · ' + result.txHash;
      }
      return result;
    } catch (error) {
      return { ok: false, error: friendlyError(error) };
    }
  }

  async function status() {
    var network = selectedNetwork();
    var reads = [
      qevalNumber(realmExpression('Players', [])),
      qevalNumber(realmExpression('Runs', [])),
      qevalNumber(realmExpression('Pool', []))
    ];
    if (currentAddress) reads.push(readCredits(currentAddress));
    var values = await Promise.all(reads);
    return {
      network: network.name,
      chainId: network.chainId,
      realmPath: network.realmPath,
      realmUrl: network.realmUrl,
      players: values[0],
      runs: values[1],
      poolUgnot: values[2],
      poolGnot: values[2] / 1000000,
      address: currentAddress,
      account: currentAccount,
      credits: currentAddress ? values[3] : null
    };
  }

  async function verifyConnectedAddress(expected) {
    try {
      await requireCurrentChain();
      return currentAddress === expected;
    } catch (error) {
      return false;
    }
  }

  async function claim(credits) {
    var amount = Number(credits);
    if (!Number.isInteger(amount) || amount < CLAIM_STEP_CREDITS || amount > MAX_CLAIM_CREDITS || amount % CLAIM_STEP_CREDITS !== 0) {
      return { ok: false, error: 'Claim credits must be a multiple of 100, from 100 to 1000.' };
    }
    try {
      var state = await status();
      if (state.credits < amount) return { ok: false, error: 'Your realm balance is only ' + state.credits + ' credits.' };
      var payoutUgnot = (amount / CLAIM_STEP_CREDITS) * 1000;
      if (state.poolUgnot < payoutUgnot) return { ok: false, error: 'The Aim Ledger prize pool does not currently cover this claim.' };
      return await callRealm('Claim', [String(amount)]);
    } catch (error) {
      return { ok: false, error: friendlyError(error) };
    }
  }

  async function readRewardView(realm, view) {
    if (!/^gno\.land\/r\/[a-z0-9_]+\/[a-z0-9_]+$/.test(String(realm || ''))) throw new Error('Invalid rewards realm path.');
    var result = await rpcJSON('/abci_query', {
      path: '"vm/qrender"',
      data: '0x' + utf8Hex(realm + ':' + view)
    });
    var response = result && result.result && result.result.response;
    var base = response && (response.ResponseBase || response);
    if (!base || base.Error) throw new Error('Could not read the configured rewards realm.');
    if (!base.Data) return '';
    return new TextDecoder().decode(Uint8Array.from(atob(base.Data), function (c) { return c.charCodeAt(0); }));
  }

  /** Native GNOT balance of an address (ugnot), read from auth/accounts. */
  async function readBalance(address) {
    var target = address || currentAddress;
    if (!target) return 0;
    if (!/^g1[a-z0-9]+$/.test(target)) throw new Error('The connected account address is not a valid Gno address.');
    var result = await rpcJSON('/abci_query', { path: '"auth/accounts/' + target + '"' });
    var response = result && result.result && result.result.response;
    var base = response && (response.ResponseBase || response);
    if (!base) return 0;
    if (base.Error) throw new Error(friendlyError(base.Error));
    if (!base.Data) return 0;
    var decoded = new TextDecoder().decode(Uint8Array.from(atob(base.Data), function (c) { return c.charCodeAt(0); }));
    try {
      var account = JSON.parse(decoded);
      var record = account.BaseAccount || account.base_account || account;
      var coins = String(record.coins || record.Coins || '');
      var match = /(\d+)ugnot/.exec(coins);
      return match ? Number(match[1]) : 0;
    } catch (error) {
      return 0;
    }
  }

  async function readPackageMeta(path) {
    if (!/^gno\.land\/r\/[a-z0-9_]+\/[a-z0-9_]+$/.test(String(path || ''))) return null;
    var result = await rpcJSON('/abci_query', {
      path: '"vm/qpkgmeta_json"',
      data: '0x' + utf8Hex(String(path))
    });
    var response = result && result.result && result.result.response;
    var base = response && (response.ResponseBase || response);
    if (!base || base.Error || !base.Data) return null;
    var decoded = new TextDecoder().decode(Uint8Array.from(atob(base.Data), function (c) { return c.charCodeAt(0); }));
    try { return JSON.parse(decoded); } catch (error) { return null; }
  }

  function disconnect() {
    currentAddress = null;
    currentAccount = null;
    currentNetwork = null;
  }

  function applyNetworkMetadata() {
    if (!global.document) return;
    var network = selectedNetwork();
    var realmHost = new URL(network.realmUrl).hostname;
    var metadata = {
      'gnoconnect:rpc': network.rpcUrl,
      'gnoconnect:chainid': network.chainId,
      'gnoconnect:txdomains': 'auto,' + realmHost
    };
    Object.keys(metadata).forEach(function (name) {
      var element = global.document.querySelector('meta[name="' + name + '"]');
      if (element) element.setAttribute('content', metadata[name]);
    });
    global.document.querySelectorAll('[data-wallet-network-name]').forEach(function (element) {
      element.textContent = network.networkTag;
    });
    global.document.querySelectorAll('[data-wallet-network-short]').forEach(function (element) {
      element.textContent = network.realmTag;
    });
    global.document.querySelectorAll('[data-wallet-chain-id]').forEach(function (element) {
      element.textContent = network.chainId;
    });
    global.document.querySelectorAll('[data-wallet-realm-link]').forEach(function (element) {
      element.href = network.realmUrl;
    });
    global.document.querySelectorAll('[data-wallet-tagline]').forEach(function (element) {
      element.textContent = 'FREE-FOR-ALL · ' + network.networkTag;
    });
    global.document.querySelectorAll('[data-wallet-rewards-title]').forEach(function (element) {
      element.textContent = network.realmTag + ' MATCHES';
    });
    global.document.querySelectorAll('[data-wallet-rewards-card]').forEach(function (element) {
      element.textContent = network.realmTag + ' PAID MATCH';
    });
    global.document.querySelectorAll('[data-wallet-rewards-kicker]').forEach(function (element) {
      element.textContent = 'GNO · ' + network.networkTag;
    });
    global.document.querySelectorAll('[data-wallet-settlement-kicker]').forEach(function (element) {
      element.textContent = network.realmTag + ' SETTLEMENT';
    });
    global.document.querySelectorAll('[data-wallet-review-result]').forEach(function (element) {
      element.textContent = 'REVIEW ' + network.realmTag + ' RESULT';
    });
    global.document.querySelectorAll('[data-wallet-settlement-note]').forEach(function (element) {
      element.textContent = 'Signatures are recorded on ' + network.name + '. Prizes stay claimable from the ' + network.realmTag + ' panel after this window closes.';
    });
    var footer = global.document.querySelector('[data-wallet-network-footer]');
    if (footer) footer.textContent = 'DEMO TOKENS STAY LOCAL · REALM CREDITS LIVE ON ' + network.networkTag;
  }

  var networkListeners = [];
  function persistNetwork(key) {
    try { global.localStorage && global.localStorage.setItem('arena:network', key); } catch (error) { /* ignore */ }
  }
  function notifyNetworkChange() {
    var detail = { key: NETWORK_CONFIG.current, network: selectedNetwork(), rewards: getRewardsConfig() };
    networkListeners.slice().forEach(function (listener) {
      try { listener(detail); } catch (error) { /* listener failure must not block the switch */ }
    });
  }
  function setNetwork(key) {
    if (!NETWORK_CONFIG.networks[key]) throw new Error('Unknown network: ' + key + '.');
    if (NETWORK_CONFIG.current === key) return selectedNetwork();
    NETWORK_CONFIG.current = key;
    persistNetwork(key);
    disconnect();
    applyNetworkMetadata();
    notifyNetworkChange();
    return selectedNetwork();
  }
  function toggleNetwork() {
    var keys = Object.keys(NETWORK_CONFIG.networks);
    var next = keys[(keys.indexOf(NETWORK_CONFIG.current) + 1) % keys.length];
    return setNetwork(next);
  }
  function onNetworkChange(listener) {
    if (typeof listener === 'function') networkListeners.push(listener);
  }

  global.ArenaWallet = {
    NETWORK_CONFIG: NETWORK_CONFIG,
    getNetworkConfig: function () { return selectedNetwork(); },
    getNetworkKey: function () { return NETWORK_CONFIG.current; },
    getRewardsConfig: getRewardsConfig,
    setNetwork: setNetwork,
    toggleNetwork: toggleNetwork,
    onNetworkChange: onNetworkChange,
    getAddress: function () { return currentAddress; },
    getShortAddress: function () { return shorten(currentAddress); },
    isConnected: function () { return !!currentAddress; },
    connect: connect,
    restore: restore,
    disconnect: disconnect,
    status: status,
    readCredits: readCredits,
    verifyConnectedAddress: verifyConnectedAddress,
    claim: claim,
    callRealm: callRealm,
    readRewardView: readRewardView,
    readBalance: readBalance,
    readPackageMeta: readPackageMeta
  };
  applyNetworkMetadata();
})(typeof window !== 'undefined' ? window : this);
