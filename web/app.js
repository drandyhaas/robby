// Robby's body: ties the face, the senses and the manners together, and carries them to a mind.

import { Face, EMOTIONS, FIELDS } from './face.js';
import { ReplyStream, plain } from './reply.js';
import { Manners, addressed } from './manners.js';
import { BrowserEars, HostedEars, BrowserVoice, HostedVoice, SilentVoice, Loudness, Eyes } from './senses.js';
import { HubMind, HostedMind, DemoMind, toBase64 } from './minds.js';

const $ = (id) => document.getElementById(id);
const ME = Math.random().toString(36).slice(2);
const face = new Face($('face')), eyes = new Eyes($('video')), room = new Loudness(), manners = new Manners();
const silent = new SilentVoice();
let voice = silent, spoken = null, ears = null, mind = null;

const now = {
  awake: false, here: true, offline: false, speaking: false,
  how: null,                     // why he's thinking: 'reply' (someone asked), 'consider', 'own', or null
  doing: null, detail: '', saidAny: false,
  wantEars: false, asks: [], sessions: [], held: [], preview: null, note: '',
  still: null, stillOnly: false, // a photo waiting to go with the next message, where live video isn't allowed
};
let relaxTimer = 0, sleepTimer = 0;

const saved = {
  get(k, d) { try { return localStorage.getItem(`robby.${k}`) || d; } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(`robby.${k}`, v); } catch (e) { /* private window */ } },
};
const touch = () => matchMedia('(pointer: coarse)').matches;

// ---------------------------------------------------------------- what the screen says

const WORDS = {
  asleep: 'Tap to wake me', idle: 'Here', listening: 'Listening', thinking: 'Thinking',
  working: 'Working', waiting: 'Needs your OK', offline: 'Can\'t reach home', speaking: 'Talking',
};

/** Decide the one thing to show. Earlier lines win. */
function activity() {
  if (now.preview) return [now.preview];
  if (!now.here) return ['asleep', 'Robby is on another screen. Tap to bring him here'];
  if (!now.awake) return ['asleep'];
  if (now.asks.length) return ['waiting'];
  if (now.offline) return ['offline'];
  if (now.speaking) return ['speaking'];
  if (now.doing === 'working' || (now.doing && now.how === 'reply')) return [now.doing, now.detail];
  if (ears && ears.on && (manners.engaged() || manners.talking(2500))) return ['listening'];
  const s = watched();
  if (s && s.activity !== 'idle') return [s.activity, s.detail];
  return ['idle', manners.hushed() ? 'Being quiet' : ''];
}
/** The terminal session to mirror: the one thinking for him, else whichever is busiest. */
function watched() {
  const rank = { waiting: 3, working: 2, thinking: 1, idle: 0 };
  const picked = mind && now.sessions.find((s) => s.id === mind.target);
  return picked || now.sessions.slice().sort((a, b) => (rank[b.activity] || 0) - (rank[a.activity] || 0))[0];
}

function refresh() {
  const [act, detail] = activity();
  face.setActivity(act);
  document.body.dataset.activity = act;
  const s = watched();
  if (!now.how && !now.speaking && s && s.emotion && s.activity !== 'idle' && !now.preview) face.setEmotion(s.emotion);
  const joining = !$('pair').hidden || !$('signin').hidden;
  $('status').textContent = now.note || (joining ? 'Nearly there' : detail || WORDS[act]);
  $('mic').setAttribute('aria-pressed', String(now.wantEars));
  $('eye').setAttribute('aria-pressed', String(eyes.on || !!now.still));
  $('spk').setAttribute('aria-pressed', String(voice !== silent));
  makeRoom();
}

/** The face fills whatever the words leave free. */
function makeRoom() {
  const words = $('said').textContent || $('heard').textContent;
  const floor = !$('pair').hidden ? $('pair') : !$('signin').hidden ? $('signin') : !$('ask').hidden ? $('ask') : words ? $('captions') : $('dock');
  const above = window.innerHeight > window.innerWidth && !$('sight').hidden ? $('sight') : $('status');
  face.setRoom(above.getBoundingClientRect().bottom, floor.getBoundingClientRect().top);
}

function note(text, ms = 5000) {
  now.note = text; refresh();
  clearTimeout(note.timer); note.timer = setTimeout(() => { now.note = ''; refresh(); }, ms);
}
function clearWords() { $('said').textContent = ''; $('said').className = ''; }

