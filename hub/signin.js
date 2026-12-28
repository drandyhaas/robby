// Signing Claude Code in from Robby's screen, for when his computer has no handy keyboard or is in the cloud.
// Claude Code does the signing in. This passes its link to the screen, and the code you get back to it.

import { execFile, spawn } from 'node:child_process';

const OURS = /^https:\/\/([\w-]+\.)*(claude\.ai|claude\.com|anthropic\.com)\//;

export class SignIn {
  constructor({ done }) { this.done = done; this.needed = false; }

  /** Is anyone signed in? If Claude Code can't say, assume so, and let it speak for itself later. */
  check() {
    return new Promise((ok) => execFile('claude', ['auth', 'status'], { timeout: 20e3, shell: process.platform === 'win32' }, (err, out) => {
      try { this.needed = JSON.parse(out).loggedIn === false; } catch (e) { this.needed = false; }
      ok(this.needed);
    }));
  }

  /** Start, and give back the link to open. */
  begin() {
    this.cancel();
    const p = (this.proc = spawn('claude', ['auth', 'login'], { stdio: 'pipe', shell: process.platform === 'win32', env: { ...process.env, BROWSER: 'true' } }));
    this.timer = setTimeout(() => this.cancel(), 15 * 60e3); this.timer.unref();
    this.said = '';
    p.stdin.on('error', () => {});
    return new Promise((ok, fail) => {
      const hear = (d) => { this.said += d; const link = (this.said.match(/https:\/\/\S+(?=\s)/g) || []).find((l) => OURS.test(l)); if (link) ok(link); };
      p.stdout.on('data', hear); p.stderr.on('data', hear);
      p.on('error', () => fail(new Error('Claude Code isn\'t installed on this computer.')));
      p.on('close', () => fail(new Error(this.last())));
    });
  }

  /** The code from Claude's page. */
  async finish(code) {
    const p = this.proc, clean = String(code || '').trim();
    if (!p || p.exitCode !== null) throw new Error('That link has expired. Here\'s a new one.');
    if (!/^[\x21-\x7e]{6,2000}$/.test(clean)) throw new Error('That doesn\'t look like the code.');
    this.said = '';
    const ended = new Promise((ok) => p.on('close', ok));
    p.stdin.write(`${clean}\n`);
    await Promise.race([ended, new Promise((ok) => setTimeout(ok, 40e3).unref())]);
    if (await this.check()) throw new Error(this.last());
    this.cancel(); this.done();
  }

  last() { return (this.said || '').trim().split('\n').pop().replace(/^Paste code here.*?>\s*/, '').slice(0, 200) || 'That didn\'t work. Try again.'; }
  cancel() { clearTimeout(this.timer); if (this.proc) this.proc.kill(); this.proc = null; }
}
