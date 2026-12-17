// Arena Ledger signalling server: PeerJS over plain HTTP + TLS, plus a
// /turn-cred endpoint that hands out short-lived TURN credentials.
// The TURN shared secret lives in the service environment
// (/etc/arena-relay/turn.env), never in this file or in the game repo.
// Ports come from env: PORT=9000 (plain) / TLS_PORT=443 (wss).
const fs = require('fs');
const http = require('http');
const https = require('https');
const crypto = require('crypto');
const express = require('express');
const { ExpressPeerServer } = require('peer');
const referee = require('./referee');

const key = process.env.PEER_KEY || 'arena';
const path = process.env.PEER_PATH || '/peerjs';
const certDir = process.env.CERT_DIR || '/etc/letsencrypt/live/turn.local';
const turnSecret = process.env.TURN_SECRET || '';
const turnTtl = Number(process.env.TURN_TTL || 3600);
const splitList = (value) => String(value || '').split(',').map((entry) => entry.trim()).filter(Boolean);
const turnUrls = splitList(process.env.TURN_URLS);
const stunUrls = splitList(process.env.STUN_URLS);

function peerOptions() {
  return {
    path,
    key,
    allow_discovery: false,
    proxied: true,
    alive_timeout: 300000,
    concurrent_limit: 5000,
  };
}

// TURN REST API credentials: username "<unix expiry>:<label>", password
// base64(HMAC-SHA1(static-auth-secret, username)). coturn checks the expiry
// and signature, so a leaked credential stops working after TURN_TTL seconds.
function turnCredential() {
  if (!turnSecret || !turnUrls.length) return null;
  const username = Math.floor(Date.now() / 1000) + turnTtl + ':arena';
  const credential = crypto.createHmac('sha1', turnSecret).update(username).digest('base64');
  return { username, credential, ttl: turnTtl, urls: turnUrls.concat(stunUrls) };
}

function makeApp() {
  const app = express();
  app.get('/turn-cred', (req, res) => {
    res.set('Access-Control-Allow-Origin', '*');
    res.set('Cache-Control', 'no-store');
    const cred = turnCredential();
    if (!cred) {
      res.status(503).json({ error: 'TURN credentials are not configured.' });
      return;
    }
    res.json(cred);
  });
  app.get('/healthz', (req, res) => res.json({ ok: true, turn: !!turnSecret }));

  // Match referee API (see referee.js). JSON over HTTPS, CORS open so the
  // GitHub Pages client can report hits and read the authoritative table.
  app.use('/referee', (req, res, next) => {
    res.set('Access-Control-Allow-Origin', '*');
    res.set('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
    res.set('Access-Control-Allow-Headers', 'content-type');
    res.set('Cache-Control', 'no-store');
    if (req.method === 'OPTIONS') { res.sendStatus(204); return; }
    next();
  });
  app.use('/referee', express.json({ limit: '128kb' }));
  app.post('/referee/join', async (req, res) => {
    try {
      const out = await referee.join(req.body || {});
      res.status(out && out.error ? 400 : 200).json(out);
    } catch (error) { res.status(500).json({ error: String(error && error.message || error) }); }
  });
  app.post('/referee/events', (req, res) => {
    try {
      const out = referee.applyEvents(req.body || {});
      res.status(out && out.error ? 400 : 200).json(out);
    } catch (error) { res.status(500).json({ error: String(error && error.message || error) }); }
  });
  app.get('/referee/match/:id', (req, res) => {
    const out = referee.getMatch(req.params.id);
    if (!out) { res.status(404).json({ error: 'match not found' }); return; }
    res.json(out);
  });
  app.get('/referee/health', (req, res) => res.json({ ok: true, matches: referee.count() }));
  return app;
}

function serve(server, app, port, label) {
  const peerApp = ExpressPeerServer(server, peerOptions());
  const peerId = (client) => { try { return client.getId(); } catch (e) { return '?'; } };
  peerApp.on('connection', (client) => console.log(`peerjs: peer up ${peerId(client)} (${label})`));
  peerApp.on('disconnect', (client) => console.log(`peerjs: peer down ${peerId(client)} (${label})`));
  app.use(peerApp);
  server.listen(port, () => {
    console.log(`peerjs: ${label}${path} key=${key} turn=${turnSecret ? 'on' : 'off'}`);
  });
}

const plainPort = Number(process.env.PORT || 9000);
if (plainPort) {
  const app = makeApp();
  const server = http.createServer(app);
  serve(server, app, plainPort, `http://0.0.0.0:${plainPort}`);
}

const tlsPort = Number(process.env.TLS_PORT || 0);
if (tlsPort) {
  const keyFile = `${certDir}/privkey.pem`;
  const certFile = `${certDir}/fullchain.pem`;
  if (fs.existsSync(keyFile) && fs.existsSync(certFile)) {
    const app = makeApp();
    const server = https.createServer({ key: fs.readFileSync(keyFile), cert: fs.readFileSync(certFile) }, app);
    serve(server, app, tlsPort, `https://0.0.0.0:${tlsPort}`);
  } else {
    console.log(`peerjs: no certificate at ${certDir}, TLS listener skipped`);
  }
}
