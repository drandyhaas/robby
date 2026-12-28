// Drives the real Claude Code through Robby, with a stand-in for the Claude API, so it needs
// Claude Code installed but no account. Run it by hand:  node test/claude-code.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fakeApi } from './fake-api.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const api = await fakeApi(), home = fs.mkdtempSync(path.join(os.tmpdir(), 'robby-cc-')), work = path.join(home, 'work');
fs.mkdirSync(work);
const env = { PATH: process.env.PATH, HOME: home, ANTHROPIC_BASE_URL: api.url, ANTHROPIC_API_KEY: 'none-needed', DISABLE_AUTOUPDATER: '1', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', ROBBY_TOKEN: 'test' };
const hub = spawn(process.execPath, [path.join(root, 'hub/server.js'), '--port', '4919', '--folder', work], { env });
process.on('unhandledRejection', () => {});
await new Promise((ok) => hub.stdout.once('data', ok));

const headers = { authorization: 'Bearer test', 'content-type': 'application/json' }, events = [];
const post = (p, b) => fetch(`http://localhost:4919/api/${p}`, { method: 'POST', headers, body: JSON.stringify(b) });
fetch('http://localhost:4919/api/events?body=test', { headers }).then(async (r) => { const d = new TextDecoder(); let b = ''; for await (const c of r.body) { b += d.decode(c, { stream: true }); const x = b.split('\n\n'); b = x.pop(); x.filter((l) => l.startsWith('data: ')).forEach((l) => events.push(JSON.parse(l.slice(6)))); } }).catch(() => {});
const until = async (f, what) => { for (let i = 0; i < 1200; i++) { const v = f(); if (v) return v; await new Promise((r) => setTimeout(r, 25)); } throw new Error(`timed out: ${what}`); };
async function turn(text, how) {
  const n = events.length;
  await post('tell', { to: 'self', text, how });
  await until(() => events.slice(n).find((e) => { if (e.type === 'permission') post('permission', { id: e.id, behavior: 'allow' }); return e.type === 'rest' || e.type === 'failed'; }), text);
  return events.slice(n);
}
let bad = 0;
const check = (name, ok) => { console.log(`${ok ? 'ok    ' : 'FAILED'} ${name}`); if (!ok) bad++; };
try {
  check('answers', (await turn('hello', 'reply')).some((e) => e.type === 'text'));
  const asked = api.seen.filter((b) => b.stream).pop(), got = `${asked.model}, ${(asked.output_config || {}).effort}`;
  check(`thinks with Sonnet 5.6 at medium effort (${got})`, got === 'claude-sonnet-5-6, medium');
  check('asks before running a command, and runs it on a yes', (await turn('RUN: touch asked', 'reply')).some((e) => e.type === 'permission') && fs.existsSync(path.join(work, 'asked')));
  check('can\'t run anything nobody asked for', !(await turn('RUN: touch sneaky', 'own')).some((e) => e.type === 'permission') && !fs.existsSync(path.join(work, 'sneaky')));
  await turn('CALL: mcp__robby__remember {"text":"The kettle whistles in B flat","about":"kettle"}', 'own');
  check('can remember on his own', fs.existsSync(path.join(home, 'Robby/knows/kettle.md')));
} catch (e) { console.log(e.message); bad++; }
hub.kill(); api.server.close();
process.exit(bad ? 1 : 0);
