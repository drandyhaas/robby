#!/usr/bin/env node
// Runs beside a Claude Code session and links it to the face.
//
// Claude Code starts this as an MCP server over stdio. It offers three tools (say, express,
// look), and as a "channel" it can push what the person says straight into the session.
// It speaks the MCP wire format directly, so the other machine needs Node and nothing else.

import readline from 'node:readline';
import crypto from 'node:crypto';

const HUB = (process.env.FACE_HUB || 'http://localhost:4747').replace(/\/$/, '');
const HEADERS = { authorization: `Bearer ${process.env.FACE_TOKEN || ''}`, 'x-face-machine': process.env.FACE_MACHINE || '' };
const ID = crypto.randomUUID();
const CWD = process.env.CLAUDE_PROJECT_DIR || process.cwd();
const SESSION = process.env.CLAUDE_CODE_SESSION_ID || '';
const FEELINGS = ['neutral', 'happy', 'laughing', 'excited', 'curious', 'surprised', 'confused', 'skeptical', 'worried', 'sad', 'oops', 'proud', 'wink', 'focused'];

const send = (msg) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...msg })}\n`);
const log = (...a) => console.error('[robby]', ...a);

const INSTRUCTIONS = [
  'The user has a laptop nearby that acts as your face, voice, ears and eyes.',
  'Messages like <channel source="robby">...</channel> are things they said out loud to it. They come through speech recognition, so expect mishearings, and check before doing anything destructive on the strength of one.',
  'When a message came from the face, answer with the say tool in one to three short spoken sentences: no markdown, code, paths or URLs. Keep the details in the terminal.',
  'You may also use say, sparingly, for news worth hearing from across the room: finished, stuck, or a question. Use look only when seeing would really help; it takes a webcam photo.',
].join(' ');

const emotion = { type: 'string', enum: FEELINGS, description: 'How you feel about it' };
const TOOLS = [
  { name: 'say', description: 'Say something out loud through the face on the user\'s laptop.', inputSchema: { type: 'object', properties: { text: { type: 'string', description: 'Plain spoken words' }, emotion }, required: ['text'] } },
  { name: 'express', description: 'Change the expression on the face without speaking.', inputSchema: { type: 'object', properties: { emotion }, required: ['emotion'] } },
  { name: 'look', description: 'Take one photo with the laptop\'s webcam. Works only while the user has the eyes switched on, and the face visibly blinks.', inputSchema: { type: 'object', properties: {} }, annotations: { readOnlyHint: true } },
];

async function post(path, body) {
  const r = await fetch(`${HUB}/api/bridge/${path}`, { method: 'POST', headers: { ...HEADERS, 'content-type': 'application/json' }, body: JSON.stringify({ id: ID, ...body }), signal: AbortSignal.timeout(9000) });
  if (!r.ok) throw new Error(r.status === 401 ? 'The face refused the token. Run connect.js again.' : `The face answered ${r.status}.`);
  return r.json();
}

async function handle(m) {
  switch (m.method) {
    case 'initialize':
      return send({ id: m.id, result: {
        protocolVersion: m.params.protocolVersion,
        serverInfo: { name: 'robby', version: '0.1.0' },
        instructions: INSTRUCTIONS,
        capabilities: { tools: {}, experimental: { 'claude/channel': {}, 'claude/channel/permission': {} } },
      } });
    case 'notifications/initialized': return listen();
    case 'ping': return send({ id: m.id, result: {} });
    case 'tools/list': return send({ id: m.id, result: { tools: TOOLS } });
    case 'tools/call': {
      let result;
      try {
        const out = await post('tool', { name: m.params.name, args: m.params.arguments });
        result = out.image ? { content: [{ type: 'image', data: out.image, mimeType: 'image/jpeg' }] } : { content: [{ type: 'text', text: out.text }], isError: !!out.isError };
      } catch (e) { result = { content: [{ type: 'text', text: `Couldn't reach the face: ${e.message}` }], isError: true }; }
      return send({ id: m.id, result });
    }
    case 'notifications/claude/channel/permission_request':
      return post('permission', m.params).catch((e) => log(e.message));
  }
  if (m.id !== undefined && m.method) send({ id: m.id, error: { code: -32601, message: `No method ${m.method}` } });
  return undefined;
}

/** Hold a line open to the hub and pass on what it hears. Reconnects by itself. */
let listening = false;
async function listen() {
  if (listening) return;
  listening = true;
  for (let wait = 1000; ; wait = Math.min(wait * 2, 30e3)) {
    try {
      const q = new URLSearchParams({ id: ID, cwd: CWD, session: SESSION });
      const r = await fetch(`${HUB}/api/bridge/stream?${q}`, { headers: HEADERS });
      if (!r.ok) throw new Error(`hub answered ${r.status}`);
      wait = 1000;
      let buf = ''; const dec = new TextDecoder();
      for await (const c of r.body) {
        buf += dec.decode(c, { stream: true });
        const blocks = buf.split('\n\n'); buf = blocks.pop();
        for (const b of blocks) if (b.startsWith('data: ')) fromHub(JSON.parse(b.slice(6)));
      }
    } catch (e) { log(`no hub at ${HUB} (${e.message}), trying again`); }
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
