// Where Robby's thoughts come from. Each mind has tell(message) and stop(), and reports back
// through on(event):  {type:'text', text}  {type:'doing', activity, detail}
//                     {type:'rest'} when a turn is over   {type:'failed', message}
//   message: {text, note, photo: Blob|null, how: 'reply'|'consider'|'own'}

import { SOLO } from './persona.js';

/** The hub, which holds a Claude Code session and knows about others. */
export class HubMind {
  constructor(info, body, on) {
    this.kind = 'hub'; this.info = info; this.body = body; this.target = 'self';
    this.events = new EventSource(`api/events?body=${body}`);
    this.events.onmessage = (m) => on(JSON.parse(m.data));
    this.events.onopen = () => on({ type: 'online' });
    this.events.onerror = () => on({ type: 'offline' });
  }
  async post(path, data) {
    const r = await fetch(`api/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(Object.assign({ body: this.body }, data)) });
    const out = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(out.error || `The hub answered ${r.status}.`);
    return out;
  }
  async tell({ text, note, photo, how }) {
    return this.post('tell', { to: this.target, text, note, how, image: photo ? await toBase64(photo) : null });
  }
  /** "I'm on this screen now." */
  here() { this.post('here', {}).catch(() => {}); }
  stop() { this.post('stop', {}).catch(() => {}); }
}

/** The page by itself on claude.ai: asks Claude through the page's own permission. */
export class HostedMind {
  constructor(sample, on) { this.kind = 'hosted'; this.sample = sample; this.on = on; this.history = []; this.target = 'self'; }
  here() {}
  async tell({ text, note, photo }) {
    this.stop();
    const abort = (this.abort = new AbortController());
    const limits = await this.sample.limits().catch(() => ({}));
    const seen = photo && limits.images;
    const said = `${note}\n\n${text || '(No one has said anything.)'}`;
    const input = [
      { role: 'user', content: `${SOLO}\n\nReply "ready" if that's clear.` }, { role: 'assistant', content: '[neutral] Ready.' },
      ...this.history, { role: 'user', content: seen ? `${said}\n\n(A photo from your eyes, just now, is attached.)` : said },
    ];
    const opts = { cache: false, modelTier: 'default', signal: abort.signal };
    if (seen) opts.images = [photo];
    let sent = 0;
    const pass = (all) => { if (this.abort === abort && all.length > sent) { this.on({ type: 'text', text: all.slice(sent) }); sent = all.length; } };
    opts.onText = (t) => pass(t.text);
    this.on({ type: 'doing', activity: 'thinking' });
    try {
      const res = await this.sample(input, opts);
      pass(res.text);
      this.history.push({ role: 'user', content: said }, { role: 'assistant', content: res.text });
      this.history = this.history.slice(-24);
      if (this.abort === abort) this.on({ type: 'rest' });
    } catch (e) { if (this.abort === abort) this.on({ type: 'failed', message: e.message, code: e.code }); }
  }
  stop() { if (this.abort) { const a = this.abort; this.abort = null; a.abort(); } }
}

/** Nobody home. Lets the face be tried anywhere, and says plainly that it's a recording. */
export class DemoMind {
  constructor(on) { this.kind = 'demo'; this.on = on; this.i = 0; this.target = 'self'; }
  here() {}
  async tell({ how }) {
    const run = (this.run = {});
    const lines = [
      '[happy] Hello! [oops] I should say, these lines were written ahead of time. [curious] Connect me to Claude Code and I\'ll really answer.',
      '[curious] I heard you, but nobody\'s home upstairs yet. [proud] The eyebrows are all mine, though.',
    ];
    const text = how === 'reply' ? lines[this.i++ % lines.length] : '[curious] [quiet]';
    this.on({ type: 'doing', activity: 'thinking' });
    await sleep(900);
    for (const bit of text.match(/.{1,9}/g)) { if (this.run !== run) return; this.on({ type: 'text', text: bit }); await sleep(25); }
    this.on({ type: 'rest' });
  }
  stop() { this.run = null; }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export function toBase64(blob) {
  return new Promise((done, fail) => { const r = new FileReader(); r.onload = () => done(r.result.split(',')[1]); r.onerror = fail; r.readAsDataURL(blob); });
}