function log(who, text) {
  const li = document.createElement('li');
  li.className = who; li.textContent = text;
  $('log').prepend(li);
  while ($('log').children.length > 60) $('log').lastChild.remove();
}

// ---------------------------------------------------------------- to the mind

/** Pass something on. how: 'reply' when it was said to him, 'consider' or 'own' when it wasn't. */
async function tell(text, { how, why }) {
  if (how === 'reply') {
    wake(); quieten(); clearWords();
    $('heard').textContent = text; log('me', text);
    now.how = 'reply'; now.doing = 'thinking'; now.detail = '';
  } else now.how = now.how || how;
  now.saidAny = false;
  refresh();

  // The blink is the shutter. If he didn't blink, he didn't look. A terminal session looks for itself.
  let photo = null;
  const m = await ready;
  if (m.target === 'self') {
    if (now.still) { photo = now.still; showStill(null); } else if (eyes.on) { face.doBlink(); photo = await eyes.photo(); }
  }
  const about = manners.note({ how, why, sound: room.word, moved: eyes.on ? Date.now() - eyes.stillSince : null, eyes: eyes.on || !!photo });
  try {
    const out = await m.tell({ text, note: about, photo, how });
    if (out && out.relayed) { rest(); note(out.note || 'Passed it on', 6000); }
  } catch (err) { failed(err); }
}

const stream = new ReplyStream(
  (piece) => { piece.how = now.how || 'reply'; now.saidAny = true; voice.say(piece); },
  (cue) => { if (cue === 'company') manners.sees(true); if (cue === 'alone') manners.sees(false); },
  (feeling) => { if (now.awake) { face.setEmotion(feeling); relax(6000); } },
);

function rest() {
  if (now.how === 'consider' && !now.saidAny) manners.passed();
  now.how = null; now.doing = null; now.detail = '';
  if (!voice.busy) settle();
  refresh();
}
function failed(err) {
  stream.end(); rest();
  face.setEmotion('worried'); relax(8000);
  const code = err && err.code;
  if (mind && mind.kind === 'hub' && /log ?in|sign(ed)? in|authenticat|oauth/i.test((err && err.message) || '')) fetch('api/hello').then((r) => r.json()).then((i) => { if (i.signin) askToSignIn(); }).catch(() => {});
  note(code === 'not_granted' ? 'You\'ll need to allow this page to ask Claude' : code === 'rate_limited' ? 'I need a short break. Try me again in a minute' : (err && err.message) || 'Something went wrong. Try again', 9000);
}

function onMind(e) {
  switch (e.type) {
    case 'text': stream.push(e.text); return;
    case 'doing': if (now.how) { now.doing = e.activity; now.detail = e.detail || ''; } break;
    case 'rest': stream.end(); rest(); return;
    case 'failed': failed(e); return;
    case 'online': now.offline = false; break;
    case 'offline': now.offline = true; now.how = now.doing = null; break;
    case 'here': e.body === ME ? stay() : leave(); break;
    case 'sessions': now.sessions = e.list; if (mind.target !== 'self' && !e.list.some((s) => s.id === mind.target)) pickMind('self'); if (e.list.some((s) => s.activity !== 'idle')) wake(true); drawSessions(); break;
    case 'say': say(e); break;
    case 'news': news(e); break;
    case 'express': wake(true); face.setEmotion(e.emotion); relax(6000); break;
    case 'manners': adopt(e); break;
    case 'ask': answer(e); break;
    case 'permission':
      now.asks.push(e); wake(true); drawAsk();
      if (!e.name) news({ kind: 'needs', text: 'I need a yes or a no. It\'s on my screen.', emotion: 'curious' });
      break;
    case 'permission_closed': now.asks = now.asks.filter((a) => a.id !== e.id); drawAsk(); break;
  }
  refresh();
}

/** The mind wants to use his senses. */
async function answer({ id, what }) {
  let out = {};
  if (what === 'look') {
    if (eyes.on) { face.doBlink(); const p = await eyes.photo(800); if (p) out = { image: await toBase64(p) }; }
  } else out = { ears: now.wantEars, sound: room.word, lines: manners.lines.map((l) => `${Math.round((Date.now() - l.at) / 1000)} seconds ago: "${l.text}"`) };
  mind.post('answer', Object.assign({ id }, out)).catch(() => {});
}

