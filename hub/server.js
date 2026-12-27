#!/usr/bin/env node
// The hub. Serves the face, runs the brain, and meets Claude Code sessions from other machines.
// No dependencies: Node 18 or newer is all it needs.

import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { pickBrain } from './brains/index.js';
import { Sessions } from './sessions.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'web');
const args = parseArgs(process.argv.slice(2));
if (args.help) { console.log(HELP()); process.exit(0); }

const PORT = Number(args.port || process.env.FACE_PORT || 4747);
const HOST = args.lan ? '0.0.0.0' : '127.0.0.1';
const TOKEN = loadToken();
const brain = pickBrain(args);

// ---------------------------------------------------------------- to the face

const faces = new Set();
function toFace(event) { const line = `data: ${JSON.stringify(event)}\n\n`; faces.forEach((res) => res.write(line)); }
const looks = new Map(); // photos a session has asked for and not yet received

const sessions = new Sessions({
  changed: (list) => toFace({ type: 'sessions', list }),
  speak: (text, emotion, from) => toFace({ type: 'speak', text, emotion, from }),
  express: (emotion, from) => toFace({ type: 'express', emotion, from }),
  permission: (ask) => toFace({ type: 'permission', ...ask }),
  permissionClosed: (id) => toFace({ type: 'permission_closed', id }),
  look: () => takeLook(),
});

function takeLook() {
  if (!faces.size) return Promise.resolve({ error: 'No face is open right now.' });
  const id = crypto.randomUUID();
  return new Promise((done) => {
    looks.set(id, done);
    toFace({ type: 'look', id });
    setTimeout(() => { if (looks.delete(id)) done({ error: 'The laptop did not answer in time.' }); }, 6000);
  });
}

// ---------------------------------------------------------------- who may talk to us

/** The page on this laptop gets a cookie. Everything else must bring the token. */
function allowed(req, url) {
  const bearer = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (same(bearer, TOKEN)) return !req.headers.origin; // tokens are for programs, not for web pages
  const cookie = /(?:^|;\s*)face=([\w-]+)/.exec(req.headers.cookie || '');
  if (!cookie || !same(cookie[1], TOKEN)) return false;
  // A cookie rides along with any request, so also insist the request came from our own page.
  const origin = req.headers.origin;
  return !origin || origin === `http://${req.headers.host}` || origin === `https://${req.headers.host}`;
}
function same(a, b) { const x = Buffer.from(String(a)), y = Buffer.from(b); return x.length === y.length && crypto.timingSafeEqual(x, y); }
/** Local means the socket is local and the browser typed a local name (which defeats DNS rebinding). */
function isLocal(req) {
  const ip = req.socket.remoteAddress || '';
  return /^(::1|127\.|::ffff:127\.)/.test(ip) && /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(req.headers.host || '');
}

// ---------------------------------------------------------------- routes

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.txt': 'text/plain; charset=utf-8' };

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://hub');
  try {
    if (url.pathname.startsWith('/api/') || url.pathname === '/hook') {
      if (!allowed(req, url)) return json(res, 401, { error: 'Not allowed. Open the address the hub printed when it started.' });
      return await api(req, res, url);
    }
    return page(req, res, url);
  } catch (err) {
    if (!res.headersSent) json(res, err.status || 500, { error: err.message }); else res.end();
  }
});

