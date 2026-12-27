// A self-signed certificate, written out by hand so there's nothing to install.
// Phones and tablets only allow the camera and microphone on https pages, and this is what makes one.

import crypto from 'node:crypto';
import fs from 'node:fs';

const der = (tag, ...parts) => {
  const body = Buffer.concat(parts.map((p) => (Buffer.isBuffer(p) ? p : Buffer.from(p)))), n = body.length;
  return Buffer.concat([Buffer.from([tag, ...(n < 128 ? [n] : n < 256 ? [0x81, n] : [0x82, n >> 8, n & 255])]), body]);
};
const seq = (...p) => der(0x30, ...p);
const oid = (s) => { const [a, b, ...r] = s.split('.').map(Number); return der(0x06, [a * 40 + b, ...r.flatMap((n) => { const o = [n & 127]; while ((n >>= 7)) o.unshift((n & 127) | 128); return o; })]); };
const utc = (d) => der(0x17, `${d.toISOString().replace(/[-:T]/g, '').slice(2, 14)}Z`);
const pem = (b) => `-----BEGIN CERTIFICATE-----\n${b.toString('base64').match(/.{1,64}/g).join('\n')}\n-----END CERTIFICATE-----\n`;

export function makeCert(names, ips, now = new Date()) {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const algo = seq(oid('1.2.840.10045.4.3.2')); // ecdsa-with-SHA256
  const who = seq(der(0x31, seq(oid('2.5.4.3'), der(0x0c, 'Robby'))));
  const serial = crypto.randomBytes(12); serial[0] = (serial[0] & 0x7f) | 1;
  const alt = seq(...names.map((n) => der(0x82, n)), ...ips.map((ip) => der(0x87, ip.split('.').map(Number))));
  const ext = (id, value, critical) => seq(oid(id), ...(critical ? [der(0x01, [0xff])] : []), der(0x04, value));
  const tbs = seq(
    der(0xa0, der(0x02, [2])), der(0x02, serial), algo, who,
    seq(utc(new Date(now - 864e5)), utc(new Date(+now + 800 * 864e5))), who, // phones reject anything longer than 825 days
    publicKey.export({ type: 'spki', format: 'der' }),
    der(0xa3, seq(ext('2.5.29.17', alt), ext('2.5.29.19', seq(), true), ext('2.5.29.37', seq(oid('1.3.6.1.5.5.7.3.1'))))),
  );
  const sig = crypto.sign('sha256', tbs, privateKey);
  return { key: privateKey.export({ type: 'pkcs8', format: 'pem' }), cert: pem(seq(tbs, algo, der(0x03, [0], sig))) };
}

/** Reuse the last one while it still fits, so screens only have to be told once that it's all right. */
export function certFor(file, names, ips) {
  try {
    const c = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (ips.every((i) => c.ips.includes(i)) && new Date(new crypto.X509Certificate(c.cert).validTo) - Date.now() > 14 * 864e5) return c;
  } catch (e) { /* make one */ }
  const c = { ips, ...makeCert(names, ips) };
  fs.writeFileSync(file, JSON.stringify(c), { mode: 0o600 });
  return c;
}