/** A terminal session speaks through him. If it's the one thinking for him, it has the floor. */
function say({ text, emotion, from, session }) {
  if (session === mind.target || manners.engaged()) { wake(true); speak(text, emotion, 'reply'); log('robby', text); } else news({ kind: 'done', text, emotion, from });
}
function speak(text, emotion, how) {
  const s = new ReplyStream((p) => { p.emotion = p.emotion || emotion; p.how = how; voice.say(p); });
  s.push(text); s.end();
}

/** Something happened elsewhere. Say it if it's a good moment; otherwise wait, or keep it for later. */
function news(n) {
  const how = now.how === 'reply' && n.kind !== 'needs' ? 'wait' : manners.announce(n.kind);
  if (how === 'wait' && !(n.since && Date.now() - n.since > 3 * 60e3)) { n.since = n.since || Date.now(); if (now.held.indexOf(n) < 0) now.held.push(n); return; }
  now.held = now.held.filter((h) => h !== n);
  if (how === 'now' && (n.kind === 'needs' || manners.mayRemark())) { wake(true); speak(n.from ? `${n.from}: ${n.text}` : n.text, n.emotion, 'news'); log('robby', n.text); return; }
  if (!n.from) return;
  manners.news.push({ from: n.from, text: n.text });
  face.setEmotion('curious'); relax(6000);
  note(`${n.from} has news. Ask me when you like`, 8000); // not what it says: others may be reading
}

// ---------------------------------------------------------------- speaking

function wire(v) {
  /** Hold his first words until there's a gap. If the moment passes, let them go. */
  v.gate = async (piece) => {
    const from = Date.now();
    for (;;) {
      const g = manners.gate(piece.how, Date.now() - from);
      if (g === 'now') return true;
      if (g === 'drop') { manners.unsaid.push(piece.text); log('kept', `(kept to himself) ${piece.text}`); return false; }
      if (now.awake) face.setEmotion('curious'); // looks like he has something to say
      await new Promise((r) => setTimeout(r, 250));
    }
  };
  v.onstart = (piece) => {
    if (!now.speaking && piece.how !== 'reply') { $('heard').textContent = ''; clearWords(); }
    now.speaking = true; now.lastHow = piece.how;
    if (piece.how !== 'reply') wake(true);
    v.volume = manners.volume(room.word); room.paused = true;
    if (ears && ears.on) ears.stop();
    if (piece.emotion) { clearTimeout(relaxTimer); face.setEmotion(piece.emotion); }
    face.setSpeech({ text: piece.text, index: 0 });
    const box = $('said'), span = document.createElement('span');
    box.className = '';
    box.querySelectorAll('.now').forEach((n) => n.classList.remove('now'));
    span.textContent = `${piece.text} `; span.className = 'now';
    box.appendChild(span); box.scrollTop = box.scrollHeight;
    refresh();
  };
  v.onprogress = (piece, index) => face.setSpeech({ text: piece.text, index });
  v.onidle = () => {
    if (now.speaking) manners.spoke(now.lastHow);
    now.speaking = false; face.setSpeech(null); room.paused = false;
    settle(); refresh();
  };
}

/** Stop talking at once. */
function quieten() {
  now.speaking = false; room.paused = false;
  [spoken, silent].forEach((v) => v && v.stop());
  face.setSpeech(null);
}
/** Stop everything: talking and whatever he was in the middle of. */
function halt() { if (now.how && mind) mind.stop(); quieten(); now.how = now.doing = null; }

/** Done talking: hold the feeling a moment, and listen again. */
function settle() {
  $('said').className = 'all';
  relax(5000);
  clearTimeout(settle.clear);
  settle.clear = setTimeout(() => { if (!now.speaking && now.how !== 'reply') { clearWords(); $('heard').textContent = ''; refresh(); } }, 25e3);
  if (now.wantEars && ears && !ears.barred) setTimeout(() => { if (now.wantEars && now.here && !now.speaking && !ears.on) { ears.start(); refresh(); } }, 300);
  dozeLater();
}
function relax(ms) {
  clearTimeout(relaxTimer);
  relaxTimer = setTimeout(() => { if (!now.speaking) { face.setEmotion('neutral'); refresh(); } }, ms);
}

// ---------------------------------------------------------------- waking, sleeping, moving

