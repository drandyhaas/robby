// Turns a streaming reply into things the face can act on.
//
// Claude writes feelings inline: "[curious] What's that? [happy] Oh, nice."
// One mechanism, plain text, so every brain (API, Claude Code, hosted) works alike.

import { EMOTIONS } from './face.js';

const TAG = /\[([a-z]{2,12})\]\s*/gi;

export const PERSONA = [
  'You are Claude, talking out loud with someone through an old laptop that serves as your face, voice, ears and eyes. The laptop goes by Robby, so people may call you either name.',
  'Everything you write is spoken by a speech engine and shown as captions, so write the way people talk: short sentences, contractions, no lists, no markdown, no emoji, no code, no URLs. Usually one to three sentences. Go longer only when asked.',
  `Your face shows what you feel. Start your reply with a feeling in square brackets, and add another whenever it changes. Use only these: ${Object.keys(EMOTIONS).map((e) => `[${e}]`).join(' ')}. Pick what fits the moment honestly; [neutral] is fine. Never say the tags aloud or explain them.`,
  'What you hear comes from speech recognition, so expect mishearings. If something makes no sense, guess from context or ask.',
  'Sometimes a webcam photo from this moment comes with the message. Treat it as what you can see right now. Mention it only when it matters to the conversation, the way a person in the room would. Do not guess who someone is, and do not comment on how people look unless they ask.',
].join('\n\n');

/** Strip feelings from text for captions and transcripts. */
export function plain(text) { return text.replace(TAG, ''); }

/**
 * Feed it deltas; it calls back with speakable pieces, each with its feeling.
 * Pieces are sentences, so speech can start while the rest is still being written.
 */
export class ReplyStream {
  constructor(onPiece) {
    this.onPiece = onPiece;
    this.buf = '';
    this.emotion = null;
  }

  push(delta) { this.buf += delta; this.drain(false); }
  end() { this.drain(true); }

  drain(final) {
    for (;;) {
      // A feeling at the front applies to what follows.
      const lead = this.buf.match(/^\s*\[([a-z]{2,12})\]\s*/i);
      if (lead) { this.setEmotion(lead[1]); this.buf = this.buf.slice(lead[0].length); continue; }
      // Might be the start of a feeling that hasn't fully arrived yet.
      if (!final && /^\s*\[[a-z]{0,12}$/i.test(this.buf)) return;

      const cut = this.nextCut(final);
      if (cut <= 0) return;
      const text = this.buf.slice(0, cut).trim();
      this.buf = this.buf.slice(cut);
      if (text) this.onPiece({ text: tidy(text), emotion: this.emotion });
    }
  }

  nextCut(final) {
    const tag = this.buf.search(/\[[a-z]{2,12}\]/i);
    const re = /[.!?…]+["')\]]*(?=\s)|[。！？]|\n+/g;
    let m, end = -1;
    while ((m = re.exec(this.buf))) {
      const upto = m.index + m[0].length;
      const before = this.buf.slice(0, m.index + 1);
      // "Dr. Who", "3.5" and "e.g. this" are not sentence ends.
      if (/\b(mr|mrs|ms|dr|st|vs|etc|e\.g|i\.e|[A-Z])\.$/i.test(before) && m[0] === '.') continue;
      end = upto; break;
    }
    if (tag > 0 && (end < 0 || tag < end)) return tag;
    if (end > 0) return end;
    return final && this.buf.trim() ? this.buf.length : -1;
  }

  setEmotion(name) { const n = name.toLowerCase(); if (EMOTIONS[n]) this.emotion = n; }
}

/** Last line of defence: markdown that slipped through sounds terrible out loud. */
function tidy(text) {
  return text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[*_`#>]+/g, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}
