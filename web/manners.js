// Reflexes: whether a remark is for him, whether now is a good moment, and when to be curious.
//
// All the thinking is Claude's. What's here is only timing and limits, on the device because language
// models lean strongly toward speaking and telling them not to barely helps (see docs/DESIGN.md).
// Claude is told about everything these hold back.
// Nothing in this file touches the screen or the network, so all of it can be tested.

const SEC = 1e3, MIN = 60e3;
const NAME = '(?:rob(?:by|bie|i|ie)|claude?|clawed|clod|klaud)';
const HEY = '(?:hey|hi|hello|ok|okay|yo|oh|so|well|um|good morning|good evening|good night|thanks|thank you|sorry|please)';
const CALLED = new RegExp(`^${HEY}[ ,]+(?:${NAME}|cloud)\\b|^${NAME}\\b`, 'i');
const LAST = new RegExp(`(?:^|\\s)(\\S+)?\\s*\\b${NAME}[.?!]*$`, 'i');
const ANY = new RegExp(`\\b${NAME}\\b`, 'i');
// "Robby is broken" is about him. "Robby is it raining" is to him.
const VERB = "(?:is|was|isn't|wasn't|has|had|can|can't|could|couldn't|does|doesn't|did|didn't|will|won't|would|should|said|says|thinks|seems|looks|keeps|just|got|gets|went|needs|likes|knows)";
const ABOUT = new RegExp(`^${NAME}(?:'s\\b|\\s+${VERB}\\s+(?!you\\b|it\\b|there\\b|we\\b|i\\b|my\\b|this\\b|that\\b))`, 'i');
const LEADS = /^(?:to|about|with|for|ask|tell|of|like|at|from|by|named|called|and|or|the|that|a|my|our|this|meet|see|show|use|using|is|was|on|off|up|down)$/i;
const ASKS = /^(?:(?:so|and|but|um|uh|well|ok|okay|hey|wait)\s+)*(?:who|what|when|where|why|how|which|whose|is|are|was|were|do|does|did|can|could|should|would|will|has|have|anyone|anybody|does anyone|i wonder)\b/i;

/** Is his name being used to call him, or just mentioned? */
export function addressed(text) {
  const t = text.trim();
  if (!ANY.test(t) && !CALLED.test(t)) return null;
  if (ABOUT.test(t)) return 'about';
  if (CALLED.test(t)) return 'to';
  const end = LAST.exec(t);
  if (end) return end[1] && LEADS.test(end[1]) ? 'about' : 'to';
  return 'about';
}

export class Manners {
  constructor(clock) {
    this.clock = clock || (() => Date.now());
    this.talk = 'polite';        // quiet | polite | chatty
    this.curiosity = 'some';     // off | some | lots
    this.company = null;         // true: several people, false: one, null: can't tell
    this.hushUntil = 0;
    this.lines = [];             // overheard, forgotten after five minutes
    this.news = [];              // things worth mentioning that weren't worth interrupting for
    this.unsaid = [];            // remarks held back because the moment passed
    this.remarks = [];           // when he last spoke unasked
    this.engagedUntil = 0; this.lastVoice = -Infinity; this.lastSpoke = -Infinity;
    this.lastConsider = -Infinity; this.lastHanging = -Infinity; this.lastPass = -Infinity;
    this.passes = 0; this.ignored = 0; this.awaiting = 0;
    this.lastOwn = this.clock(); this.ownToday = []; this.aloneMoments = 0; this.sleptOn = '';
    this.companyAt = 0;
  }

  // ---- what's going on

  hushed() { return this.clock() < this.hushUntil; }
  hush(minutes) { this.hushUntil = minutes > 0 ? this.clock() + minutes * MIN : 0; }
  late() { const h = new Date(this.clock()).getHours(); return h >= 22 || h < 7; }
  talking(within) { return this.clock() - this.lastVoice < (within || 1200); }
  engaged() { return this.clock() < this.engagedUntil; }
  engage(ms) { this.engagedUntil = Math.max(this.engagedUntil, this.clock() + ms); }
  /** People are talking to each other: Claude has seen them, or has kept passing on what they say. */
  amongThemselves() {
    if (this.company !== null && this.clock() - this.companyAt > 10 * MIN) this.company = null;
    return this.company === true || (this.passes >= 3 && this.clock() - this.lastPass < 5 * MIN);
  }
  sees(company) { this.company = company; this.companyAt = this.clock(); if (!company) this.passes = 0; }

  /** Someone is making speech sounds right now. */
  voices() { this.lastVoice = this.clock(); this.aloneMoments = 0; }

  // ---- hearing