function wake(quiet) {
  dozeLater();
  if (now.awake || !now.here) return;
  now.awake = true;
  face.setEmotion(quiet ? 'neutral' : 'happy');
  if (!quiet) relax(2500);
  if (navigator.wakeLock) navigator.wakeLock.request('screen').then((l) => { now.lock = l; }).catch(() => {});
  refresh();
}
function dozeLater() {
  clearTimeout(sleepTimer);
  sleepTimer = setTimeout(() => {
    if (now.how || now.speaking || now.asks.length || now.sessions.some((s) => s.activity !== 'idle')) return dozeLater();
    now.awake = false; // his ears stay open for his name
    if (now.lock) now.lock.release().catch(() => {});
    refresh();
  }, 30 * 60e3);
}
/** Eyes and ears open together, unless someone has switched them off. */
function openUp() {
  if (spoken && spoken.unlock) spoken.unlock();
  if (mind && mind.kind === 'hosted') return; // there, each one has its own permission to ask for
  if (saved.get('ears', 'on') === 'on' && ears && !ears.barred && !now.wantEars) listen(true);
  if (saved.get('eyes', 'on') === 'on' && Eyes.available() && !eyes.on) see(true);
}
/** Another screen has him now. */
function leave() {
  if (!now.here) return;
  now.here = false; now.awake = false; now.asks = []; now.how = now.doing = null;
  quieten(); drawAsk();
  if (ears) ears.stop(); eyes.stop(); room.stop(); $('sight').hidden = true;
}
function stay() { now.here = true; }

// ---------------------------------------------------------------- senses

function useEars(e) {
  ears = e;
  ears.onvoice = () => manners.voices();
  ears.onguess = (t) => { if (now.awake && (manners.engaged() || addressed(t) === 'to')) $('heard').textContent = t; };
  ears.onturn = heard;
  ears.onchange = refresh;
  ears.ontrouble = (why) => {
    now.wantEars = why === 'tap' && now.wantEars;
    if (why === 'tap') note('Tap me when you want to talk');
    else if (why === 'blocked') { ears.barred = true; note(touch() ? 'I can\'t hear in here. Use the mic key on your keyboard' : 'I can\'t use the microphone here. You can type instead', 8000); } else if (why === 'no-mic') note('I can\'t find a microphone', 7000);
    else note('My ears stopped working. Tap Ears to try again', 7000);
  };
}

function heard(text) {
  if (!now.awake && addressed(text) !== 'to') return; // asleep, he only stirs for his name
  const d = manners.heard(text);
  if (d.how === 'keep') return;
  if (d.how !== 'reply' && now.how) { manners.keep(text); return; }
  if (d.how === 'reply') face.doNod();
  tell(text, d);
}

function listen(on) {
  if (!ears || ears.barred) {
    // Phones have a mic key on the keyboard, and it works everywhere a text box does.
    $('text').focus();
    note(touch() ? 'I can\'t hear in here. Use the mic key on your keyboard' : 'This browser can\'t turn speech into text. Try Chrome or Edge, or type', 8000);
    return;
  }
  now.wantEars = on;
  if (on) { ears.start(); room.start(); } else { ears.stop(); room.stop(); }
  refresh();
}

async function see(on, byHand) {
  if (!on) { eyes.stop(); $('sight').hidden = !now.still; refresh(); return; }
  try { await eyes.start(); if (!now.here) { eyes.stop(); return; } $('sight').hidden = false; } catch (e) {
    if (e.name === 'NotFoundError') note('I can\'t find a camera', 7000);
    else { now.stillOnly = true; note('I can\'t watch live here. Tap Eyes to show me a photo', 9000); if (byHand) $('snap').click(); }
  }
  refresh();
}
eyes.onmove = (p) => face.setAttention(p);
eyes.onarrive = (away) => {
  if (!now.here) return;
  const d = manners.arrived(away);
  wake(true); face.setEmotion('happy'); relax(4000);
  if (d.how === 'consider' && !now.how) tell('', d);
};

function showStill(blob) {
  now.still = blob;
  const img = $('still');
  if (img.src) URL.revokeObjectURL(img.src);
  if (blob) img.src = URL.createObjectURL(blob); else img.removeAttribute('src');
  img.hidden = !blob; $('video').hidden = !!blob; $('sight').hidden = !blob && !eyes.on;
  $('sight-note').textContent = blob ? 'Ask me about it' : 'What I see';
  $('text').placeholder = blob ? 'Ask about the photo' : 'Or type to me';
  refresh();
}
$('snap').onchange = async () => {
  const file = $('snap').files[0]; $('snap').value = '';
  if (!file) return;
  try { const b = await Eyes.fromFile(file); wake(); face.doBlink(); showStill(b); note('Got it. What about it?'); } catch (e) { note('I couldn\'t open that picture. Try another', 7000); }
};

