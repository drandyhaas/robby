#!/usr/bin/env node
// Runs beside a terminal Claude Code session and links it to Robby.
//
// Claude Code starts this as an MCP server. Tool calls are passed straight to Robby's hub. What this
// adds is the other direction: as a "channel" it can push what people say into the session at any time,
// and carry permission questions to Robby's screen. It needs Node and nothing else.

import readline from 'node:readline';
import crypto from 'node:crypto';
import { GUEST } from '../web/persona.js';

const HUB = (process.env.ROBBY_HUB || 'http://localhost:4747').replace(/\/$/, '');
const ID = crypto.randomUUID();
const HEADERS = { authorization: `Bearer ${process.env.ROBBY_TOKEN || ''}`, 'x-robby-machine': process.env.ROBBY_MACHINE || '', 'x-robby-bridge': ID, 'content-type': 'application/json', accept: 'application/json, text/event-stream' };

const send = (msg) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...msg })}\n`);
const log = (...a) => console.error('[robby]', ...a);

async function handle(m) {
  switch (m.method) {
    case 'initialize':
      return send({ id: m.id, result: {
        protocolVersion: m.params.protocolVersion, serverInfo: { name: 'robby', version: '0.2.0' }, instructions: GUEST,
        capabilities: { tools: {}, experimental: { 'claude/channel': {}, 'claude/channel/permission': {} } },
      } });
    case 'notifications/initialized': return listen();
    case 'notifications/claude/channel/permission_request':
      return fetch(`${HUB}/api/bridge/permission`, { method: 'POST', headers: HEADERS, body: JSON.stringify({ id: ID, ...m.params }) }).catch((e) => log(e.message));
  }
  if (m.id === undefined || !m.method) return undefined;
  try {
    const r = await fetch(`${HUB}/mcp`, { method: 'POST', headers: HEADERS, body: JSON.stringify(m) });
    if (!r.ok) throw new Error(r.status === 401 ? 'Robby refused the token. Run connect.js again.' : `Robby answered ${r.status}.`);
    const text = await r.text(), line = text.split('\n').find((l) => l.startsWith('data: '));
    return send(JSON.parse(line ? line.slice(6) : text));
  } catch (e) {
    const why = `Couldn't reach Robby: ${e.message}`;
    return send(m.method === 'tools/call' ? { id: m.id, result: { content: [{ type: 'text', text: why }], isError: true } } : { id: m.id, error: { code: -32000, message: why } });
  }
}

/** Hold a line open to the hub and pass on what it hears. Reconnects by itself. */
let listening = false;
async function listen() {
  if (listening) return;
  listening = true;
  const q = new URLSearchParams({ id: ID, cwd: process.env.CLAUDE_PROJECT_DIR || process.cwd(), session: process.env.CLAUDE_CODE_SESSION_ID || '' });
  for (let wait = 1000; ; wait = Math.min(wait * 2, 30e3)) {
    try {
      const r = await fetch(`${HUB}/api/bridge/stream?${q}`, { headers: HEADERS });
      if (!r.ok) throw new Error(`answered ${r.status}`);
      wait = 1000;
      let buf = ''; const dec = new TextDecoder();
      for await (const c of r.body) {
        buf += dec.decode(c, { stream: true });
        const blocks = buf.split('\n\n'); buf = blocks.pop();
        for (const b of blocks) if (b.startsWith('data: ')) fromHub(JSON.parse(b.slice(6)));
      }
    } catch (e) { log(`no Robby at ${HUB} (${e.message}), trying again`); }
    await new Promise((ok) => setTimeout(ok, wait));
  }
}
function fromHub(e) {
  if (e.type === 'heard') send({ method: 'notifications/claude/channel', params: { content: e.text, meta: { via: 'voice' } } });
  if (e.type === 'verdict') send({ method: 'notifications/claude/channel/permission', params: { request_id: e.request_id, behavior: e.behavior } });
}

readline.createInterface({ input: process.stdin })
  .on('line', (l) => { if (!l.trim()) return; let m; try { m = JSON.parse(l); } catch (e) { return; } Promise.resolve(handle(m)).catch((e) => log(e.message)); })
  .on('close', () => process.exit(0));
