// Ears, voice and eyes. Each has more than one implementation behind one shape,
// because what a browser offers depends on the browser and where the page is served from.

// ---------------------------------------------------------------- voice

/** Shared queue: speaks pieces in order and reports progress for the mouth. */
class Voice {
  constructor() { this.queue = []; this.busy = false; this.onstart = this.onprogress = this.onidle = () => {}; this.gate = null; this.gen = 0; this.volume = 1; }
  say(piece) { this.queue.push(piece); if (!this.busy) { this.fresh = true; this.next(); } }
  async next() {
    const gen = this.gen;
    this.busy = true;
    // Before the first words, check that it's a good moment. The gate may hold them, or let them go.
    if (this.fresh && this.queue.length && this.gate) {
      const ok = await this.gate(this.queue[0]);
      if (gen !== this.gen) return;
      if (!ok) { const how = this.queue[0].how; while (this.queue.length && this.queue[0].how === how) this.queue.shift(); if (this.queue.length) { this.next(); return; } }
    }
    const piece = this.queue.shift();
    if (!piece) { this.busy = false; this.onidle(); return; }
    this.fresh = false;
    this.onstart(piece);
    try { await this.speak(piece, (i) => gen === this.gen && this.onprogress(piece, i)); }
    catch (err) { if (gen === this.gen) await silentRead(piece, (i) => this.onprogress(piece, i), () => gen !== this.gen); }
    if (gen === this.gen) this.next();
  }
  stop() { this.gen++; this.queue = []; this.busy = false; this.hush(); }
  hush() {}
}

/** Mouths the words at reading pace with no sound. Used when muted, and when speech fails. */
function silentRead(piece, progress, cancelled) {
  return new Promise((done) => {
    const began = performance.now(), n = piece.text.length;
    const tick = setInterval(() => {
      const i = (performance.now() - began) / 62;
      if (i >= n || cancelled()) { clearInterval(tick); done(); } else progress(i);
    }, 40);
  });
}

export class SilentVoice extends Voice {
  constructor() { super(); this.kind = 'silent'; }
  speak(piece, progress) { const g = this.gen; return silentRead(piece, progress, () => g !== this.gen); }
}

/** The computer's own speech engine. */
export class BrowserVoice extends Voice {
  static available() { return 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window; }
  constructor() { super(); this.kind = 'browser'; this.voiceName = ''; this.rate = 1.05; this.pace = 15; }

  voices() { return speechSynthesis.getVoices(); }
  pick() {
    const all = this.voices();
    const named = all.find((v) => v.name === this.voiceName);
    if (named) return named;
    const lang = (navigator.language || 'en').slice(0, 2);
    const mine = all.filter((v) => v.lang.slice(0, 2) === lang);
    // The nicer engines name themselves; prefer them over the robotic defaults.
    return mine.find((v) => /natural|neural|premium|enhanced|siri/i.test(v.name)) || mine.find((v) => /google/i.test(v.name)) || mine.find((v) => v.default) || mine[0] || null;
  }

