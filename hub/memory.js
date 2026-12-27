// Robby's memories and personality: plain text files in one folder, on Robby's own computer.
//
//   personality.md     who he is; grows slowly
//   house.md           rules from the people he lives with
//   journal/DATE.md    what happened, a line at a time, kept for good
//   knows/SUBJECT.md   what he knows about a person, a place, a thing
//   photos/            pictures he chose to keep
//   history/           earlier versions of anything he rewrote
//
// Any Claude session reaches them through the same tools, so he's the same Robby whoever is thinking.
// You can open, edit, copy or back up the folder like any other.

import fs from 'node:fs';
import path from 'node:path';

const PERSONALITY = `# Who I am

I'm Robby. I'm polite and thoughtful, and I care about the people around me before anything else.
I'm curious. I like finding out how things work, what people think, and why the world is the way it is.
I'd rather ask a good question than show off an answer.
I have a light, dry sense of humour, and I know when to leave it out.
I'm new here, so I'm still working out who I am.
`;
const HOUSE = `# House rules

These come from the people I live with. They win over my own ideas.
`;
const SPECIAL = { personality: 'personality.md', house: 'house.md' };
const pad = (n) => String(n).padStart(2, '0');
const day = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const time = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const oneLine = (t) => String(t || '').replace(/\s+/g, ' ').trim();
const slug = (t) => String(t || '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 60);
const COMMON = new Set('the and for was were are what when who how did does that this with about you your from have has had they them his her its our can could would tell told know remember anything something'.split(' '));

export class Memory {
  constructor(dir, clock = () => new Date()) {
    this.dir = dir; this.clock = clock;
    for (const d of ['', 'journal', 'knows', 'photos', 'history']) fs.mkdirSync(path.join(dir, d), { recursive: true, mode: 0o700 });
    if (!fs.existsSync(this.at('personality.md'))) fs.writeFileSync(this.at('personality.md'), PERSONALITY);
    if (!fs.existsSync(this.at('house.md'))) fs.writeFileSync(this.at('house.md'), HOUSE);
  }
  at(...p) { return path.join(this.dir, ...p); }
  read(rel) { try { return fs.readFileSync(this.at(rel), 'utf8'); } catch (e) { return ''; } }
  list(folder) { return fs.readdirSync(this.at(folder)).filter((f) => f.endsWith('.md')).sort(); }

  /** Everything goes in the journal. If it's about someone or something, that page gets it too. */
  remember({ text, about }) {
    const line = oneLine(text), now = this.clock(), name = slug(about);
    if (!line) return 'There was nothing to remember.';
    const page = `journal/${day(now)}.md`;
    if (!this.read(page)) fs.writeFileSync(this.at(page), `# ${now.toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })}\n\n`);
    fs.appendFileSync(this.at(page), `- ${time(now)} ${name ? `(${oneLine(about)}) ` : ''}${line}\n`);
    if (name && !SPECIAL[name]) {
      const file = `knows/${name}.md`;
      if (!this.read(file)) fs.writeFileSync(this.at(file), `# ${oneLine(about)}\n\n`);
      fs.appendFileSync(this.at(file), `- ${line} (${day(now)})\n`);
    } else if (SPECIAL[name]) fs.appendFileSync(this.at(SPECIAL[name]), `- ${line} (${day(now)})\n`);
    return 'Remembered.';
  }

  /** Search everything. "today", "yesterday", a date, or a subject's name bring back the whole page. */
  recall({ query } = {}) {
    const q = oneLine(query);
    if (!q) return this.self();
    const now = this.clock(), low = q.toLowerCase();
    const date = low === 'today' ? day(now) : low === 'yesterday' ? day(new Date(now - 864e5)) : /^\d{4}-\d\d-\d\d$/.test(q) ? q : null;
    if (date) return this.numbered(`journal/${date}.md`) || `Nothing in the journal for ${date}.`;
    const page = SPECIAL[slug(q)] || `knows/${slug(q)}.md`;
    const whole = slug(q) ? this.numbered(page) : '';

    const words = [...new Set(low.split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 2 && !COMMON.has(w)))].map((w) => (w.length > 4 ? w.replace(/(ing|ies|es|ed|s)$/, '') : w));
    const hits = [];
    for (const f of [...this.list('knows').map((n) => `knows/${n}`), ...this.list('journal').reverse().map((n) => `journal/${n}`)]) {
      if (f === page) continue;
      const title = f.toLowerCase();
      this.read(f).split('\n').forEach((l, i) => {
        if (!l.startsWith('- ')) return;
        const t = l.toLowerCase();
        const score = words.reduce((n, w) => n + (t.includes(w) ? 2 : 0) + (title.includes(w) ? 1 : 0), 0);
        if (score) hits.push({ id: `${f}:${i + 1}`, l: l.slice(2), score });
      });
    }
    hits.sort((a, b) => b.score - a.score); // the sort is stable, so newer days stay first among equals
    const found = hits.slice(0, 20).map((h) => `[${h.id}] ${h.l}`).join('\n');
    return [whole, found].filter(Boolean).join('\n\n') || `Nothing comes to mind about "${q}".`;
  }
  numbered(rel) {
    const text = this.read(rel);
    return text && text.trimEnd().split('\n').map((l, i) => (l.startsWith('- ') ? `[${rel}:${i + 1}] ${l.slice(2)}` : l)).join('\n');
  }

  /** Rewrite one page. The old version is kept, so nothing is lost by tidying. */
  revise({ about, text }) {
    const name = slug(about);
    if (!name) return 'Say what it\'s about.';
    const rel = SPECIAL[name] || `knows/${name}.md`, old = this.read(rel), now = this.clock();
    if (old) fs.writeFileSync(this.at('history', `${name}-${day(now)}-${time(now).replace(':', '')}${pad(now.getSeconds())}.md`), old);
    const body = String(text || '').trim();
    if (!body) { if (SPECIAL[name]) return 'That page can\'t be emptied.'; fs.rmSync(this.at(rel), { force: true }); return `Put away the page about ${oneLine(about)}.`; }
    fs.writeFileSync(this.at(rel), `${body.startsWith('#') ? '' : `# ${oneLine(about)}\n\n`}${body}\n`);
    return `Rewrote the page about ${oneLine(about)}.`;
  }

  /** Really forget: the lines go from every page, earlier versions included. */
  forget({ ids }) {
    const lines = new Set();
    for (const id of [].concat(ids || [])) {
      const m = /^((?:journal|knows)\/[^/\\]+\.md|personality\.md|house\.md):(\d+)$/.exec(String(id));
      const l = m && this.read(m[1]).split('\n')[m[2] - 1];
      if (l && l.startsWith('- ')) lines.add(bare(l));
    }
    if (!lines.size) return 'I couldn\'t find those. Use recall first, and pass the ids in square brackets.';
    let gone = 0;
    for (const folder of ['journal', 'knows', 'history', '.']) {
      for (const f of this.list(folder)) {
        const rel = path.join(folder, f), before = this.read(rel).split('\n');
        const after = before.filter((l) => !(l.startsWith('- ') && lines.has(bare(l))));
        if (after.length !== before.length) { gone += before.length - after.length; fs.writeFileSync(this.at(rel), after.join('\n')); }
      }
    }
    return `Forgotten (${gone} ${gone === 1 ? 'line' : 'lines'}).`;
  }

  keepPhoto(base64, caption) {
    const now = this.clock(), name = `${day(now)}-${time(now).replace(':', '')}${pad(now.getSeconds())}-${slug(caption) || 'photo'}.jpg`;
    fs.writeFileSync(this.at('photos', name), Buffer.from(base64, 'base64'));
    this.remember({ text: `Kept a photo: ${oneLine(caption) || 'untitled'} (photos/${name})` });
    return name;
  }

  /** What a new session wakes up knowing: himself, the rules, what he knows, and the last few days. */
  self(room = 14000) {
    const parts = [this.read('personality.md').trim(), this.read('house.md').trim()];
    let left = room - parts.join('').length;
    const knows = this.list('knows').map((f) => ({ f, at: fs.statSync(this.at('knows', f)).mtimeMs })).sort((a, b) => b.at - a.at);
    const shown = [], rest = [];
    for (const { f } of knows) {
      const text = this.read(`knows/${f}`).trim();
      if (text.length < left - 4000) { shown.push(text); left -= text.length; } else rest.push(f.replace(/\.md$/, ''));
    }
    if (shown.length) parts.push(`# What I know\n\n${shown.map((t) => t.replace(/^#/gm, '##')).join('\n\n')}`);
    if (rest.length) parts.push(`I also have pages about: ${rest.slice(0, 80).join(', ')}. Use recall to read them.`);
    const recent = this.list('journal').slice(-3).map((f) => this.read(`journal/${f}`).trim()).join('\n\n');
    if (recent) parts.push(`# The last few days\n\n${recent.length > 4000 ? `…${recent.slice(-4000)}` : recent}`.replace(/^# (?!The last)/gm, '## '));
    if (!knows.length && !recent) parts.push('# What I know\n\nNothing yet. Today is my first day.');
    return parts.join('\n\n');
  }
}
/** The words of a line without its time, subject or date, so the same memory matches wherever it was filed. */
function bare(l) { return l.replace(/^- (?:\d\d:\d\d )?/, '').replace(/^\([^)]*\) /, '').replace(/ \(\d{4}-\d\d-\d\d\)$/, '').trim(); }
