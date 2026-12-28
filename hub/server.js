#!/usr/bin/env node
// Robby's home. Serves his face to any screen, keeps his memories, and connects him to a mind.
// No dependencies: Node 18 or newer is all it needs.

import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Access, isLocal, isSecure } from './access.js';
import { certFor } from './cert.js';
import { Memory } from './memory.js';
import { ClaudeCodeMind, DemoMind } from './mind.js';
import { Sessions, describeTool } from './sessions.js';
import { SignIn } from './signin.js';
import { callTool, toolsFor } from './tools.js';
import { GUEST } from '../web/persona.js';

const WEB = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'web');
const args = parseArgs(process.argv.slice(2));
if (args.help) { console.log(HELP()); process.exit(0); }

const PORT = Number(args.port || 4747);
const HOME = path.resolve(typeof args.home === 'string' ? args.home : process.env.ROBBY_HOME || path.join(os.homedir(), 'Robby'));
// In a GitHub codespace nobody sits at this computer: every screen comes in through its web address.
const CLOUD = process.env.CODESPACES === 'true' && `https://${process.env.CODESPACE_NAME}-${PORT}.${process.env.GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN || 'app.github.dev'}`;
const memory = new Memory(HOME);
const settings = path.join(HOME, '.settings'); fs.mkdirSync(settings, { recursive: true, mode: 0o700 });
const access = new Access(path.join(settings, 'access.json'));

// ---------------------------------------------------------------- the body: whichever screen he's on

const screens = new Map(); // id -> response
let active = null;
const write = (res, event) => res.write(`data: ${JSON.stringify(event)}\n\n`);
function toBody(event) { const s = screens.get(active); if (s) write(s, event); }
function moveTo(id) {
  if (!screens.has(id)) return;
  active = id;
  screens.forEach((s) => write(s, { type: 'here', body: id }));
  toBody({ type: 'manners', ...ways });
  toBody({ type: 'sessions', list: sessions.list() });
  sessions.openAsks().forEach((a) => toBody({ type: 'permission', ...a }));
}

// How he's been asked to carry himself. Kept here, so it follows him from screen to screen.
const waysFile = path.join(settings, 'manners.json');
const ways = { talk: 'polite', curiosity: 'some', hush_until: 0 };
try { Object.assign(ways, JSON.parse(fs.readFileSync(waysFile, 'utf8'))); } catch (e) { /* first run */ }

const waiting = new Map(); // questions to the body that it hasn't answered yet
const body = {
  speak: (text, emotion, from) => { from.spoke(); toBody({ type: 'say', text, emotion, from: from.name, session: from.id }); },
  express: (emotion) => toBody({ type: 'express', emotion }),
  manners(change) {
    if (typeof change.talk === 'string') ways.talk = change.talk;
    if (typeof change.curiosity === 'string') ways.curiosity = change.curiosity;
    if (change.hush_minutes !== undefined) ways.hush_until = change.hush_minutes > 0 ? Date.now() + change.hush_minutes * 60e3 : 0;
    if (change.hush_until !== undefined) ways.hush_until = Number(change.hush_until) || 0;
    fs.writeFileSync(waysFile, JSON.stringify(ways));
    toBody({ type: 'manners', ...ways });
  },
  /** Ask the screen for a photo or for what it has heard. */
  ask(what) {
    if (!screens.has(active)) return Promise.resolve({ error: 'You have no body right now: no screen is open.' });
    const id = crypto.randomUUID();
    return new Promise((done) => {
      waiting.set(id, done); toBody({ type: 'ask', what, id });
      setTimeout(() => { if (waiting.delete(id)) done({ error: 'Your body didn\'t answer in time.' }); }, 7000);
    });
  },
};

// ---------------------------------------------------------------- the minds

