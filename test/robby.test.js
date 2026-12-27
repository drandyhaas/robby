import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { ReplyStream, plain } from '../web/reply.js';
import { mouthAt } from '../web/face.js';
import { headline, readHook } from '../hub/sessions.js';
import { withHooks, without, hooksFor } from '../bridge/connect.js';
import { fakeApi } from './fake-api.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const pieces = (text, size) => { const out = []; const s = new ReplyStream((p) => out.push([p.emotion, p.text])); for (let i = 0; i < text.length; i += size) s.push(text.slice(i, i + size)); s.end(); return out; };

test('a reply splits into sentences with feelings, however it is chunked', () => {
  const text = '[curious] What\'s that? [happy] Oh, Dr. Who at 3.5 stars! I like it.\n[wink] Bye';
  const want = [['curious', 'What\'s that?'], ['happy', 'Oh, Dr. Who at 3.5 stars!'], ['happy', 'I like it.'], ['wink', 'Bye']];
  for (const size of [1, 2, 3, 7, 500]) assert.deepEqual(pieces(text, size), want, `chunks of ${size}`);
});
test('unknown feelings are dropped and markdown is not read aloud', () => {
  assert.deepEqual(pieces('[smug] **Sure**, use `ls`.', 4), [[null, 'Sure, use ls.']]);
  assert.equal(plain('[happy] Hi [sad] there'), 'Hi there');
});
test('lips close on m, b and p, and open on vowels', () => {
  assert.equal(mouthAt('mama', 0)[0], 0);
  assert.ok(mouthAt('mama', 1)[0] > 0.7);
});
test('a written answer becomes one speakable line', () => {
  assert.equal(headline('## Done\n\nI fixed **the parser** in `a.js`. All 12 tests pass. More detail follows.\n```js\nx\n```'), 'I fixed the parser in a.js. All 12 tests pass.');
  assert.equal(headline(''), '');
});
test('hooks map to what the face shows', () => {
  assert.equal(readHook({ hook_event_name: 'PreToolUse', tool_name: 'Read', tool_input: { file_path: 'C:\\x\\app.js' } }).detail, 'Reading app.js');
  assert.equal(readHook({ hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'rm x' } }).activity, 'waiting');
  assert.equal(readHook({ hook_event_name: 'PreToolUse', tool_name: 'mcp__robby__say' }), null);
});
test('connecting keeps other hooks, does not pile up, and undoes cleanly', () => {
  const before = { model: 'opus', hooks: { Stop: [{ hooks: [{ type: 'command', command: 'beep' }] }] } };
  const once = withHooks(before, hooksFor('http://h:1', 't', 'm'));
  const twice = withHooks(once, hooksFor('http://h:1', 't', 'm'));
  assert.equal(twice.hooks.Stop.length, 2);
  assert.deepEqual(without(twice), before);
});

// ---- the running hub

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(f, what, ms = 8000) { const t = Date.now(); for (;;) { const v = f(); if (v) return v; if (Date.now() - t > ms) throw new Error(`timed out: ${what}`); await wait(25); } }
async function hub(t, port, extra = {}, args = ['--brain', 'demo']) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'robby-'));
  const p = spawn(process.execPath, [path.join(root, 'hub/server.js'), '--port', String(port), ...args], { env: { ...process.env, HOME: home, FACE_TOKEN: 'secret', ...extra } });
  t.after(() => p.kill());
  await new Promise((ok) => p.stdout.once('data', ok));
  const base = `http://localhost:${port}`, h = { authorization: 'Bearer secret', 'content-type': 'application/json' };
  const events = [];
  const stop = new AbortController(); t.after(() => stop.abort());
  fetch(`${base}/api/events`, { headers: h, signal: stop.signal }).then(async (r) => { const d = new TextDecoder(); let b = ''; for await (const c of r.body) { b += d.decode(c, { stream: true }); const x = b.split('\n\n'); b = x.pop(); x.filter((l) => l.startsWith('data: ')).forEach((l) => events.push(JSON.parse(l.slice(6)))); } }).catch(() => {});
  await until(() => events.length, 'event stream');
  const post = (p2, body, headers = h) => fetch(base + p2, { method: 'POST', headers, body: JSON.stringify(body) });
  return { base, h, events, post };
}

test('only this laptop\'s own page and token holders get in', async (t) => {
  const { base } = await hub(t, 4911);
  assert.equal((await fetch(`${base}/api/hello`)).status, 401);
  assert.equal((await fetch(`${base}/api/hello`, { headers: { authorization: 'Bearer nope' } })).status, 401);
  const cookie = (await fetch(base)).headers.get('set-cookie').split(';')[0];
  assert.equal((await fetch(`${base}/api/hello`, { headers: { cookie } })).status, 200);
  assert.equal((await fetch(`${base}/api/say`, { method: 'POST', headers: { cookie, origin: 'https://evil.example' }, body: '{}' })).status, 401);
  assert.equal((await fetch(`${base}/..%2fpackage.json`)).status, 404);
});