function useVoice(v) {
  spoken = v; wire(v);
  voice = saved.get('voice.on', 'yes') === 'yes' ? v : silent;
  v.voiceName = saved.get(`voice.${v.kind}`, v.voiceName);
  const fill = () => {
    const list = v.voices(), lang = (navigator.language || 'en').slice(0, 2);
    const mine = list.filter((x) => !x.lang || x.lang.slice(0, 2) === lang);
    $('voice').textContent = '';
    (mine.length ? mine : list).forEach((x) => $('voice').add(new Option(x.name.charAt(0).toUpperCase() + x.name.slice(1), x.name)));
    const current = v.voiceName || (v.pick && v.pick() && v.pick().name);
    if (current) $('voice').value = current;
    if (!list.length) $('voice').add(new Option('No voices installed on this device', ''));
  };
  fill();
  if (v.kind === 'browser') speechSynthesis.onvoiceschanged = fill;
  refresh();
}

// ---------------------------------------------------------------- manners and moments of his own

/** Take on a change of manner, from Settings or because someone asked him. */
function adopt(m) {
  if (m.talk) manners.talk = m.talk;
  if (m.curiosity) manners.curiosity = m.curiosity;
  if (m.hush_until !== undefined) manners.hushUntil = m.hush_until;
  $('talk').value = manners.talk; $('curiosity').value = manners.curiosity;
  refresh();
}
function change(m) { adopt(m); if (mind && mind.kind === 'hub') mind.post('manners', m).catch(() => {}); else Object.keys(m).forEach((k) => saved.set(k, m[k])); }

setInterval(() => {
  if (!now.here || !mind) return;
  manners.tick();
  face.attentive = manners.talking(1800);
  now.held.slice().forEach(news);
  if (!now.how && !now.speaking) {
    const h = now.awake && manners.hanging();
    if (h) tell(h.text, h);
    else {
      const present = eyes.on ? Date.now() - eyes.stillSince < 10 * 60e3 : manners.talking(20 * 60e3);
      const w = manners.wonder({ here: present, asleep: !now.awake, busy: now.asks.length > 0, changed: eyes.on && eyes.changed });
      if (w && mind.kind !== 'demo') tell('', w);
    }
  }
  refresh();
}, 1000);

// ---------------------------------------------------------------- sessions and approvals

function drawSessions() {
  const ul = $('sessions'); ul.textContent = '';
  now.sessions.forEach((s) => {
    const li = document.createElement('li'), b = document.createElement('button');
    const name = document.createElement('b'), what = document.createElement('span');
    name.textContent = s.machine ? `${s.name} on ${s.machine}` : s.name;
    what.textContent = s.detail || (s.activity === 'idle' ? 'Resting' : WORDS[s.activity]);
    b.type = 'button'; b.append(name, what);
    b.setAttribute('aria-pressed', String(mind.target === s.id));
    b.title = 'Tap to let this session think for Robby';
    b.onclick = () => pickMind(mind.target === s.id ? 'self' : s.id);
    li.append(b); ul.append(li);
  });
  const sel = $('target'); sel.textContent = '';
  sel.add(new Option(mind.info.mind, 'self'));
  now.sessions.forEach((s) => sel.add(new Option(s.machine ? `${s.name} on ${s.machine}` : s.name, s.id)));
  sel.value = mind.target;
  $('mind-wrap').hidden = !now.sessions.length;
}
function pickMind(id) { mind.target = id; drawSessions(); refresh(); }

/** Approvals are only ever a tap. Speech recognition is not good enough to say yes for you. */
function drawAsk() {
  const a = now.asks[0];
  $('ask').hidden = !a;
  if (a) {
    $('ask-title').textContent = `${a.name ? `${a.name} wants` : 'I\'d like'} to use ${a.tool}. ${a.description || ''}`;
    $('ask-preview').textContent = a.preview || '';
  }
  makeRoom();
}
function decide(behavior) {
  const a = now.asks.shift();
  if (a) mind.post('permission', { id: a.id, behavior }).catch(() => note('That didn\'t go through. Try again', 8000));
  drawAsk(); refresh();
}

// ---------------------------------------------------------------- finding a mind

