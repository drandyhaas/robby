import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { ReplyStream, plain } from '../web/reply.js';
import { mouthAt } from '../web/face.js';
import { Manners, addressed } from '../web/manners.js';
import { makeCert } from '../hub/cert.js';
import { Memory } from '../hub/memory.js';
import { ClaudeCodeMind, harmless } from '../hub/mind.js';
import { headline, readHook } from '../hub/sessions.js';
import { withHooks, without, hooksFor } from '../bridge/connect.js';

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
test('[quiet] keeps everything after it unsaid, but the smile still shows', () => {
  const said = [], cues = [], felt = [];
  const s = new ReplyStream((p) => said.push(p.text), (c) => cues.push(c), (f) => felt.push(f));
  s.push('[company] [happy] [quiet] I will not say this. Or this.'); s.end();
  assert.deepEqual([said, cues, felt], [[], ['company', 'quiet'], ['happy']]);
  s.push('Back again.'); s.end();
  assert.deepEqual(said, ['Back again.']);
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
  assert.equal(twice.hooks.Stop.length, 2); assert.deepEqual(twice.permissions.allow, ['mcp__robby']);
  assert.deepEqual(without(twice), before);
});


// ---- manners

const MIN = 60e3, noon = new Date(2026, 5, 1, 12).getTime();
const at = (start = noon) => { const c = { t: start }; c.m = new Manners(() => c.t); c.go = (ms) => { c.t += ms; return c.m; }; return c; };

