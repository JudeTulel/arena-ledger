/*
 * Arena Ledger — Adena and Gno realm client.
 *
 * This adapter never asks for or stores private keys. All state-changing calls
 * are initiated by a player action and are approved/broadcast by Adena.
 */
(function (global) {
  'use strict';

  // Change `current` to "mainnet" only after confirming that the realm is
  // deployed there. This object is the single place to edit RPC, chain and realm.
  var NETWORK_CONFIG = {
    current: 'onyxTestnet',
    siteName: 'Arena Ledger',
    networks: {
      onyxTestnet: {
        name: 'Onyx Testnet',
        networkTag: 'ONYX TESTNET',
        realmTag: 'ONYX',
        chainId: 'onyx-1',
        rpcUrl: 'https://rpc.onyx.testnets.gno.land:443',
        realmPath: 'gno.land/r/g16aehkv63k62ege7z7c7g5zc58mljklvtdkxd3u/aimledger',
        realmUrl: 'https://onyx.testnets.gno.land/r/g16aehkv63k62ege7z7c7g5zc58mljklvtdkxd3u/aimledger',
        realmVerified: true
      },
      mainnet: {
        name: 'Gno.land Mainnet',
        networkTag: 'GNO.LAND MAINNET',
        realmTag: 'MAINNET',
        chainId: 'gnoland-1',
        rpcUrl: 'https://rpc.gno.land:443',
        realmPath: 'gno.land/r/g16aehkv63k62ege7z7c7g5zc58mljklvtdkxd3u/aimledger',
        realmUrl: 'https://gno.land/r/g16aehkv63k62ege7z7c7g5zc58mljklvtdkxd3u/aimledger',
        realmVerified: false
      }
    }
  };

  // Optional overrides for internal testing against a local node (dev/up.sh):
  //   <meta name="arena:rpc-url" content="https://<tunnel>/">
  //   <meta name="arena:chain-id" content="dev">
  var networkOverridden = false;
  (function applyNetworkOverrides() {
    var read = function (name) {
      var el = document.querySelector('meta[name="' + name + '"]');
      return el && el.content ? el.content.trim() : '';
    };
    var network = NETWORK_CONFIG.networks[NETWORK_CONFIG.current];
    var rpc = read('arena:rpc-url');
    var chain = read('arena:chain-id');
    if (rpc) { network.rpcUrl = rpc.replace(/\/$/, ''); networkOverridden = true; }
    if (chain) { network.chainId = chain; networkOverridden = true; }
  }());

  var GAS_FEE = '1000000ugnot';
  var GAS_WANTED = 1000000000;
  var MAX_CLAIM_CREDITS = 1000;
  var CLAIM_STEP_CREDITS = 100;
  var currentAddress = null;
  var currentAccount = null;
  var currentNetwork = null;

  function selectedNetwork() {
    var network = NETWORK_CONFIG.networks[NETWORK_CONFIG.current];
    if (!network) throw new Error('Unknown network key in NETWORK_CONFIG.current.');
    return network;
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
      if (!response.ok) throw new Error('Onyx RPC returned HTTP ' + response.status + '.');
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
    if (!base) throw new Error('Onyx RPC returned no qeval result.');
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
      if (!configuredNetwork.realmVerified) {
        throw new Error(configuredNetwork.name + ' realm path has not been verified. Contract writes are disabled until the realm is confirmed on this network.');
      }
      var context = await requireCurrentChain();
      if (rewardPath && ((!networkOverridden && context.network.chainId !== 'onyx-1') ||
          !/^gno\.land\/r\/[a-z0-9_]+\/[a-z0-9_]+$/.test(rewardPath))) {
        throw new Error('Invalid Onyx rewards realm configuration.');
      }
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
    if (!networkOverridden && selectedNetwork().chainId !== 'onyx-1') throw new Error('Select Onyx Testnet.');
    var result = await rpcJSON('/abci_query', {
      path: '"vm/qrender"',
      data: '0x' + utf8Hex(realm + ':' + view)
    });
    var response = result && result.result && result.result.response;
    var base = response && (response.ResponseBase || response);
    if (!base || base.Error) throw new Error('Could not read the configured Onyx rewards realm.');
    if (!base.Data) return '';
    return new TextDecoder().decode(Uint8Array.from(atob(base.Data), function (c) { return c.charCodeAt(0); }));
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
    var footer = global.document.querySelector('[data-wallet-network-footer]');
    if (footer) footer.textContent = 'DEMO TOKENS STAY LOCAL · REALM CREDITS LIVE ON ' + network.networkTag;
  }

  global.ArenaWallet = {
    NETWORK_CONFIG: NETWORK_CONFIG,
    getNetworkConfig: function () { return selectedNetwork(); },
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
    readRewardView: readRewardView
  };
  applyNetworkMetadata();
})(typeof window !== 'undefined' ? window : this);
