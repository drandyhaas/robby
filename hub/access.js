// Who may talk to the hub.
//
// Programs bring the token. Screens get a cookie: straight away on this computer, or after typing
// the six-digit code this computer shows. Web pages from anywhere else get nothing.

import crypto from 'node:crypto';
import fs from 'node:fs';

export class Access {
  constructor(file) {
    this.token = process.env.ROBBY_TOKEN || load(file);
    this.newCode();
  }
  newCode() { this.code = String(crypto.randomInt(0, 1e6)).padStart(6, '0'); this.wrong = 0; }

  allowed(req) {
    const given = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    if (same(given, this.token)) return !req.headers.origin; // for programs, not for web pages
    const cookie = /(?:^|;\s*)robby=([\w-]+)/.exec(req.headers.cookie || '');
    return !!cookie && same(cookie[1], this.token) && ownPage(req);
  }
  cookie(secure) { return `robby=${this.token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=31536000${secure ? '; Secure' : ''}`; }

  /** Five wrong guesses and the code changes, so it can't be found by trying them all. */
  pair(req, code) {
    if (!ownPage(req)) return false;
    if (same(String(code || '').replace(/\D/g, ''), this.code)) { this.newCode(); return true; }
    if (++this.wrong >= 5) { this.newCode(); console.log(`  Too many wrong codes. The new one is ${this.code}`); }
    return false;
  }
}

/**
 * This computer, by a local name too, which defeats DNS rebinding. A tunnel or a cloud computer's web
 * address also arrives from here, but it says it was forwarded, and whoever is behind it needs the code.
 */
export function isLocal(req) {
  return !forwarded(req) && /^(::1|127\.|::ffff:127\.)/.test(req.socket.remoteAddress || '') && /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(req.headers.host || '');
}
export const isSecure = (req) => !!req.socket.encrypted || /^https/i.test(req.headers['x-forwarded-proto'] || '');
const forwarded = (req) => ['forwarded', 'x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto'].some((h) => h in req.headers);

/** Is this from a page Robby served? Behind a tunnel, his address may be in another header, or the tunnel may call him localhost. */
function ownPage(req) {
  const from = req.headers.origin; if (!from) return true;
  const hosts = [req.headers.host];
  if (forwarded(req)) hosts.push(req.headers['x-forwarded-host'], `localhost:${req.socket.localPort}`);
  return hosts.some((h) => h && (from === `http://${h}` || from === `https://${h}`));
}
function same(a, b) { const x = Buffer.from(String(a)), y = Buffer.from(b); return x.length === y.length && crypto.timingSafeEqual(x, y); }
function load(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')).token; } catch (e) { /* first run */ }
  const token = crypto.randomBytes(18).toString('base64url');
  fs.writeFileSync(file, JSON.stringify({ token }, null, 2), { mode: 0o600 });
  return token;
}