test('being talked to is not the same as being talked about', () => {
  for (const t of ['Robby what time is it', 'hey Robby', 'what do you think Robby', 'Robby is it raining', 'so Claude what next']) assert.equal(addressed(t), 'to', t);
  for (const t of ['I set up Robby yesterday', 'Robby is broken again', 'I was talking to Robby', 'Robby\'s eyes are funny', 'did you see what Robby did']) assert.equal(addressed(t), 'about', t);
  for (const t of ['robot vacuum', 'it is cloudy']) assert.equal(addressed(t), null, t);
});
test('he answers to his name, follows a conversation, and leaves other people\'s alone', () => {
  const c = at();
  assert.equal(c.m.heard('Robby what is a quark').how, 'reply');
  c.m.spoke('reply');
  assert.equal(c.go(5e3).heard('and how small is it').how, 'reply');
  c.m.sees(true); c.go(5 * MIN);
  assert.equal(c.m.heard('did you call the plumber').how, 'keep');
  assert.equal(c.go(3e3).heard('Robby is so quiet').how, 'consider');
  assert.match(c.m.note({ how: 'consider', why: 'x', eyes: true }), /did you call the plumber/);
  assert.doesNotMatch(c.m.note({ how: 'consider', why: 'x', eyes: true }), /plumber/, 'told once only');
});
test('after a few things that weren\'t for him he stops wondering whether they are', () => {
  const c = at();
  for (let i = 0; i < 3; i++) { assert.equal(c.go(10e3).heard('blah').how, 'consider'); c.m.passed(); }
  assert.equal(c.go(10e3).heard('blah').how, 'keep');
});
test('he waits for a gap, and lets a remark go if the moment passes', () => {
  const c = at();
  c.m.voices(); assert.equal(c.m.gate('reply', 0), 'wait'); assert.equal(c.m.gate('reply', 5e3), 'now');
  c.m.voices(); assert.equal(c.m.gate('own', 0), 'wait'); assert.equal(c.m.gate('own', 7e3), 'drop');
  assert.equal(c.go(10e3).gate('own', 0), 'now');
  c.m.unsaid.push('It smells like rain.');
  assert.match(c.m.note({ how: 'reply', why: 'x', eyes: true }), /nobody heard it: "It smells like rain/);
  assert.doesNotMatch(c.m.note({ how: 'reply', why: 'x', eyes: true }), /rain/);
});
test('when a remark falls flat he takes the hint', () => {
  const c = at();
  c.m.spoke('own'); c.go(30e3).tick();
  assert.equal(c.m.ignored, 1);
  assert.equal(c.go(12 * MIN).gate('own', 0), 'drop', 'ten minutes would have done before');
  assert.equal(c.go(10 * MIN).gate('own', 0), 'now');
  c.m.heard('Robby that was interesting'); assert.equal(c.m.ignored, 0);
});
test('hushed means hushed, until someone says his name', () => {
  const c = at(); c.m.hush(60);
  assert.equal(c.m.heard('what is the capital of peru').how, 'keep');
  assert.equal(c.m.gate('own', 0), 'drop'); assert.equal(c.m.announce('done'), 'show');
  assert.equal(c.m.heard('Robby you can talk again').how, 'reply');
});
test('news is for quiet moments, and is kept discreet in company', () => {
  const c = at();
  assert.equal(c.m.announce('done'), 'now');
  c.m.voices(); assert.equal(c.m.announce('done'), 'wait');
  c.m.sees(true); c.go(10e3); assert.equal(c.m.announce('done'), 'show'); assert.equal(c.m.announce('needs'), 'now');
});
test('he gets moments of his own, but not in the middle of things, and not for ever', () => {
  const c = at(), free = { here: true, busy: false, changed: false };
  assert.equal(c.go(5 * MIN).wonder(free), null);
  assert.equal(c.go(8 * MIN).wonder(free).how, 'own');
  assert.equal(c.go(5 * MIN).wonder({ ...free, changed: true }).how, 'own', 'something new comes sooner');
  c.m.voices(); assert.equal(c.go(30e3).wonder(free), null, 'people are talking');
  c.m.curiosity = 'off'; assert.equal(c.go(60 * MIN).wonder(free), null);
  const d = at(); let alone = 0; for (let i = 0; i < 20; i++) if (d.go(13 * MIN).wonder({ here: false })) alone++;
  assert.equal(alone, 3);
});
test('at the end of the day he sleeps on it, once', () => {
  const c = at(new Date(2026, 5, 1, 21).getTime());
  assert.match(c.go(65 * MIN).wonder({ here: false, asleep: true }).why, /Look back over today/);
  assert.equal(c.go(30 * MIN).wonder({ here: false, asleep: true }), null);
});

// ---- mind and memory

test('on his own he may look and learn, and nothing else', () => {
  for (const t of ['Read', 'WebSearch', 'mcp__robby__remember', 'Grep']) assert.ok(harmless(t), t);
  for (const t of ['Bash', 'Write', 'Edit', 'Agent', 'mcp__mail__send', 'KillShell', 'ReadWrite']) assert.ok(!harmless(t), t);
  const m = new ClaudeCodeMind({ on() {} });
  assert.equal(m.may('Bash').hookSpecificOutput.permissionDecision, 'deny');
  m.asked = true; assert.deepEqual(m.may('Bash'), {});
});
test('memories last, can be found, tidied, and truly forgotten', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'robby-mem-')); let day = new Date(2026, 11, 26, 9);
  const m = new Memory(dir, () => day);
  m.remember({ text: 'Andy likes strong coffee', about: 'Andy' });
  day = new Date(2026, 11, 27, 9);
  m.remember({ text: 'Andy is planning a surprise party', about: 'Andy' });
  const again = new Memory(dir, () => day); // a new session, same Robby
  assert.match(again.self(), /strong coffee/);
  assert.match(again.recall({ query: 'yesterday' }), /coffee/);
  assert.match(again.recall({ query: 'who drinks coffee' }), /\[knows\/andy\.md:3\]/);
  again.revise({ about: 'Andy', text: '- Likes coffee\n- Andy is planning a surprise party' });
  again.forget({ ids: ['knows/andy.md:4'] });
  const everything = fs.readdirSync(dir, { recursive: true }).filter((f) => String(f).endsWith('.md')).map((f) => fs.readFileSync(path.join(dir, String(f)), 'utf8')).join('');
  assert.doesNotMatch(everything, /surprise/); assert.match(everything, /strong coffee/);
  again.remember({ text: 'x', about: '../../escape' }); assert.ok(fs.existsSync(path.join(dir, 'knows', 'escape.md')));
  assert.match(again.forget({ ids: ['../../etc/passwd:1'] }), /couldn't find/);
});
test('his certificate is one that browsers can check', async () => {
  const c = makeCert(['localhost'], ['127.0.0.1']);
  const s = https.createServer(c, (q, r) => r.end('ok')); await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  const good = await new Promise((ok, no) => https.get({ host: '127.0.0.1', port: s.address().port, ca: c.cert }, (r) => ok(r.socket.authorized)).on('error', no));
  s.close(); assert.equal(good, true);
});