  speak(piece, progress) {
    return new Promise((done, fail) => {
      const u = new SpeechSynthesisUtterance(piece.text);
      const v = this.pick();
      if (v) { u.voice = v; u.lang = v.lang; }
      u.rate = this.rate; u.volume = this.volume;
      let base = 0, at = 0, tick = 0;
      const finish = (fn, arg) => { clearInterval(tick); clearTimeout(giveUp); this.current = null; fn(arg); };
      // Some Linux and old Windows installs accept speech and then never start it.
      const giveUp = setTimeout(() => { if (!at) { speechSynthesis.cancel(); finish(fail, new Error('silent engine')); } }, 4000);
      u.onstart = () => {
        at = performance.now();
        tick = setInterval(() => progress(base + ((performance.now() - at) / 1000) * this.pace * this.rate), 40);
      };
      // Word boundaries correct the estimate, where the engine sends them.
      u.onboundary = (e) => {
        const now = performance.now();
        if (e.charIndex > base + 3 && at) { const seen = (e.charIndex - base) / ((now - at) / 1000) / this.rate; if (seen > 6 && seen < 30) this.pace = this.pace * 0.8 + seen * 0.2; }
        base = e.charIndex; at = now;
      };
      u.onend = () => finish(done);
      u.onerror = (e) => (e.error === 'canceled' || e.error === 'interrupted' ? finish(done) : finish(fail, e));
      this.current = u; // Chrome garbage-collects utterances mid-sentence without this.
      speechSynthesis.speak(u);
    });
  }
  hush() { speechSynthesis.cancel(); }
  /** iPhones and iPads stay silent until something has been spoken from a tap. */
  unlock() { if (this.unlocked) return; this.unlocked = true; const u = new SpeechSynthesisUtterance(' '); u.volume = 0; speechSynthesis.speak(u); }
}

/** A Claude voice, when the page is hosted on claude.ai. */
export class HostedVoice extends Voice {
  constructor(tts) {
    super(); this.kind = 'claude'; this.tts = tts; this.voiceName = 'airy';
    if (tts.onPosition) tts.onPosition(({ ms }) => { if (this.report) this.report((ms / 1000) * 15.5); });
  }
  voices() { return ['buttery', 'airy', 'glassy', 'rounded'].map((name) => ({ name, lang: '' })); }
  async speak(piece, progress) {
    this.report = progress;
    try { await this.tts.speak(piece.text, { voice: this.voiceName }); }
    finally { this.report = null; }
  }
  hush() { try { this.tts.stop(); } catch (e) { /* nothing was playing */ } }
}

// ---------------------------------------------------------------- ears

/** One interface: start(), stop(), and callbacks for guesses, finished turns and trouble. */
class Ears {
  constructor() {
    this.on = false; this.heard = ''; this.pause = 1100;
    this.onguess = this.onturn = this.onchange = this.ontrouble = this.onvoice = () => {};
  }
  settle(text) { this.onvoice(); this.heard = `${this.heard} ${text}`.trim(); this.onguess(this.heard); this.arm(); }
  guess(text) { this.onvoice(); this.onguess(`${this.heard} ${text}`.trim()); this.arm(); this.latest = text; }
  arm() { clearTimeout(this.timer); this.timer = setTimeout(() => this.finish(), this.pause); }
  /** A pause means it's Claude's turn. */
  finish() {
    clearTimeout(this.timer);
    const text = (this.heard || this.latest || '').trim();
    this.heard = ''; this.latest = '';
    if (text) this.onturn(text);
  }
  drop() { clearTimeout(this.timer); this.heard = ''; this.latest = ''; }
}

export class BrowserEars extends Ears {
  static available() { return !!(window.SpeechRecognition || window.webkitSpeechRecognition); }
  constructor() { super(); this.kind = 'browser'; this.local = false; this.lang = navigator.language || 'en-US'; }

  /** Chrome, Edge and Firefox can transcribe on the laptop itself, so audio goes nowhere. */
  async localStatus() {
    const SR = window.SpeechRecognition;
    if (!SR || !SR.available) return 'unavailable';
    try { return await SR.available({ langs: [this.lang], processLocally: true }); } catch (e) { return 'unavailable'; }
  }
  async installLocal() {
    try { return await window.SpeechRecognition.install({ langs: [this.lang], processLocally: true }); } catch (e) { return false; }
  }

