// Robby reached from outside: through a tunnel, in a codespace, and signing in from his screen.

import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const folder = (name) => fs.mkdtempSync(path.join(os.tmpdir(), name));

/** Start a hub, and join it the way a phone would: by typing what it printed. */
async function hub(t, port, { env = {}, flags = ['--demo'] } = {}) {
  const p = spawn(process.execPath, [path.join(root, 'hub/server.js'), '--port', String(port), '--home', folder('robby-'), ...flags], { env: { ...process.env, CODESPACES: '', ...env } });
  t.after(() => p.kill());
  let printed = '';
  await new Promise((ok) => p.stdout.on('data', (d) => { printed += d; if (/(The code is|Memories in[^]*\n\n)/.test(printed)) ok(); }));
  const base = `http://localhost:${port}`, digits = /(?:The code is|Code to type in) +(\d{6})/.exec(printed)[1];
  const via = { 'x-forwarded-host': 'robby.example', 'x-forwarded-proto': 'https', origin: 'https://robby.example' };
  const post = (where, body, headers) => fetch(base + where, { method: 'POST', headers: { ...via, ...headers }, body: JSON.stringify(body) });
  const join = async () => (await post('/api/pair', { code: digits })).headers.get('set-cookie');
  return { base, printed, digits, via, post, join };
}

test('coming in through a tunnel takes the code, even though it arrives from this computer', async (t) => {
  const { base, digits, via, post, join } = await hub(t, 4916);
  assert.equal((await fetch(base, { headers: via })).headers.get('set-cookie'), null);
  assert.equal((await post('/api/pair', { code: digits }, { origin: 'https://evil.example' })).status, 403);
  const given = await join(); assert.match(given, /; Secure/);
  const hello = async (origin) => (await fetch(`${base}/api/hello`, { headers: { ...via, cookie: given.split(';')[0], origin } })).status;
  assert.deepEqual([await hello('https://robby.example'), await hello('http://localhost:4916'), await hello('https://evil.example')], [200, 200, 401]);
});

test('in a codespace he gives his web address and trusts nobody without the code', async (t) => {
  const { base, printed } = await hub(t, 4917, { env: { CODESPACES: 'true', CODESPACE_NAME: 'tidy-robot-42', GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN: 'app.github.dev' } });
  assert.match(printed, /https:\/\/tidy-robot-42-4917\.app\.github\.dev\n +Code to type in +\d{6}/);
  assert.equal((await fetch(base)).headers.get('set-cookie'), null);
});

test('Claude Code can be signed in from his screen', { skip: process.platform === 'win32' }, async (t) => {
  // A stand-in that talks the way `claude auth` does.
  const dir = folder('claude-'), mark = path.join(dir, 'signed-in'), link = 'https://claude.ai/oauth/authorize?x=1';
  fs.writeFileSync(path.join(dir, 'claude'), `#!/bin/sh
case "$1 $2" in
  "auth status") if [ -f ${mark} ]; then echo '{"loggedIn": true}'; else echo '{"loggedIn": false}'; exit 1; fi ;;
  "auth login") printf "If the browser didn't open, visit:\\n${link}\\nPaste code here if prompted > "; read typed
    if [ "$typed" = good-one ]; then touch ${mark}; else echo "Couldn't log in: wrong code"; exit 1; fi ;;
  *) echo "1.0" ;;
esac
`, { mode: 0o755 });
  const { base, via, post, join } = await hub(t, 4918, { flags: [], env: { PATH: `${dir}:${process.env.PATH}` } });
  assert.equal((await post('/api/signin', {})).status, 401);
  const me = { cookie: (await join()).split(';')[0] };
  const needed = async () => (await (await fetch(`${base}/api/hello`, { headers: { ...via, ...me } })).json()).signin;
  assert.equal(await needed(), true);
  assert.deepEqual(await (await post('/api/signin', {}, me)).json(), { link });
  assert.equal((await (await post('/api/signin/code', { code: 'bad-one' }, me)).json()).error, 'Couldn\'t log in: wrong code');
  await post('/api/signin', {}, me);
  assert.equal((await post('/api/signin/code', { code: ' good-one ' }, me)).status, 200);
  assert.equal(await needed(), false);
});