test('something said while a session works reaches it at the next step', async (t) => {
  const { post, events } = await hub(t, 4912);
  const ev = (hook_event_name, more) => post('/hook', { session_id: 's1', cwd: '/w/shop', hook_event_name, ...more }).then((r) => r.json());
  assert.deepEqual(await ev('PreToolUse', { tool_name: 'Bash', tool_input: { description: 'Run tests' } }), {});
  await post('/api/relay', { session: 's1', text: 'try port nine thousand' });
  const out = await ev('PostToolUse', { tool_name: 'Bash' });
  assert.match(out.hookSpecificOutput.additionalContext, /try port nine thousand/);
  assert.deepEqual(await ev('PostToolUse', { tool_name: 'Bash' }), {});
  await post('/api/relay', { session: 's1', text: 'one more thing' });
  assert.equal((await ev('Stop', { last_assistant_message: 'Ok.' })).decision, 'block');
  assert.ok(events.some((e) => e.type === 'sessions' && e.list[0] && e.list[0].detail === 'Run tests'));
});

test('the bridge lets a session speak, look, hear and ask', async (t) => {
  const { post, events } = await hub(t, 4913);
  const b = spawn(process.execPath, [path.join(root, 'bridge/bridge.js')], { env: { ...process.env, FACE_HUB: 'http://localhost:4913', FACE_TOKEN: 'secret', FACE_MACHINE: 'desk', CLAUDE_PROJECT_DIR: '/w/shop', CLAUDE_CODE_SESSION_ID: 's9' } });
  t.after(() => b.kill());
  const got = []; readline.createInterface({ input: b.stdout }).on('line', (l) => got.push(JSON.parse(l)));
  const rpc = (o) => b.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...o })}\n`);
  rpc({ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } }); rpc({ method: 'notifications/initialized' });
  assert.ok((await until(() => got.find((m) => m.id === 1), 'initialize')).result.capabilities.experimental['claude/channel']);
  const s = await until(() => { const e = events.filter((x) => x.type === 'sessions').pop(); return e.list[0]; }, 'session');
  assert.deepEqual([s.id, s.name, s.machine, s.live], ['s9', 'shop', 'desk', true]);

  rpc({ id: 2, method: 'tools/call', params: { name: 'say', arguments: { text: 'Hi there', emotion: 'happy' } } });
  assert.equal((await until(() => events.find((e) => e.type === 'speak'), 'speak')).text, 'Hi there');

  rpc({ id: 3, method: 'tools/call', params: { name: 'look', arguments: {} } });
  await post('/api/frame', { id: (await until(() => events.find((e) => e.type === 'look'), 'look')).id, image: 'QUJD' });
  assert.equal((await until(() => got.find((m) => m.id === 3), 'photo')).result.content[0].data, 'QUJD');
  rpc({ id: 4, method: 'tools/call', params: { name: 'look', arguments: {} } });
  await post('/api/frame', { id: (await until(() => events.filter((e) => e.type === 'look')[1], 'second look')).id, image: null });
  assert.equal((await until(() => got.find((m) => m.id === 4), 'refusal')).result.isError, true);

  await post('/api/relay', { session: 's9', text: 'stop that' });
  assert.equal((await until(() => got.find((m) => m.method === 'notifications/claude/channel'), 'heard')).params.content, 'stop that');

  rpc({ method: 'notifications/claude/channel/permission_request', params: { request_id: 'abcde', tool_name: 'Bash', description: 'd', input_preview: '{}' } });
  const ask = await until(() => events.find((e) => e.type === 'permission'), 'ask');
  await post('/api/permission', { id: ask.id, session: 's9', behavior: 'deny' });
  assert.deepEqual((await until(() => got.find((m) => m.method === 'notifications/claude/channel/permission'), 'verdict')).params, { request_id: 'abcde', behavior: 'deny' });

  // After /clear the session has a new id and the same bridge.
  const from = { 'x-face-machine': 'desk', authorization: 'Bearer secret' };
  await post('/hook', { session_id: 's9', cwd: '/w/shop', hook_event_name: 'SessionEnd', reason: 'clear' }, from);
  await post('/hook', { session_id: 's10', cwd: '/w/shop', hook_event_name: 'UserPromptSubmit' }, from);
  const after = await until(() => { const l = events.filter((x) => x.type === 'sessions').pop().list; return l.some((x) => x.id === 's10') && l; }, 'new id');
  assert.deepEqual(after.map((x) => [x.id, x.live]), [['s10', true]]);
});

test('the API brain streams, sends the photo once, and keeps only words after', async (t) => {
  const api = await fakeApi(); t.after(() => api.server.close());
  const { post, events } = await hub(t, 4914, { ANTHROPIC_API_KEY: 'k', ANTHROPIC_BASE_URL: api.url }, ['--brain', 'api']);
  for (const [turn, image] of [['a', 'QUJD'], ['b', null]]) { await post('/api/say', { turn, text: 'hello', image }); await until(() => events.find((e) => e.type === 'done' && e.turn === turn), turn); }
  assert.match(events.filter((e) => e.turn === 'a' && e.type === 'delta').map((e) => e.text).join(''), /I saw a photo/);
  assert.equal(JSON.stringify(api.seen[1].messages).includes('QUJD'), false);
  assert.equal(api.seen[1].messages.length, 3);
});