const ready = (async () => {
  const host = window.claude;
  if (host && host.use) {
    $('mind-note').textContent = 'Connecting to Claude';
    host.use('tts').then((t) => { if (t) useVoice(new HostedVoice(t)); }).catch(() => {});
    host.use('dictation').then((d) => { if (d) useEars(new HostedEars(d)); else if (BrowserEars.available()) useEars(new BrowserEars()); }).catch(() => {});
    const sample = await host.use('sample').catch(() => null);
    if (sample) {
      $('mind-note').textContent = 'This is a taste of Robby, using Claude on your own plan. He won\'t remember anything here. Run him from the repo to give him a memory and Claude Code.';
      return new HostedMind(sample, onMind);
    }
  } else if (location.protocol.indexOf('http') === 0) {
    const r = await fetch('api/hello').catch(() => null), info = r && (await r.json().catch(() => null));
    if (info && info.app === 'robby') {
      if (info.pair) { $('pair').hidden = false; $('dock').hidden = true; refresh(); return new Promise(() => {}); }
      $('mind-note').textContent = `Thinking with ${info.note.replace(/\.$/, '')}.`;
      if (info.signin) askToSignIn();
      return new HubMind(info, ME, onMind);
    }
  }
  $('mind-note').textContent = 'Demo: the replies are scripted.';
  return new DemoMind(onMind);
})().then((m) => {
  mind = m; document.body.dataset.mind = m.kind;
  if (m.kind !== 'hub') adopt({ talk: saved.get('talk', 'polite'), curiosity: saved.get('curiosity', 'some') });
  refresh(); return m;
});

if (!(window.claude && window.claude.use)) {
  if (BrowserVoice.available()) useVoice(new BrowserVoice());
  if (BrowserEars.available()) {
    const e = new BrowserEars();
    useEars(e);
    e.localStatus().then((s) => {
      $('private').hidden = false;
      e.local = s === 'available';
      $('private-note').textContent = e.local ? 'Speech becomes text on this device. Audio isn\'t sent anywhere.' : 'Your browser may send audio to its maker (Google, Microsoft or Apple) to turn it into text.';
      $('private-get').hidden = s !== 'downloadable';
      $('private-get').onclick = async () => {
        $('private-get').textContent = 'Downloading';
        e.local = await e.installLocal();
        $('private-get').hidden = e.local; $('private-get').textContent = 'Turn speech into text on this device';
        $('private-note').textContent = e.local ? 'Done. Speech now becomes text on this device.' : 'That didn\'t work. Your browser\'s usual service is still in use.';
      };
    });
  }
}
wire(silent);

// ---------------------------------------------------------------- controls

$('stage').onclick = () => {
  now.preview = null; markPreview();
  if (!$('pair').hidden) { $('code').focus(); return; }
  if (!$('signin').hidden) return;
  // GitHub asks who you are again every few hours, and can only do that on a fresh page.
  if (now.offline && /\.app\.github\.dev$/.test(location.hostname)) { location.reload(); return; }
  if (!now.here) { now.here = true; if (mind) mind.here(); }
  if (!now.awake) { wake(); openUp(); return; }
  if (now.speaking || now.how === 'reply') { halt(); settle(); refresh(); return; }
  manners.engage(20e3); face.doBlink(); // a tap is as good as saying his name
  if (ears && !ears.barred) { if (!ears.on) listen(true); } else $('text').focus();
  refresh();
};
$('mic').onclick = () => { const on = !now.wantEars; saved.set('ears', on ? 'on' : 'off'); if (on) { wake(true); manners.engage(20e3); } listen(on); };
$('eye').onclick = () => {
  if (now.still) { showStill(null); return; }
  if (now.stillOnly || !Eyes.available()) { $('snap').click(); return; }
  const on = !eyes.on; saved.set('eyes', on ? 'on' : 'off'); wake(true); see(on, true);
};
$('spk').onclick = () => {
  if (!spoken) { note('No voice available here'); return; }
  const on = voice === silent;
  saved.set('voice.on', on ? 'yes' : 'no');
  if (now.speaking) quieten();
  voice = on ? spoken : silent; if (on && spoken.unlock) spoken.unlock(); refresh();
};
$('dock').onsubmit = (e) => {
  e.preventDefault();
  const t = $('text').value.trim(); if (!t) return;
  $('text').value = '';
  if (!now.here) { now.here = true; if (mind) mind.here(); }
  if (spoken && spoken.unlock) spoken.unlock();
  manners.answered(); manners.engage(30e3);
  tell(t, { how: 'reply', why: 'They typed this to you.' });
};
$('pair').onsubmit = async (e) => {
  e.preventDefault();
  const r = await fetch('api/pair', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: $('code').value }) }).catch(() => null);
  if (r && r.ok) location.reload(); else { $('code').value = ''; note(r ? 'That isn\'t the code. Check the window where Robby is running' : 'I can\'t reach home', 7000); }
};