const sessions = new Sessions({
  changed: (list) => toBody({ type: 'sessions', list }),
  news: (n) => toBody({ type: 'news', ...n }),
  permission: (ask) => toBody({ type: 'permission', ...ask }),
  permissionClosed: (id) => toBody({ type: 'permission_closed', id }),
});
const mind = pickMind();
sessions.ignore = (id) => id === mind.session;
const signin = new SignIn({ done: () => mind.fresh() });
const needsSignIn = () => (mind instanceof ClaudeCodeMind && !mind.host ? signin.check() : false);

function pickMind() {
  const host = typeof args.on === 'string' ? args.on : '';
  const has = host || spawnSync('claude', ['--version'], { stdio: 'ignore', shell: process.platform === 'win32' }).status === 0;
  if (args.demo || !has) return new DemoMind({ on: toBody });
  return new ClaudeCodeMind({
    port: PORT, token: access.token, memory, on: toBody, host,
    model: typeof args.model === 'string' ? args.model : undefined, effort: typeof args.effort === 'string' ? args.effort : undefined,
    mode: typeof args['permission-mode'] === 'string' ? args['permission-mode'] : '',
    folder: typeof args.folder === 'string' ? args.folder : host ? '' : process.cwd(),
  });
}

/** Claude Code wants to do something that needs a yes. Only a person at the screen can give it. */
function approve({ tool_name: tool, input }) {
  if (!mind.asked) return { behavior: 'deny', message: 'Nobody asked for this, so there\'s nobody to approve it. Ask someone first.' };
  if (!screens.size) return { behavior: 'deny', message: 'No screen is open, so nobody can approve this.' };
  const id = crypto.randomUUID();
  return new Promise((done) => sessions.pose({ id, session: 'self', name: '', tool, description: describeTool(tool, input), preview: preview(input) },
    (behavior) => done(behavior === 'allow' ? { behavior, updatedInput: input } : { behavior, message: 'They said no.' })));
}
const preview = (input = {}) => Object.entries(input).filter(([k]) => k !== 'description').map(([k, v]) => `${k === 'command' ? '' : `${k}: `}${typeof v === 'string' ? v : JSON.stringify(v)}`).join('\n').slice(0, 4000);

// ---------------------------------------------------------------- tools, over MCP

