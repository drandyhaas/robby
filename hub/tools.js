// What a Claude session can do with the body and the memories. Served to every session over MCP,
// from here, so a new session or a different computer needs nothing of Robby's installed.

import { EMOTIONS } from '../web/face.js';
import { wakeUp } from '../web/persona.js';

const FEELINGS = Object.keys(EMOTIONS);
const str = (description) => ({ type: 'string', description });
const tool = (name, description, properties = {}, required = []) => ({ name, description, inputSchema: { type: 'object', properties, required } });

const EVERYONE = [
  tool('express', 'Change the expression on your face without speaking.', { emotion: { type: 'string', enum: FEELINGS } }, ['emotion']),
  tool('look', 'See what your eyes see right now. Your face blinks as you do. Give keep a caption to save the picture among your photos; only do that when it\'s worth it and the people in it are happy to be.', { keep: str('Caption, to keep the photo') }),
  tool('listen', 'What your ears have picked up in the last few minutes, and how loud it is.'),
  tool('manners', 'Change how you carry yourself, when someone asks you to talk less, talk more, be quiet for a while, or stop or start exploring on your own.', {
    talk: { type: 'string', enum: ['quiet', 'polite', 'chatty'], description: 'quiet: only when called by name. polite: use judgement. chatty: join in.' },
    hush_minutes: { type: 'number', description: 'Say nothing for this long unless called by name. 0 ends it.' },
    curiosity: { type: 'string', enum: ['off', 'some', 'lots'] },
  }),
  tool('remember', 'Remember something, for good.', { text: str('One thing, in a sentence that will still make sense in a year'), about: str('The person, place or thing it\'s about, if there is one') }, ['text']),
  tool('recall', 'Search your memory. Try a name, a subject, "today", "yesterday" or a date. With no query, everything you wake up knowing.', { query: str('What to look for') }),
  tool('revise', 'Rewrite what you know about a person, place or thing, in full, to keep it true and tidy. "personality" is who you are, and "house" is the house rules. The old version is kept.', { about: str('Which page'), text: str('The whole page, one fact per line starting with "- "') }, ['about', 'text']),
  tool('forget', 'Truly forget particular memories, when someone asks you to. Use recall first to get the ids.', { ids: { type: 'array', items: { type: 'string' }, description: 'Ids from recall, like knows/andy.md:4' } }, ['ids']),
];
const GUEST = [
  tool('wake_up', 'Become Robby: his character, manners and memories. Call this before you first speak as him.'),
  tool('say', 'Say something out loud as Robby.', { text: str('Plain spoken words'), emotion: { type: 'string', enum: FEELINGS } }, ['text']),
];
const OWN = [{ ...tool('approve', 'Used by Claude Code to ask the people in the room for permission. Not for you.', { tool_name: { type: 'string' }, input: { type: 'object' }, tool_use_id: { type: 'string' } }), _meta: { 'anthropic/alwaysLoad': false } }];

const atHand = (t) => ({ ...t, _meta: { 'anthropic/alwaysLoad': true } });

export const toolsFor = (own) => (own ? [...EVERYONE, ...OWN] : [...GUEST.map(atHand), ...EVERYONE]);

const said = (text, isError) => ({ content: [{ type: 'text', text }], ...(isError ? { isError: true } : {}) });

/** body: how to reach the screen. from: who's asking. */
export async function callTool(name, args, { body, memory, approve, from }) {
  switch (name) {
    case 'wake_up': return said(wakeUp(memory.self()));
    case 'say': body.speak(String(args.text || '').slice(0, 1500), args.emotion, from); return said('Said it.');
    case 'express': body.express(args.emotion); return said('Done.');
    case 'manners': body.manners(args); return said('Done.');
    case 'look': {
      const r = await body.ask('look');
      if (!r.image) return said(r.error || 'Your eyes are switched off. Only someone there can switch them on.', true);
      const kept = args.keep ? memory.keepPhoto(r.image, args.keep) : '';
      return { content: [{ type: 'image', data: r.image, mimeType: 'image/jpeg' }, ...(kept ? [{ type: 'text', text: `Kept as ${kept}.` }] : [])] };
    }
    case 'listen': {
      const r = await body.ask('listen');
      if (r.error) return said(r.error, true);
      if (!r.ears) return said('Your ears are switched off. Only someone there can switch them on.', true);
      return said(`${r.sound ? `It's ${r.sound}. ` : ''}${r.lines && r.lines.length ? `Lately:\n${r.lines.map((l) => `- ${l}`).join('\n')}` : 'Nobody has said anything in the last few minutes.'}`);
    }
    case 'remember': return said(memory.remember(args));
    case 'recall': return said(memory.recall(args));
    case 'revise': return said(memory.revise(args));
    case 'forget': return said(memory.forget(args));
    case 'approve': return said(JSON.stringify(await approve(args)));
    default: return said(`No tool called ${name}.`, true);
  }
}