  /**
   * Something was said. What should he do with it?
   *   reply     it was to him
   *   consider  it might have been; Claude decides, and silence is the usual answer
   *   keep      it wasn't; remember it for a few minutes as background
   */
  heard(text) {
    const t = this.clock(), to = addressed(text);
    this.voices();
    if (to === 'to') { this.answered(); this.passes = 0; this.engage(30 * SEC); return { how: 'reply', why: 'They said your name.' }; }
    if (this.hushed()) return this.keep(text);
    if (this.engaged()) {
      this.answered();
      if (!this.amongThemselves()) { this.engage(30 * SEC); return { how: 'reply', why: 'It followed straight on from your conversation.' }; }
      return this.consider(text, 'It came right after you spoke, but there are several people here, so it may not be for you.');
    }
    if (this.talk === 'quiet') return this.keep(text);
    if (to === 'about') return this.consider(text, 'They mentioned you, but seem to be talking about you and not to you.');
    if (!this.amongThemselves()) {
      if (t - this.lastConsider > 6 * SEC) return this.consider(text, 'Nobody said your name. As far as you can tell only one person is here, so it may be for you, or they may be on the phone or thinking aloud.');
    } else if (this.talk === 'chatty' && t - this.lastConsider > 30 * SEC) {
      return this.consider(text, 'People are talking to each other. Join in only if you\'d add something they\'d be glad of.');
    }
    return this.keep(text);
  }
  consider(text, why) { this.lastConsider = this.clock(); return { how: 'consider', why }; }
  keep(text) { this.lines.push({ text, at: this.clock(), told: false }); this.lines = this.lines.slice(-12); return { how: 'keep', why: '' }; }

  /** A question nobody answered. Worth a thought once the silence has gone on a moment. */
  hanging() {
    const t = this.clock(), last = this.lines[this.lines.length - 1];
    if (!last || last.told || this.hushed() || this.talk === 'quiet' || !ASKS.test(last.text)) return null;
    const age = t - last.at;
    if (age < 5 * SEC || age > 20 * SEC || this.talking(4500) || t - this.lastHanging < (this.talk === 'chatty' ? 1 : 4) * MIN) return null;
    this.lastHanging = t; last.told = true;
    return { how: 'consider', why: 'Someone asked this and nobody has answered. If you know, offer it in a sentence. If you don\'t, stay quiet.', text: last.text };
  }

  // ---- speaking

  /** He was asked for a view and chose silence. */
  passed() { this.passes++; this.lastPass = this.clock(); }
  /** He finished saying something. */
  spoke(how) {
    const t = this.clock();
    this.lastSpoke = t; this.passes = 0;
    if (this.unasked(how)) { this.remarks.push(t); this.awaiting = t; }
    this.engage((this.talk === 'quiet' ? 10 : 20) * SEC);
  }
  unasked(how) { return how === 'own' || how === 'news' || (how === 'consider' && this.amongThemselves()); }
  answered() { this.ignored = 0; this.awaiting = 0; }
  /** Call now and then: if a remark got no answer, take the hint. */
  tick() {
    if (this.awaiting && this.clock() - this.awaiting > 25 * SEC) { this.ignored++; this.awaiting = 0; }
    this.lines = this.lines.filter((l) => this.clock() - l.at < 5 * MIN);
  }

  /** Room for another unasked remark? The gap doubles each time one falls flat. */
  mayRemark() {
    const t = this.clock(), chatty = this.talk === 'chatty';
    this.remarks = this.remarks.filter((r) => t - r < 60 * MIN);
    const last = this.remarks.length ? this.remarks[this.remarks.length - 1] : -Infinity;
    return this.remarks.length < (chatty ? 10 : 4) && t - last > (chatty ? 4 : 10) * MIN * Math.pow(2, Math.min(this.ignored, 3));
  }

  /** Just before speaking: now, wait for a gap, or let it go. `waited` is how long it has been held. */
  gate(how, waited) {
    if (how === 'reply') return this.talking() && waited < 4 * SEC ? 'wait' : 'now';
    if (this.hushed()) return 'drop';
    if (how !== 'news' && this.unasked(how)) {
      if (this.talk === 'quiet' || !this.mayRemark()) return 'drop';
      if (how === 'own' && (this.late() || (this.amongThemselves() && this.talk !== 'chatty'))) return 'drop';
    }
    if (this.talking(how === 'consider' ? 1200 : 2500)) return waited < 6 * SEC ? 'wait' : 'drop'; // the moment has passed
    return 'now';
  }

  /** News from another session: say it, wait for a lull, or just look like you have something to say. */
  announce(kind) {
    if (this.hushed() || this.talk === 'quiet') return 'show';
    if (this.talking(2500)) return 'wait';
    if (this.amongThemselves()) return kind === 'needs' ? (this.talking(6000) ? 'wait' : 'now') : 'show';
    if (kind !== 'needs' && this.late()) return 'show';
    return 'now';
  }