// ---- the running hub

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(f, what, ms = 8000) { const t = Date.now(); for (;;) { const v = f(); if (v) return v; if (Date.now() - t > ms) throw new Error(`timed out: ${what}`); await wait(25); } }
async function hub(t, port) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'robby-'));
  const p = spawn(process.execPath, [path.join(root, 'hub/server.js'), '--port', String(port), '--home', home, '--demo'], { env: { ...process.env, CODESPACES: '', ROBBY_TOKEN: 'secret' } });
  t.after(() => p.kill());
  await new Promise((ok) => p.stdout.once('data', ok));
  const base = `http://localhost:${port}`, h = { authorization: 'Bearer secret', 'content-type': 'application/json' };
  const stop = new AbortController(); t.after(() => stop.abort());
  const screen = async (id) => {
    const events = [];
    fetch(`${base}/api/events?body=${id}`, { headers: h, signal: stop.signal }).then(async (r) => { const d = new TextDecoder(); let b = ''; for await (const c of r.body) { b += d.decode(c, { stream: true }); const x = b.split('\n\n'); b = x.pop(); x.filter((l) => l.startsWith('data: ')).forEach((l) => events.push(JSON.parse(l.slice(6)))); } }).catch(() => {});
    await until(() => events.length, 'event stream');
    return events;
  };
  const post = (p2, body, headers = h) => fetch(base + p2, { method: 'POST', headers, body: JSON.stringify(body) });
  return { base, h, home, post, screen, events: await screen('one') };
}

test('only this computer\'s own page, introduced screens and token holders get in', async (t) => {
  const { base } = await hub(t, 4911);
  assert.equal((await fetch(`${base}/api/hello`)).status, 401);
  assert.equal((await fetch(`${base}/api/hello`, { headers: { authorization: 'Bearer nope' } })).status, 401);
  const cookie = (await fetch(base)).headers.get('set-cookie').split(';')[0];
  assert.equal((await fetch(`${base}/api/hello`, { headers: { cookie } })).status, 200);
  assert.equal((await fetch(`${base}/api/tell`, { method: 'POST', headers: { cookie, origin: 'https://evil.example' }, body: '{}' })).status, 401);
  assert.equal((await fetch(`${base}/api/pair`, { method: 'POST', body: '{"code":"12"}' })).status, 403);
  assert.equal((await fetch(`${base}/..%2fpackage.json`)).status, 404);
});

test('he is on one screen at a time, and moves when asked', async (t) => {
  const { post, screen, events } = await hub(t, 4915);
  const two = await screen('two');
  await post('/api/tell', { to: 'self', text: 'hi', how: 'reply' });
  await until(() => events.find((e) => e.type === 'rest'), 'a reply on the first screen');
  assert.ok(!two.some((e) => e.type === 'text'));
  await post('/api/here', { body: 'two' });
  await until(() => events.find((e) => e.type === 'here' && e.body === 'two'), 'the first screen hears he has moved');
  await post('/api/tell', { to: 'self', text: 'hi', how: 'reply' });
  await until(() => two.find((e) => e.type === 'text'), 'a reply on the second');
});

test('something said while a session works reaches it at the next step', async (t) => {
  const { post, events } = await hub(t, 4912);
  const ev = (hook_event_name, more) => post('/hook', { session_id: 's1', cwd: '/w/shop', hook_event_name, ...more }).then((r) => r.json());
  assert.deepEqual(await ev('PreToolUse', { tool_name: 'Bash', tool_input: { description: 'Run tests' } }), {});
  await post('/api/tell', { to: 's1', text: 'try port nine thousand' });
  const out = await ev('PostToolUse', { tool_name: 'Bash' });
  assert.match(out.hookSpecificOutput.additionalContext, /try port nine thousand/);
  assert.deepEqual(await ev('PostToolUse', { tool_name: 'Bash' }), {});
  await post('/api/tell', { to: 's1', text: 'one more thing' });
  assert.equal((await ev('Stop', { last_assistant_message: 'Ok.' })).decision, 'block');
  await until(() => events.some((e) => e.type === 'sessions' && e.list[0] && e.list[0].detail === 'Run tests'), 'state');
});