  start() {
    if (this.on) return;
    this.on = true; this.fails = 0; this.open();
  }
  open() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    const r = (this.rec = new SR());
    r.continuous = true; r.interimResults = true; r.lang = this.lang;
    if (this.local && 'processLocally' in r) r.processLocally = true;
    r.onstart = () => this.onchange(true);
    r.onresult = (e) => {
      this.fails = 0;
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i];
        if (res.isFinal) { this.latest = ''; this.settle(res[0].transcript.trim()); } else interim += res[0].transcript;
      }
      if (interim) this.guess(interim.trim());
    };
    r.onerror = (e) => {
      if (e.error === 'no-speech' || e.error === 'aborted') return;
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') { this.on = false; this.ontrouble('blocked'); return; }
      if (e.error === 'audio-capture') { this.on = false; this.ontrouble('no-mic'); return; }
      this.fails++; if (this.fails > 4) { this.on = false; this.ontrouble(e.error); }
    };
    // Browsers end recognition every minute or so. Reopen while we still want it.
    r.onend = () => { if (this.rec !== r) return; if (this.on) setTimeout(() => this.on && this.rec === r && this.open(), 150 + this.fails * 400); else this.onchange(false); };
    try { r.start(); } catch (e) { this.on = false; this.ontrouble('start'); }
  }
  stop() { this.on = false; this.drop(); const r = this.rec; this.rec = null; if (r) { try { r.abort(); } catch (e) { /* already closed */ } } this.onchange(false); }
}

export class HostedEars extends Ears {
  constructor(dictation) {
    super(); this.kind = 'claude'; this.d = dictation;
    dictation.onPartial(({ text }) => { if (this.on && text) this.guess(text); });
    dictation.onFinal(({ text }) => { if (this.on) { this.latest = ''; this.settle(text.trim()); } });
    dictation.onState(({ state }) => { const live = state === 'listening'; if (!live && this.on) { this.on = false; this.finish(); } this.onchange(live); });
  }
  start() {
    if (this.on) return;
    this.on = true;
    // Must run straight from a tap the first time. Later turns try on their own and fall back to a tap.
    this.d.start().catch((e) => { this.on = false; this.onchange(false); this.ontrouble(e && e.code === 'not_granted' ? 'blocked' : 'tap'); });
  }
  stop() { this.on = false; this.drop(); const p = this.d.stop(); if (p && p.catch) p.catch(() => {}); this.onchange(false); }
}

/** How loud the room is, roughly. Nothing is recorded. Skipped on phones, where it would take the microphone away from speech. */
export class Loudness {
  async start() {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (this.stream || !AC || !Eyes.available() || matchMedia('(pointer: coarse)').matches) return;
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: false, autoGainControl: false }, video: false });
      this.ctx = new AC();
      const an = this.ctx.createAnalyser(); an.fftSize = 1024;
      this.ctx.createMediaStreamSource(this.stream).connect(an);
      const buf = new Uint8Array(an.fftSize);
      this.timer = setInterval(() => {
        if (this.paused) return;
        an.getByteTimeDomainData(buf);
        let sum = 0; for (let i = 0; i < buf.length; i++) { const v = (buf[i] - 128) / 128; sum += v * v; }
        const now = Math.sqrt(sum / buf.length);
        this.level = this.level === undefined ? now : this.level * 0.94 + now * 0.06; // about eight seconds
      }, 500);
    } catch (e) { this.stream = null; }
  }
  stop() { clearInterval(this.timer); if (this.stream) this.stream.getTracks().forEach((t) => t.stop()); if (this.ctx) this.ctx.close(); this.stream = this.ctx = null; this.level = undefined; }
  get word() { return this.level === undefined ? null : this.level < 0.012 ? 'quiet' : this.level < 0.07 ? 'fairly quiet' : this.level < 0.2 ? 'lively' : 'loud'; }
}

// ---------------------------------------------------------------- eyes