  volume(sound) { return this.late() || sound === 'quiet' ? 0.65 : 1; }

  // ---- being curious

  /** Someone came in after a while away. */
  arrived(awayMs) {
    this.company = null; this.aloneMoments = 0;
    if (this.hushed() || this.talk === 'quiet' || awayMs < 20 * MIN) return { how: 'smile' };
    return { how: 'consider', why: `Someone just came in. The room had been empty for about ${ago(awayMs)}. A small greeting may be nice, or just a smile.` };
  }

  /** Is this a good time for a moment of his own? */
  wonder({ here, asleep, busy, changed }) {
    const t = this.clock();
    if (this.curiosity === 'off' || this.hushed() || busy || this.engaged() || this.talking(MIN)) return null;
    this.ownToday = this.ownToday.filter((o) => t - o < 24 * 60 * MIN);
    if (this.ownToday.length >= 40) return null;
    const gap = (this.curiosity === 'lots' ? 5 : 12) * MIN * (changed ? 0.34 : 1) * Math.pow(1.5, Math.min(this.ignored, 4));
    if (t - this.lastOwn < gap) return null;
    const today = new Date(t).toDateString();
    if (!here && new Date(t).getHours() >= 22 && this.sleptOn !== today) {
      this.sleptOn = today; this.lastOwn = t;
      return { how: 'own', why: 'The day is over and nobody is here. Begin with [quiet]. Look back over today with recall("today") and sleep on it: use revise to turn what matters into what you know about people, places and things, and to note what you\'d like to find out next. If the day changed how you see things, let your personality grow a little.' };
    }
    if (asleep) return null;
    if (!here) { if (this.aloneMoments >= 3) return null; this.aloneMoments++; }
    this.lastOwn = t; this.ownToday.push(t);
    const maySpeak = here && this.talk !== 'quiet' && this.gate('own', 0) === 'now';
    const why = [
      'This is a moment of your own. Nobody has asked you anything.',
      changed ? 'Something in the room looks different from when you last looked.' : '',
      here ? 'Someone is around.' : 'Nobody seems to be here.',
      maySpeak
        ? 'You could look around, look something up that you\'ve been wondering about, go over what you know with recall, or ask one good question. Or just be quiet.'
        : 'This isn\'t a moment for speaking, so begin with [quiet]. You could look around, look something up that you\'ve been wondering about, or go over what you know with recall.',
    ];
    return { how: 'own', why: why.filter(Boolean).join(' ') };
  }

  // ---- telling Claude how things stand

  note({ how, why, sound, moved, eyes }) {
    const t = this.clock(), out = [why];
    const day = new Date(t).toLocaleString('en-US', { weekday: 'long', hour: 'numeric', minute: '2-digit' });
    out.push(`Time: ${day}.${this.late() ? ' It\'s late, so keep it soft and short.' : ''}`);
    if (sound) out.push(`Sound: ${sound}.`);
    if (moved !== undefined && moved !== null) out.push(moved < 30 * SEC ? 'Someone is moving about.' : `No movement for ${ago(moved)}.`);
    if (!eyes) out.push('Your eyes are off, so you can\'t see the room.');
    if (this.amongThemselves()) out.push('People seem to be talking among themselves.');
    out.push(`How talkative they want you: ${this.talk}.`);
    if (isFinite(this.lastSpoke)) out.push(`You last spoke ${ago(t - this.lastSpoke)} ago.`);
    if (this.ignored) out.push(`Your last ${this.ignored > 1 ? `${this.ignored} remarks` : 'remark'} got no answer.`);
    const fresh = this.lines.filter((l) => !l.told);
    if (fresh.length) {
      out.push('Overheard since then, not said to you:');
      fresh.forEach((l) => { out.push(`- ${ago(t - l.at)} ago: "${l.text}"`); l.told = true; });
    }
    if (this.unsaid.length) { out.push(`You were going to say this, but there wasn't a good moment, so nobody heard it: "${this.unsaid.join(' ')}"`); this.unsaid = []; }
    if (this.news.length) {
      out.push('News you haven\'t passed on yet. Mention it only if it fits:');
      this.news.forEach((n) => out.push(`- ${n.from}: ${n.text}`));
      this.news = [];
    }
    if (how !== 'reply') out.push('Nobody has asked you to do anything, so you can look, listen, read, search and remember, but not change anything else.');
    return `<room>\n${out.join('\n')}\n</room>`;
  }
}

function ago(ms) {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${Math.max(1, s)} seconds`;
  const m = Math.round(s / 60);
  if (m < 60) return m === 1 ? 'a minute' : `${m} minutes`;
  const h = Math.round(m / 60);
  return h === 1 ? 'an hour' : `${h} hours`;
}