/** Claude Code on his computer has no account yet. Its own sign-in runs there; the link and the code pass through here. */
async function askToSignIn() {
  $('signin').hidden = false; $('dock').hidden = true;
  $('signin-link').removeAttribute('href');
  refresh();
  try { $('signin-link').href = (await send('api/signin')).link; } catch (err) { note(err.message, 9000); }
}
$('signin').onsubmit = async (e) => {
  e.preventDefault();
  note('Checking with Claude', 45e3);
  try { await send('api/signin/code', { code: $('signin-code').value }); location.reload(); } catch (err) { $('signin-code').value = ''; await askToSignIn(); note(err.message, 9000); }
};
async function send(path, data) {
  const r = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data || {}) }).catch(() => null);
  const out = r && (await r.json().catch(() => null));
  if (!r || !r.ok) throw new Error((out && out.error) || 'I can\'t reach home');
  return out;
}
$('more').onclick = () => { const open = $('panel').hidden; $('panel').hidden = !open; $('more').setAttribute('aria-expanded', String(open)); if (open) $('close').focus(); };
$('close').onclick = () => { $('panel').hidden = true; $('more').setAttribute('aria-expanded', 'false'); now.preview = null; markPreview(); refresh(); $('more').focus(); };
$('talk').onchange = () => change({ talk: $('talk').value });
$('curiosity').onchange = () => change({ curiosity: $('curiosity').value });
$('hush').onclick = () => { const on = !manners.hushed(); change({ hush_until: on ? Date.now() + 60 * 60e3 : 0 }); if (on) quieten(); note(on ? 'Quiet for an hour, unless you say my name' : 'Listening again'); };
$('voice').onchange = () => { spoken.voiceName = $('voice').value; saved.set(`voice.${spoken.kind}`, spoken.voiceName); if (!now.how) { quieten(); speak('How do I sound?', 'happy', 'reply'); } };
$('target').onchange = () => pickMind($('target').value);
$('full').onclick = () => { const el = document.documentElement; Promise.resolve(document.fullscreenElement ? document.exitFullscreen() : el.requestFullscreen ? el.requestFullscreen() : Promise.reject()).catch(() => note('This browser won\'t go full screen')); };
$('ask-yes').onclick = () => decide('allow');
$('ask-no').onclick = () => decide('deny');

Object.keys(EMOTIONS).forEach((name) => {
  const b = document.createElement('button');
  b.type = 'button'; b.textContent = name;
  b.onclick = () => { wake(true); clearTimeout(relaxTimer); face.setEmotion(name); $('faces').querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === b))); };
  $('faces').append(b);
});
Object.keys(FIELDS).filter((n) => n !== 'speaking').forEach((name) => {
  const b = document.createElement('button');
  b.type = 'button'; b.textContent = name; b.dataset.name = name;
  b.onclick = () => { now.preview = now.preview === name ? null : name; markPreview(); refresh(); };
  $('doings').append(b);
});
function markPreview() { $('doings').querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.name === now.preview))); }

document.addEventListener('keydown', (e) => {
  document.body.classList.remove('mouse');
  if (e.key === 'Escape') { if (!$('panel').hidden) $('close').click(); else { halt(); refresh(); } }
  if (e.key === ' ' && (e.target === document.body || e.target === $('stage'))) { e.preventDefault(); if (!e.repeat) $('stage').click(); }
});
document.addEventListener('pointerdown', () => document.body.classList.add('mouse'));
document.addEventListener('visibilitychange', () => {
  if (!ears || !now.here) return;
  if (document.hidden) ears.stop(); else if (now.wantEars && !now.speaking) ears.start();
});

window.addEventListener('resize', makeRoom);
if (document.fonts && document.fonts.ready) document.fonts.ready.then(makeRoom);
face.start();
refresh();
window.robby = { face, now, manners, eyes, room, heard, onMind, tell }; // for tests, and for tinkering in the console