async function mcp(req, res) {
  const own = req.headers['x-robby-role'] === 'mind', m = await readJson(req);
  if (m.id === undefined) { res.writeHead(202); return res.end(); }
  const answer = (result) => json(res, 200, { jsonrpc: '2.0', id: m.id, result });
  switch (m.method) {
    case 'initialize': return answer({ protocolVersion: m.params.protocolVersion, serverInfo: { name: 'robby', version: '0.2.0' }, capabilities: { tools: {} }, instructions: own ? '' : GUEST });
    case 'ping': return answer({});
    case 'tools/list': return answer({ tools: toolsFor(own) });
    case 'tools/call': {
      // A person may take minutes to answer, so keep the line warm while they think.
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
      const beat = setInterval(() => res.write(': waiting\n\n'), 10e3);
      const from = own ? { id: 'self', name: '', spoke() {} } : sessions.from(req.headers['x-robby-bridge']);
      let result;
      try { result = await callTool(m.params.name, m.params.arguments || {}, { body, memory, approve, from }); } catch (e) { result = { content: [{ type: 'text', text: e.message }], isError: true }; }
      clearInterval(beat);
      return res.end(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: m.id, result })}\n\n`);
    }
  }
  return json(res, 200, { jsonrpc: '2.0', id: m.id, error: { code: -32601, message: `No method ${m.method}` } });
}

// ---------------------------------------------------------------- routes

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };

async function handle(req, res) {
  const url = new URL(req.url, 'http://robby');
  try {
    if (req.method === 'POST' && url.pathname === '/api/pair') {
      const ok = access.pair(req, (await readJson(req)).code);
      if (ok) console.log(`  A new screen has joined. The code for the next one is ${access.code}`);
      return json(res, ok ? 200 : 403, ok ? { ok } : { error: 'That isn\'t the code.' }, ok ? { 'set-cookie': access.cookie(isSecure(req)) } : {});
    }
    if (/^\/(api\/|hook$|mcp$|may$)/.test(url.pathname)) {
      if (!access.allowed(req)) return json(res, 401, { app: 'robby', pair: true, error: 'This screen hasn\'t been introduced yet.' });
      return await api(req, res, url);
    }
    return page(req, res, url);
  } catch (err) {
    if (!res.headersSent) json(res, err.status || 500, { error: err.message }); else res.end();
  }
  return undefined;
}

function page(req, res, url) {
  if (req.method !== 'GET') return json(res, 405, { error: 'GET only' });
  const name = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname.slice(1)), file = path.join(WEB, name);
  if (!file.startsWith(WEB + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return json(res, 404, { error: 'No such page' });
  const head = { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache', 'x-frame-options': 'DENY', 'referrer-policy': 'no-referrer' };
  if (name === 'index.html' && !CLOUD && isLocal(req)) head['set-cookie'] = access.cookie(false);
  res.writeHead(200, head);
  return fs.createReadStream(file).pipe(res);
}

async function api(req, res, url) {
  const ok = () => json(res, 200, { ok: true });
  switch (`${req.method} ${url.pathname}`) {
    // from a screen
    case 'GET /api/hello': return json(res, 200, { app: 'robby', mind: mind.name, note: mind.note, signin: await needsSignIn() });
    case 'POST /api/signin': return json(res, 200, { link: await signin.begin() });
    case 'POST /api/signin/code': await signin.finish((await readJson(req)).code); return ok();
    case 'GET /api/events': {
      const id = url.searchParams.get('body') || 'screen';
      stream(req, res, () => { if (screens.get(id) === res) { screens.delete(id); if (active === id) { active = null; if (screens.size) moveTo([...screens.keys()].pop()); } } });
      screens.set(id, res);
      if (!active) moveTo(id); else write(res, { type: 'here', body: active });
      return undefined;
    }
    case 'POST /api/here': moveTo((await readJson(req)).body); return ok();
    case 'POST /api/tell': {
      const b = await readJson(req);
      if (b.to && b.to !== 'self') return json(res, 200, sessions.relay(b.to, b.text, b.note));
      // A codespace dozes off when its terminal has been quiet for a while. Being spoken to counts as company.
      if (CLOUD && b.how === 'reply') console.log(`  ${new Date().toISOString().slice(11, 16)} UTC  someone spoke to him`);
      mind.tell(b); return ok();
    }
    case 'POST /api/stop': mind.stop(); return ok();
    case 'POST /api/manners': body.manners(await readJson(req)); return ok();
    case 'POST /api/answer': { const b = await readJson(req), done = waiting.get(b.id); if (done) { waiting.delete(b.id); done(b); } return ok(); }
    case 'POST /api/permission': return json(res, 200, sessions.answer(await readJson(req)));

    // from Claude Code
    case 'POST /mcp': return mcp(req, res);
    case 'POST /may': return json(res, 200, mind.may((await readJson(req)).tool_name));
    case 'POST /hook': return json(res, 200, sessions.hook(await readJson(req), machine(req)) || {});
    case 'GET /api/bridge/stream': {
      const q = (k) => url.searchParams.get(k) || '';
      const client = { send: (e) => write(res, e), onclose() {} };
      stream(req, res, () => client.onclose());
      return sessions.attach({ id: q('id'), cwd: q('cwd'), session: q('session'), machine: machine(req) }, client);
    }
    case 'POST /api/bridge/permission': { const b = await readJson(req); sessions.ask(b.id, b); return ok(); }
  }
  return json(res, 404, { error: 'No such route' });
}

const machine = (req) => String(req.headers['x-robby-machine'] || '').slice(0, 60);
function stream(req, res, closed) {
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', 'x-accel-buffering': 'no' });
  res.write(': hello\n\n');
  const beat = setInterval(() => res.write(': beat\n\n'), 15e3);
  req.on('close', () => { clearInterval(beat); closed(); });
}
function readJson(req, limit = 8e6) {
  return new Promise((done, fail) => {
    const parts = []; let size = 0;
    req.on('data', (c) => { size += c.length; if (size > limit) { fail(Object.assign(new Error('Too big'), { status: 413 })); req.destroy(); } else parts.push(c); });
    req.on('end', () => { try { done(JSON.parse(Buffer.concat(parts).toString('utf8') || '{}')); } catch (e) { fail(Object.assign(new Error('Not JSON'), { status: 400 })); } });
    req.on('error', fail);
  });
}
function json(res, status, data, head = {}) { res.writeHead(status, { 'content-type': 'application/json', ...head }); res.end(JSON.stringify(data)); }

// ---------------------------------------------------------------- start

function parseArgs(list) {
  const out = {};
  for (let i = 0; i < list.length; i++) {
    const m = /^--([\w-]+)(?:=(.*))?$/.exec(list[i]);
    if (m) out[m[1]] = m[2] !== undefined ? m[2] : list[i + 1] && !list[i + 1].startsWith('--') ? list[++i] : true;
  }
  return out;
}
function HELP() {
  return `Robby: a body for Claude Code

  node hub/server.js [options]        run this on Robby's own computer

  --on user@computer       think with Claude Code on another computer, over ssh
  --folder DIR             where Claude Code works (default: the folder you're in)
  --model NAME             which Claude model to use (default: claude-sonnet-5-6)
  --effort LEVEL           low, medium, high, xhigh or max (default: medium). Less is quicker
  --permission-mode MODE   passed to Claude Code (default: ask on Robby's screen)
  --home DIR               his memories and personality (default: $ROBBY_HOME or ~/Robby)
  --lan                    let phones and tablets on your network be his face
  --port N                 default 4747
  --demo                   scripted replies, no Claude`;
}

const lanIps = Object.values(os.networkInterfaces()).flat().filter((n) => n && n.family === 'IPv4' && !n.internal).map((n) => n.address);
const server = http.createServer(handle);
server.on('error', (e) => { console.error(e.code !== 'EADDRINUSE' ? e.message : CLOUD ? `\n  Robby is already up, in another terminal here. He's at ${CLOUD}\n` : `Port ${PORT} is busy. Is Robby already running? Try --port 4750.`); process.exit(1); });
server.listen(PORT, '127.0.0.1', () => {
  console.log(`\n  Robby is at       ${CLOUD || `http://localhost:${PORT}`}`);
  if (CLOUD) console.log(`  Code to type in   ${access.code}`);
  console.log(`  Thinking with     ${mind.note}`);
  console.log(`  Memories in       ${HOME}`);
  if (!args.lan && !CLOUD) console.log(`\n  To use a phone or tablet as his face, start again with --lan.\n  Coming in through a tunnel, such as Tailscale? The code is ${access.code}`);
  if (args.connect) console.log(`\n  To let him watch your terminal sessions, run this where they run, from this repo:\n    node bridge/connect.js http://localhost:${PORT} ${access.token}`);
  console.log('');
});
if (args.lan) {
  const secure = https.createServer(certFor(path.join(settings, 'cert.json'), ['localhost', os.hostname(), `${os.hostname().split('.')[0]}.local`], ['127.0.0.1', ...lanIps]), handle);
  secure.on('error', (e) => console.error(`  Couldn't open the network side: ${e.message}`));
  secure.listen(PORT + 1, '0.0.0.0', () => {
    lanIps.forEach((ip) => console.log(`  On your phone     https://${ip}:${PORT + 1}`));
    console.log(`  Code to type in   ${access.code}\n  The phone will warn about the certificate once, because Robby made his own.\n`);
  });
}
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { mind.close(); signin.cancel(); process.exit(0); });
