// Where replies come from. Each brain has ask(turn, hooks) and stop().
//   turn:  {text, photo: Blob|null}
//   hooks: {delta(text), doing(activity, detail)}

import { PERSONA } from './reply.js';

/** Hosted on claude.ai: asks Claude through the page's own permission, on the viewer's plan. */
export class HostedBrain {
  constructor(sample) { this.kind = 'hosted'; this.label = 'Claude'; this.sample = sample; this.history = []; }

  async ask({ text, photo }, { delta }) {
    this.abort = new AbortController();
    const limits = await this.sample.limits().catch(() => ({}));
    const seen = photo && limits.images;
    const input = [
      { role: 'user', content: `${PERSONA}\n\nReply "ready" if that's clear.` },
      { role: 'assistant', content: '[neutral] Ready.' },
      ...this.history,
      { role: 'user', content: seen ? `${text}\n\n(A webcam photo from this moment is attached.)` : text },
    ];
    const opts = { cache: false, modelTier: 'default', signal: this.abort.signal };
    if (seen) opts.images = [photo];
    let sent = 0;
    opts.onText = ({ text: all }) => { if (all.length > sent) { delta(all.slice(sent)); sent = all.length; } };
    const res = await this.sample(input, opts);
    if (res.text.length > sent) delta(res.text.slice(sent));
    this.history.push({ role: 'user', content: seen ? `${text}\n(You saw a webcam photo here.)` : text }, { role: 'assistant', content: res.text });
    this.history = this.history.slice(-24);
  }
  stop() { if (this.abort) this.abort.abort(); }
}

/** The local hub: talks to the API or to Claude Code, and to sessions on other machines. */
export class HubBrain {
  constructor(info, on) {
    this.kind = 'hub'; this.label = info.label; this.target = 'self'; this.turns = new Map(); this.n = 0;
    this.events = new EventSource('api/events');
    this.events.onmessage = (m) => {
      const e = JSON.parse(m.data);
      const turn = this.turns.get(e.turn);
      if (e.type === 'delta' && turn) turn.hooks.delta(e.text);
      else if (e.type === 'doing' && turn) turn.hooks.doing(e.activity, e.detail);
      else if (e.type === 'done' && turn) { this.turns.delete(e.turn); turn.done(); }
      else if (e.type === 'failed' && turn) { this.turns.delete(e.turn); turn.fail(new Error(e.message)); }
      else on(e);
    };
    this.events.onopen = () => on({ type: 'online' });
    this.events.onerror = () => {
      on({ type: 'offline' });
      this.turns.forEach((t) => t.fail(new Error('Lost touch with the hub.'))); this.turns.clear();
    };
  }

  async post(path, body) {
    const r = await fetch(`api/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const out = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(out.error || `The hub answered ${r.status}.`);
    return out;
  }

  /** Talking to another machine's session returns {relayed} instead of streaming a reply. */
  async ask({ text, photo }, hooks) {
    const turn = `t${Date.now()}-${++this.n}`;
    const image = photo ? await toBase64(photo) : null;
    if (this.target !== 'self') return this.post('relay', { session: this.target, text, image });
    const wait = new Promise((done, fail) => this.turns.set(turn, { hooks, done, fail }));
    wait.catch(() => {});
    try { await this.post('say', { turn, text, image }); } catch (e) { this.turns.delete(turn); throw e; }
    return wait;
  }
  stop() { this.post('stop', {}).catch(() => {}); }
}

/** No Claude attached. Lets the face be tried anywhere, and says plainly that it's a recording. */
export class DemoBrain {
  constructor() { this.kind = 'demo'; this.label = 'Demo'; this.i = 0; }
  async ask({ photo }, { delta }) {
    const lines = [
      '[happy] Hello! [oops] I should say, this is a demo, so I\'m reading from a script. [curious] Connect me to Claude and I\'ll actually answer you.',
      '[curious] I heard you, but nobody\'s home upstairs yet. [skeptical] These lines were written ahead of time. [proud] The eyebrows are all mine, though.',
      `${photo ? '[surprised] I just took a photo. That was the blink. [neutral] In demo mode it goes nowhere.' : '[neutral] Turn my eyes on and I\'ll follow you around the room.'} [wink] See the readme for the rest.`,
    ];
    const text = lines[this.i++ % lines.length];
    this.dead = false;
    await sleep(1100);
    for (const bit of text.match(/.{1,9}/g)) { if (this.dead) return; delta(bit); await sleep(28); }
  }
  stop() { this.dead = true; }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export function toBase64(blob) {
  return new Promise((done, fail) => { const r = new FileReader(); r.onload = () => done(r.result.split(',')[1]); r.onerror = fail; r.readAsDataURL(blob); });
}