function page(req, res, url) {
  if (req.method !== 'GET') return json(res, 405, { error: 'GET only' });
  const name = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname.slice(1));
  const file = path.join(ROOT, name);
  if (!file.startsWith(ROOT + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return json(res, 404, { error: 'No such page' });
  const head = { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache', 'x-frame-options': 'DENY', 'referrer-policy': 'no-referrer' };
  if (name === 'index.html') {
    const key = url.searchParams.get('key');
    if (isLocal(req) || (key && same(key, TOKEN))) head['set-cookie'] = `face=${TOKEN}; Path=/; HttpOnly; SameSite=Strict; Max-Age=31536000`;
    if (key) { head.location = '/'; res.writeHead(302, head); return res.end(); } // keep the key out of the address bar
  }
  res.writeHead(200, head);
  fs.createReadStream(file).pipe(res);
}

async function api(req, res, url) {
  const route = `${req.method} ${url.pathname}`;
  switch (route) {
    case 'GET /api/hello': return json(res, 200, { app: 'robby', label: brain.label, note: brain.note });

    case 'GET /api/events': {
      stream(req, res, faces);
      res.write(`data: ${JSON.stringify({ type: 'sessions', list: sessions.list() })}\n\n`);
      sessions.openAsks().forEach((a) => res.write(`data: ${JSON.stringify({ type: 'permission', ...a })}\n\n`));
      return undefined;
    }

    case 'POST /api/say': {
      const { turn, text, image } = await body(req);
      json(res, 200, { ok: true });
      try {
        await brain.ask({ text, image }, {
          delta: (t) => toFace({ type: 'delta', turn, text: t }),
          doing: (activity, detail) => toFace({ type: 'doing', turn, activity, detail }),
        });
        toFace({ type: 'done', turn });
      } catch (err) { toFace({ type: 'failed', turn, message: err.message }); }
      return undefined;
    }
    case 'POST /api/stop': brain.stop(); return json(res, 200, { ok: true });
    case 'POST /api/relay': { const b = await body(req); return json(res, 200, sessions.relay(b.session, b.text)); }
    case 'POST /api/frame': {
      const { id, image } = await body(req);
      const done = looks.get(id);
      if (done) { looks.delete(id); done(image ? { image } : { error: 'The eyes are switched off on the laptop. Only the person there can turn them on.' }); }
      return json(res, 200, { ok: true });
    }
    case 'POST /api/permission': { const b = await body(req); return json(res, 200, sessions.answer(b)); }

    // From Claude Code on any machine.
    case 'POST /hook': return json(res, 200, sessions.hook(await body(req), machine(req)) || {});
    case 'GET /api/bridge/stream': {
      const client = stream(req, res);
      return sessions.attach({ cwd: url.searchParams.get('cwd') || '', session: url.searchParams.get('session') || '', machine: machine(req), id: url.searchParams.get('id') }, client);
    }
    case 'POST /api/bridge/tool': { const b = await body(req); return json(res, 200, await sessions.tool(b.id, b.name, b.args || {})); }
    case 'POST /api/bridge/permission': { const b = await body(req); sessions.ask(b.id, b); return json(res, 200, { ok: true }); }
  }
  return json(res, 404, { error: 'No such route' });
}

const machine = (req) => String(req.headers['x-face-machine'] || '').slice(0, 60);

function stream(req, res, set) {
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive', 'x-accel-buffering': 'no' });
  res.write(': hello\n\n');
  const beat = setInterval(() => res.write(': beat\n\n'), 20e3);
  if (set) set.add(res);
  const client = { send: (e) => res.write(`data: ${JSON.stringify(e)}\n\n`), onclose: null };
  req.on('close', () => { clearInterval(beat); if (set) set.delete(res); if (client.onclose) client.onclose(); });
  return client;
}

function body(req, limit = 6e6) {
  return new Promise((done, fail) => {
    const parts = []; let size = 0;
    req.on('data', (c) => { size += c.length; if (size > limit) { fail(Object.assign(new Error('Too big'), { status: 413 })); req.destroy(); } else parts.push(c); });
    req.on('end', () => { try { done(JSON.parse(Buffer.concat(parts).toString('utf8') || '{}')); } catch (e) { fail(Object.assign(new Error('Not JSON'), { status: 400 })); } });
    req.on('error', fail);
  });
}
function json(res, status, data) { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(data)); }

// ---------------------------------------------------------------- start

function loadToken() {
  if (process.env.FACE_TOKEN) return process.env.FACE_TOKEN;
  const file = path.join(os.homedir(), '.robby.json');
  try { return JSON.parse(fs.readFileSync(file, 'utf8')).token; } catch (e) { /* first run */ }
  const token = crypto.randomBytes(18).toString('base64url');
  fs.writeFileSync(file, JSON.stringify({ token }, null, 2), { mode: 0o600 });
  return token;
}
function parseArgs(list) {
  const out = {};
  for (let i = 0; i < list.length; i++) {
    const m = /^--([\w-]+)(?:=(.*))?$/.exec(list[i]);
    if (!m) continue;
    out[m[1]] = m[2] !== undefined ? m[2] : list[i + 1] && !list[i + 1].startsWith('--') ? list[++i] : true;
  }
  return out;
}
function HELP() {
  return `robby: a face, voice, ears and eyes for Claude

  node hub/server.js [options]

  --brain claude-code | api | demo   who does the thinking (default: first one that's set up)
  --model NAME                       which Claude model to use
  --tools "WebSearch,Read"           tools the claude-code brain may use (default: none)
  --lan                              let other machines on your network connect
  --port N                           default 4747`;
}

server.on('error', (e) => { console.error(e.code === 'EADDRINUSE' ? `Port ${PORT} is busy. Is the hub already running? Try --port 4748.` : e.message); process.exit(1); });
server.listen(PORT, HOST, () => {
  console.log(`\n  Open the face:   http://localhost:${PORT}`);
  console.log(`  Brain:           ${brain.note}`);
  console.log(`\n  To connect Claude Code on another machine, run this there, from this repo:`);
  const lan = Object.values(os.networkInterfaces()).flat().find((n) => n && n.family === 'IPv4' && !n.internal);
  const where = args.lan && lan ? `http://${lan.address}:${PORT}` : `http://localhost:${PORT}`;
  console.log(`    node bridge/connect.js ${where} ${TOKEN}`);
  if (!args.lan) console.log(`\n  The hub only answers this laptop. Open a tunnel first (ssh -R ${PORT}:localhost:${PORT} other-machine),\n  or restart it with --lan on a network you trust.`);
  console.log('');
});
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { brain.close(); process.exit(0); });