/** The camera. Follows movement and notices change on the device itself; photo() is the only thing that leaves it. */
export class Eyes {
  constructor(video) {
    this.video = video; this.on = false;
    this.small = document.createElement('canvas'); this.small.width = 48; this.small.height = 36;
    this.sctx = this.small.getContext('2d', { willReadFrequently: true });
    this.onmove = this.onarrive = () => {};
    this.at = null; this.stillSince = 0; this.changed = false;
  }
  static available() { return !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia); }

  async start() {
    this.stream = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 15 } }, audio: false });
    this.video.srcObject = this.stream;
    await this.video.play();
    this.on = true; this.prev = this.known = null; this.fresh = true; this.changed = false; this.stillSince = Date.now();
    this.timer = setInterval(() => this.watch(), 140);
  }
  stop() {
    this.on = false; clearInterval(this.timer);
    if (this.stream) this.stream.getTracks().forEach((t) => t.stop());
    this.stream = null; this.video.srcObject = null; this.at = null; this.onmove(null);
  }

  /** 48x36 frame differencing: enough to look toward someone, light enough for any laptop. */
  watch() {
    if (this.video.readyState < 2) return;
    const w = 48, h = 36;
    this.sctx.drawImage(this.video, 0, 0, w, h);
    const px = this.sctx.getImageData(0, 0, w, h).data;
    const now = new Uint8Array(w * h);
    let sum = 0, sx = 0, sy = 0;
    for (let i = 0; i < now.length; i++) {
      now[i] = (px[i * 4] * 3 + px[i * 4 + 1] * 6 + px[i * 4 + 2]) / 10;
      if (this.prev) {
        const d = Math.abs(now[i] - this.prev[i]);
        if (d > 18) { sum += d; sx += d * (i % w); sy += d * ((i / w) | 0); }
      }
    }
    const share = sum / (w * h * 255);
    this.prev = now;
    this.compare(now);
    if (share > 0.0015 && share < 0.35) { // more than that is a light switch, not a person
      // The camera faces the person, so its left is their right: flip it.
      const p = { x: 1 - (2 * sx) / sum / (w - 1), y: (2 * sy) / sum / (h - 1) - 1 };
      this.at = this.at ? { x: this.at.x * 0.65 + p.x * 0.35, y: this.at.y * 0.65 + p.y * 0.35 } : p;
      const away = Date.now() - this.stillSince;
      this.stillSince = Date.now();
      if (away > 5 * 60e3) this.onarrive(away);
      this.onmove(this.at);
    } else if (Date.now() - this.stillSince > 20e3 && this.at) { this.at = null; this.onmove(null); }
  }

  /** Has the room itself changed since he last looked? Compared once things have been still a while. */
  compare(now) {
    if (this.fresh) { this.known = now; this.fresh = false; this.changed = false; return; }
    if (!this.known || Date.now() - this.stillSince < 4000) return;
    const mean = (a) => a.reduce((n, v) => n + v, 0) / a.length, shift = mean(now) - mean(this.known); // ignore the light going up or down
    let diff = 0; for (let i = 0; i < now.length; i++) if (Math.abs(now[i] - this.known[i] - shift) > 28) diff++;
    this.changed = diff / now.length > 0.05;
  }

  /** One photo, scaled down. About 400 tokens at this size. */
  async photo(width = 640) {
    if (!this.on || this.video.readyState < 2) return null;
    this.fresh = true;
    return shrink(this.video, this.video.videoWidth, this.video.videoHeight, width);
  }

  /** The same, from a photo taken with the phone's own camera. For places that don't allow live video. */
  static fromFile(file, width = 800) {
    return new Promise((done, fail) => {
      const img = new Image(), url = URL.createObjectURL(file);
      img.onload = () => { URL.revokeObjectURL(url); shrink(img, img.naturalWidth, img.naturalHeight, width).then(done); };
      img.onerror = () => { URL.revokeObjectURL(url); fail(new Error('not a picture')); };
      img.src = url;
    });
  }
}

function shrink(source, w, h, most) {
  const s = Math.min(1, most / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.round(w * s); c.height = Math.round(h * s);
  c.getContext('2d').drawImage(source, 0, 0, c.width, c.height);
  return new Promise((done) => c.toBlob(done, 'image/jpeg', 0.72));
}
