// Turns a stream of text into things a body can do.
//
// Claude writes signs inline: "[curious] What's that? [happy] Oh, nice."
// One mechanism, plain text, so every mind works alike.

import { EMOTIONS } from './face.js';

const TAG = /\[([a-z]{2,12})\]\s*/gi;
const CUES = { quiet: 1, company: 1, alone: 1 };

/** Strip signs from text for captions and transcripts. Nothing after [quiet] was said. */
export function plain(text) { return text.replace(/\[quiet\][\s\S]*$/i, '').replace(TAG, '').trim(); }

/**
 * Feed it deltas. It calls onPiece({text, emotion}) with speakable sentences, so speech can
 * start while the rest is being written, onCue(name) for silent signs, and onFeeling(name)
 * for a feeling that comes with no words.
 */
export class ReplyStream {
  constructor(onPiece, onCue, onFeeling) {
    this.onPiece = onPiece; this.onCue = onCue || (() => {}); this.onFeeling = onFeeling || (() => {});
    this.buf = ''; this.emotion = null; this.quiet = false; this.pending = null;
  }

  push(delta) { this.buf += delta; this.drain(false); }
  end() {
    this.drain(true);
    if (this.pending) this.onFeeling(this.pending);
    this.buf = ''; this.pending = null; this.quiet = false;
  }

  drain(final) {
    for (;;) {
      // A sign at the front applies to what follows.
      const lead = this.buf.match(/^\s*\[([a-z]{2,12})\]\s*/i);
      if (lead) { this.sign(lead[1].toLowerCase()); this.buf = this.buf.slice(lead[0].length); continue; }
      // Might be the start of a sign that hasn't fully arrived yet.
      if (!final && /^\s*\[[a-z]{0,12}$/i.test(this.buf)) return;

      const cut = this.nextCut(final);
      if (cut <= 0) return;
      const text = tidy(this.buf.slice(0, cut));
      this.buf = this.buf.slice(cut);
      if (text && !this.quiet) { this.pending = null; this.onPiece({ text, emotion: this.emotion }); }
    }
  }

  nextCut(final) {
    const tag = this.buf.search(/\[[a-z]{2,12}\]/i);
    const re = /[.!?…]+["')\]]*(?=\s)|[。！？]|\n+/g;
    let m, end = -1;
    while ((m = re.exec(this.buf))) {
      const before = this.buf.slice(0, m.index + 1);
      // "Dr. Who", "3.5" and "e.g. this" are not sentence ends.
      if (/\b(mr|mrs|ms|dr|st|vs|etc|e\.g|i\.e|[A-Z])\.$/i.test(before) && m[0] === '.') continue;
      end = m.index + m[0].length; break;
    }
    if (tag > 0 && (end < 0 || tag < end)) return tag;
    if (end > 0) return end;
    return final && this.buf.trim() ? this.buf.length : -1;
  }

  sign(name) {
    if (EMOTIONS[name]) { this.emotion = name; this.pending = name; } else if (CUES[name]) { if (name === 'quiet') this.quiet = true; this.onCue(name); }
  }
}

/** Last line of defence: markdown that slipped through sounds terrible out loud. */
function tidy(text) {
  return text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[*_`#>]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}
