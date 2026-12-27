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

/** This computer, by a local name too, which defeats DNS rebinding. */
export function isLocal(req) {
  return /^(::1|127\.|::ffff:127\.)/.test(req.socket.remoteAddress || '') && /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(req.headers.host || '');
}
function ownPage(req) { const o = req.headers.origin; return !o || o === `http://${req.headers.host}` || o === `https://${req.headers.host}`; }
function same(a, b) { const x = Buffer.from(String(a)), y = Buffer.from(b); return x.length === y.length && crypto.timingSafeEqual(x, y); }
function load(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')).token; } catch (e) { /* first run */ }
  const token = crypto.randomBytes(18).toString('base64url');
  fs.writeFileSync(file, JSON.stringify({ token }, null, 2), { mode: 0o600 });
  return token;
}