test('a terminal session can be him: wake up, speak, look, remember, hear and ask', async (t) => {
  const { post, events, home } = await hub(t, 4913);
  const b = spawn(process.execPath, [path.join(root, 'bridge/bridge.js')], { env: { ...process.env, ROBBY_HUB: 'http://localhost:4913', ROBBY_TOKEN: 'secret', ROBBY_MACHINE: 'desk', CLAUDE_PROJECT_DIR: '/w/shop', CLAUDE_CODE_SESSION_ID: 's9' } });
  t.after(() => b.kill());
  const got = []; readline.createInterface({ input: b.stdout }).on('line', (l) => got.push(JSON.parse(l)));
  let n = 0;
  const rpc = async (method, params) => { const id = ++n; b.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`); return (await until(() => got.find((m) => m.id === id), method)).result; };
  const call = (name, args = {}) => rpc('tools/call', { name, arguments: args });
  assert.ok((await rpc('initialize', { protocolVersion: '2025-06-18' })).capabilities.experimental['claude/channel']);
  b.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
  const s = await until(() => { const e = events.filter((x) => x.type === 'sessions').pop(); return e.list[0]; }, 'session');
  assert.deepEqual([s.id, s.name, s.machine, s.live], ['s9', 'shop', 'desk', true]);

  const names = (await rpc('tools/list')).tools.map((x) => x.name);
  assert.ok(names.includes('say') && names.includes('remember') && !names.includes('approve'));
  assert.match((await call('wake_up')).content[0].text, /You are Robby[\s\S]*Manners[\s\S]*Who I am/);
  await call('say', { text: 'Hi there', emotion: 'happy' });
  assert.equal((await until(() => events.find((e) => e.type === 'say'), 'say')).text, 'Hi there');
  await call('remember', { text: 'The desk lamp flickers', about: 'desk lamp' });
  assert.match(fs.readFileSync(path.join(home, 'knows/desk-lamp.md'), 'utf8'), /flickers/);

  const answer = async (i, out) => post('/api/answer', { id: (await until(() => events.filter((e) => e.type === 'ask')[i], 'ask')).id, ...out });
  let seen = call('look', { keep: 'my desk' }); await answer(0, { image: 'QUJD' });
  assert.equal((await seen).content[0].data, 'QUJD'); assert.equal(fs.readdirSync(path.join(home, 'photos')).length, 1);
  seen = call('look'); await answer(1, {}); assert.equal((await seen).isError, true, 'eyes off');

  await post('/api/tell', { to: 's9', text: 'stop that', note: '<room>x</room>' });
  assert.match((await until(() => got.find((m) => m.method === 'notifications/claude/channel'), 'heard')).params.content, /stop that$/);

  b.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/claude/channel/permission_request', params: { request_id: 'abcde', tool_name: 'Bash', description: 'd', input_preview: '{}' } })}\n`);
  await post('/api/permission', { id: (await until(() => events.find((e) => e.type === 'permission'), 'permission')).id, behavior: 'deny' });
  assert.deepEqual((await until(() => got.find((m) => m.method === 'notifications/claude/channel/permission'), 'verdict')).params, { request_id: 'abcde', behavior: 'deny' });

  // After /clear the session has a new id and the same bridge.
  const from = { 'x-robby-machine': 'desk', authorization: 'Bearer secret' };
  await post('/hook', { session_id: 's9', cwd: '/w/shop', hook_event_name: 'SessionEnd', reason: 'clear' }, from);
  await post('/hook', { session_id: 's10', cwd: '/w/shop', hook_event_name: 'UserPromptSubmit' }, from);
  const after = await until(() => { const l = events.filter((x) => x.type === 'sessions').pop().list; return l.some((x) => x.id === 's10') && l; }, 'new id');
  assert.deepEqual(after.map((x) => [x.id, x.live]), [['s10', true]]);
});
