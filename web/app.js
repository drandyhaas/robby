// Ties the face, senses and brain together.

import { Face, EMOTIONS, FIELDS } from './face.js';
import { ReplyStream, plain } from './reply.js';
import { BrowserEars, HostedEars, BrowserVoice, HostedVoice, SilentVoice, Eyes } from './senses.js';
import { HostedBrain, HubBrain, DemoBrain } from './brains.js';

const $ = (id) => document.getElementById(id);
const face = new Face($('face'));
const eyes = new Eyes($('video'));
const silent = new SilentVoice();
let voice = silent, spoken = null, ears = null, brain = null;

const now = {
  awake: false, busy: false, doing: 'thinking', detail: '', speaking: false,
  wantEars: false, offline: false, asks: [], sessions: [], preview: null, note: '',
  still: null, stillOnly: false, // a photo waiting to go with the next message, where live video isn't allowed
};
let turnId = 0, followUntil = 0, relaxTimer = 0, sleepTimer = 0;

const saved = {
  get(k, d) { try { return localStorage.getItem(`face.${k}`) || d; } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(`face.${k}`, v); } catch (e) { /* private window */ } },
};

// ---------------------------------------------------------------- what the screen says

const WORDS = {
  asleep: 'Tap to wake me', idle: 'Ready', listening: 'Listening', thinking: 'Thinking',
  working: 'Working', waiting: 'Needs your OK', offline: 'Can\'t reach the hub', speaking: 'Talking',
};

/** Decide the one thing to show. Earlier lines win. */
function activity() {
  if (now.preview) return [now.preview];
  if (!now.awake) return ['asleep'];
  if (now.asks.length) return ['waiting'];
  if (now.offline) return ['offline'];
  if (now.speaking) return ['speaking'];
  if (now.busy) return [now.doing, now.detail];
  if (ears && ears.on) return ['listening'];
  const s = watched();
  if (s && s.activity === 'waiting') return ['waiting', s.detail];
  if (s && s.activity !== 'idle') return [s.activity, s.detail];
  return ['idle'];
}
/** The session to mirror: the one being talked to, else whichever is busiest. */
function watched() {
  const rank = { waiting: 3, working: 2, thinking: 1, idle: 0 };
  const picked = brain && now.sessions.find((s) => s.id === brain.target);
  return picked || now.sessions.slice().sort((a, b) => (rank[b.activity] || 0) - (rank[a.activity] || 0))[0];
}

function refresh() {
  const [act, detail] = activity();
  face.setActivity(act);
  document.body.dataset.activity = act;
  const s = watched();
  if (!now.busy && !now.speaking && s && s.emotion && !now.preview) face.setEmotion(s.emotion);
  $('status').textContent = now.note || detail || WORDS[act];
  $('mic').setAttribute('aria-pressed', String(now.wantEars));
  $('eye').setAttribute('aria-pressed', String(eyes.on || !!now.still));
  $('spk').setAttribute('aria-pressed', String(voice !== silent));
  makeRoom();
}

/** The face fills whatever the words leave free. */
function makeRoom() {
  const talkingSpace = $('said').textContent || $('heard').textContent;
  const floor = !$('ask').hidden ? $('ask') : talkingSpace ? $('captions') : $('dock');
  face.setRoom($('status').getBoundingClientRect().bottom, floor.getBoundingClientRect().top);
}

function note(text, ms = 5000) {
  now.note = text; refresh();
  clearTimeout(note.timer); note.timer = setTimeout(() => { now.note = ''; refresh(); }, ms);
}

function caption(piece) {
  const span = document.createElement('span');
  span.textContent = `${piece.text} `;
  $('said').appendChild(span);
  piece.span = span;
}

function log(who, text) {
  const li = document.createElement('li');
  li.className = who; li.textContent = text;
  $('log').prepend(li);
  while ($('log').children.length > 60) $('log').lastChild.remove();
}

// ---------------------------------------------------------------- a turn of conversation

async function turn(text) {
  wake();
  hush();
  const id = ++turnId;
  now.busy = true; now.doing = 'thinking'; now.detail = '';
  if (ears) ears.stop();
  $('heard').textContent = text; $('said').textContent = ''; $('said').className = '';
  log('me', text);
  refresh();

  // The blink is the shutter. If it didn't blink, it didn't look.
  // A session elsewhere asks for its own photo when it wants one.
  let photo = null;
  const elsewhere = brain && brain.target && brain.target !== 'self';
  if (now.still && !elsewhere) { photo = now.still; showStill(null); } else if (eyes.on && !elsewhere) { face.doBlink(); photo = await eyes.photo(); }

  let all = '';
  const stream = new ReplyStream((piece) => { if (id === turnId) { caption(piece); voice.say(piece); } });
  try {
    const out = await (await brainReady).ask({ text, photo }, {
      delta(t) { if (id === turnId) { all += t; stream.push(t); } },
      doing(act, detail) { if (id === turnId) { now.doing = act; now.detail = detail || ''; refresh(); } },
    });
    if (id !== turnId) return;
    stream.end();
    if (out && out.relayed) note(out.note || 'Passed it on', 6000);
  } catch (err) {
    if (id !== turnId) return;
    stream.end();
    face.setEmotion('worried');
    note(explain(err), 9000);
  }
  now.busy = false;
  if (all) log('claude', plain(all));
  if (!voice.busy) settle();
  refresh();
}

function explain(err) {
  const code = err && err.code;
  if (code === 'not_granted') return 'You\'ll need to allow this page to ask Claude';
  if (code === 'rate_limited') return 'Claude needs a short break. Try again in a minute';
  return (err && err.message) || 'Something went wrong. Try again';
}

/** Stop talking and drop whatever was coming. */
function hush() {
  if (now.busy || now.speaking) { turnId++; if (now.busy && brain) brain.stop(); }
  now.busy = false; now.speaking = false;
  [spoken, silent].forEach((v) => v && v.stop());
  face.setSpeech(null);
}

/** Speech finished: hold the feeling a moment, then hand the turn back. */
function settle() {
  $('said').className = 'all';
  followUntil = Date.now() + 20e3;
  clearTimeout(relaxTimer);
  relaxTimer = setTimeout(() => { if (!now.busy && !now.speaking) { face.setEmotion('neutral'); refresh(); } }, 5000);
  clearTimeout(settle.clear);
  settle.clear = setTimeout(() => { if (!now.busy && !now.speaking) { $('said').textContent = ''; $('heard').textContent = ''; refresh(); } }, 25e3);
  if (now.wantEars && ears && $('mode').value !== 'tap') setTimeout(() => { if (now.wantEars && !now.busy && !now.speaking) { ears.start(); refresh(); } }, 300);
  else if (now.wantEars && $('mode').value === 'tap') { now.wantEars = false; }
  dozeLater();
}

function wire(v) {
  v.onstart = (piece) => {
    now.speaking = true;
    if (ears && ears.on) ears.stop();
    if (piece.emotion) face.setEmotion(piece.emotion);
    face.setSpeech({ text: piece.text, index: 0 });
    const box = $('said');
    box.querySelectorAll('.now').forEach((n) => n.classList.remove('now'));
    if (piece.span) { piece.span.classList.add('now'); box.scrollTop = piece.span.offsetTop - box.offsetHeight / 3; }
    refresh();
  };
  v.onprogress = (piece, index) => face.setSpeech({ text: piece.text, index });
  v.onidle = () => { now.speaking = false; face.setSpeech(null); if (!now.busy) settle(); refresh(); };
}

/** Something said by a session elsewhere, or by the face itself. */
function announce(text, emotion) {
  if (now.busy) return; // the person's own conversation comes first
  wake(true);
  if (!now.speaking) { $('heard').textContent = ''; $('said').textContent = ''; $('said').className = ''; }
  const s = new ReplyStream((piece) => { piece.emotion = piece.emotion || emotion; caption(piece); voice.say(piece); });
  s.push(text); s.end(); log('claude', plain(text));
}

// ---------------------------------------------------------------- sleep

function wake(quiet) {
  dozeLater();
  if (now.awake) return;
  now.awake = true;
  face.setEmotion(quiet ? 'neutral' : 'happy');
  if (!quiet) { clearTimeout(relaxTimer); relaxTimer = setTimeout(() => { face.setEmotion('neutral'); }, 2500); }
  if (navigator.wakeLock) navigator.wakeLock.request('screen').then((l) => { now.lock = l; }).catch(() => {});
  refresh();
}
function dozeLater() {
  clearTimeout(sleepTimer);
  sleepTimer = setTimeout(() => {
    if (now.busy || now.speaking || now.asks.length || now.sessions.some((s) => s.activity !== 'idle')) return dozeLater();
    now.awake = false;
    // Listening for its name carries on through a nap. Anything else stops.
    if ($('mode').value !== 'name' && ears) { now.wantEars = false; ears.stop(); }
    if (now.lock) now.lock.release().catch(() => {});
    refresh();
  }, 10 * 60e3);
}

// ---------------------------------------------------------------- senses

function useEars(e) {
  ears = e;
  ears.onguess = (t) => { if ($('mode').value === 'open' || awaitingMe() || hasName(t)) $('heard').textContent = t; };
  ears.onturn = (t) => {
    face.doNod();
    if ($('mode').value === 'name' && !awaitingMe() && !hasName(t)) { $('heard').textContent = ''; return; }
    turn(t);
  };
  ears.onchange = refresh;
  ears.ontrouble = (why) => {
    now.wantEars = why === 'tap' && now.wantEars;
    if (why === 'tap') note('Tap me when you want to talk');
    else if (why === 'blocked') { ears.barred = true; note(matchMedia('(pointer: coarse)').matches ? 'I can\'t hear in here. Use the mic key on your keyboard' : 'I can\'t use the microphone here. You can type instead', 8000); }
    else if (why === 'no-mic') note('I can\'t find a microphone', 7000);
    else note('My ears stopped working. Tap to try again', 7000);
  };
}
const hasName = (t) => /\b(rob(by|bie|i|ie)|claude?|cloud|clawed|clod|klaud)\b/i.test(t);
const awaitingMe = () => Date.now() < followUntil;

function toggleEars(on) {
  if (!ears || ears.barred) {
    // Phones have a mic key on the keyboard, and it works everywhere a text box does.
    $('text').focus();
    note(matchMedia('(pointer: coarse)').matches ? 'I can\'t hear in here. Use the mic key on your keyboard' : 'This browser can\'t turn speech into text. Try Chrome or Edge, or type', 8000);
    return;
  }
  now.wantEars = on;
  if (on) { hush(); wake(); followUntil = Date.now() + 20e3; ears.start(); } else ears.stop();
  refresh();
}

async function toggleEyes() {
  if (eyes.on) { eyes.stop(); $('sight').hidden = true; refresh(); return; }
  if (now.still) { showStill(null); return; }
  if (now.stillOnly || !Eyes.available()) { $('snap').click(); return; }
  try {
    await eyes.start();
    $('sight').hidden = false; wake(); face.doBlink();
  } catch (e) {
    if (e.name === 'NotFoundError') note('I can\'t find a camera', 7000);
    else { now.stillOnly = true; note('I can\'t watch live here. Tap Eyes to show me a photo', 9000); $('snap').click(); }
  }
  refresh();
}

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
eyes.onmove = (p) => face.setAttention(p);
eyes.onarrive = () => { if (!now.awake) { wake(); } };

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
    if (!list.length) $('voice').add(new Option('No voices installed on this computer', ''));
  };
  fill();
  if (v.kind === 'browser') speechSynthesis.onvoiceschanged = fill;
  refresh();
}

// ---------------------------------------------------------------- news from the hub

function fromHub(e) {
  switch (e.type) {
    case 'online': now.offline = false; break;
    case 'offline': now.offline = true; break;
    case 'sessions': {
      now.sessions = e.list;
      if (brain.target !== 'self' && !e.list.some((s) => s.id === brain.target)) pickTarget('self');
      if (e.list.some((s) => s.activity !== 'idle')) wake(true);
      drawSessions();
      break;
    }
    case 'speak': announce(e.text, e.emotion); break;
    case 'express': wake(true); face.setEmotion(e.emotion); clearTimeout(relaxTimer); relaxTimer = setTimeout(() => { face.setEmotion('neutral'); }, 6000); break;
    case 'look': answerLook(e); break;
    case 'permission': now.asks.push(e); wake(true); drawAsk(); break;
    case 'permission_closed': now.asks = now.asks.filter((a) => a.id !== e.id); drawAsk(); break;
  }
  refresh();
}

async function answerLook({ id }) {
  let image = null;
  if (eyes.on) { face.doBlink(); const p = await eyes.photo(800); if (p) image = await blobTo64(p); }
  brain.post('frame', { id, image }).catch(() => {});
}
const blobTo64 = (b) => new Promise((done) => { const r = new FileReader(); r.onload = () => done(r.result.split(',')[1]); r.readAsDataURL(b); });

function drawSessions() {
  const ul = $('sessions'); ul.textContent = '';
  now.sessions.forEach((s) => {
    const li = document.createElement('li'), b = document.createElement('button');
    const name = document.createElement('b'), what = document.createElement('span');
    name.textContent = s.machine ? `${s.name} on ${s.machine}` : s.name;
    what.textContent = s.detail || WORDS[s.activity];
    b.type = 'button'; b.append(name, what);
    b.setAttribute('aria-pressed', String(brain.target === s.id));
    b.title = 'Tap to talk to this session';
    b.onclick = () => pickTarget(brain.target === s.id ? 'self' : s.id);
    li.append(b); ul.append(li);
  });
  const sel = $('target'); sel.textContent = '';
  sel.add(new Option('Claude on this laptop', 'self'));
  now.sessions.forEach((s) => sel.add(new Option(s.machine ? `${s.name} on ${s.machine}` : s.name, s.id)));
  sel.value = brain.target;
  $('talk-wrap').hidden = !now.sessions.length;
}
function pickTarget(id) { brain.target = id; drawSessions(); refresh(); }

/** Approvals are only ever a tap. Speech recognition is not good enough to say yes for you. */
function drawAsk() {
  const a = now.asks[0];
  $('ask').hidden = !a;
  if (!a) return;
  $('ask-title').textContent = `${a.name} wants to use ${a.tool}. ${a.description || ''}`;
  $('ask-preview').textContent = a.preview || '';
}
function answerAsk(behavior) {
  const a = now.asks.shift();
  if (a) brain.post('permission', { id: a.id, session: a.session, behavior }).catch(() => note('That didn\'t go through. Answer in the terminal', 8000));
  drawAsk(); refresh();
}

// ---------------------------------------------------------------- finding a brain

const brainReady = (async () => {
  const host = window.claude;
  if (host && host.use) {
    $('brain-note').textContent = 'Connecting to Claude';
    host.use('tts').then((t) => { if (t) useVoice(new HostedVoice(t)); }).catch(() => {});
    host.use('dictation').then((d) => { if (d) useEars(new HostedEars(d)); else if (BrowserEars.available()) useEars(new BrowserEars()); }).catch(() => {});
    const sample = await host.use('sample').catch(() => null);
    if (sample) {
      $('brain-note').textContent = 'You\'re talking to Claude on your own plan. To connect a Claude Code session on another machine, run the hub from the repo.';
      return new HostedBrain(sample);
    }
  } else if (location.protocol.indexOf('http') === 0) {
    const info = await fetch('api/hello').then((r) => (r.ok ? r.json() : null)).catch(() => null);
    if (info && info.app === 'robby') {
      $('brain-note').textContent = info.note;
      brain = new HubBrain(info, fromHub);
      return brain;
    }
  }
  $('brain-note').textContent = 'Demo mode: the replies are scripted. Run the hub to talk to Claude.';
  return new DemoBrain();
})().then((b) => { brain = b; document.body.dataset.brain = b.kind; refresh(); return b; });

if (!(window.claude && window.claude.use)) {
  if (BrowserVoice.available()) useVoice(new BrowserVoice());
  if (BrowserEars.available()) {
    const e = new BrowserEars();
    useEars(e);
    e.localStatus().then((s) => {
      $('private').hidden = false;
      e.local = s === 'available';
      $('private-note').textContent = e.local ? 'Speech becomes text on this laptop. Audio isn\'t sent anywhere.' : 'Your browser may send audio to its maker (Google, Microsoft or Apple) to turn it into text.';
      $('private-get').hidden = s !== 'downloadable';
      $('private-get').onclick = async () => {
        $('private-get').textContent = 'Downloading';
        e.local = await e.installLocal();
        $('private-get').hidden = e.local; $('private-get').textContent = 'Turn speech into text on this laptop';
        $('private-note').textContent = e.local ? 'Done. Speech now becomes text on this laptop.' : 'That didn\'t work. Your browser\'s usual service is still in use.';
      };
    });
  }
}
wire(silent);

// ---------------------------------------------------------------- controls

$('stage').onclick = () => {
  now.preview = null; markPreview();
  if (!now.awake) { wake(); return; }
  if (now.speaking || now.busy) { hush(); if (ears) toggleEars(true); refresh(); return; }
  if (ears && ears.on) { ears.finish(); if (!now.busy) toggleEars(false); return; }
  if (ears && !ears.barred) toggleEars(true); else { face.doBlink(); $('text').focus(); }
};
$('mic').onclick = () => toggleEars(!now.wantEars);
$('eye').onclick = toggleEyes;
$('spk').onclick = () => {
  if (!spoken) { note('No voice available here'); return; }
  const on = voice === silent;
  saved.set('voice.on', on ? 'yes' : 'no');
  if (now.speaking) hush();
  voice = on ? spoken : silent; refresh();
};
$('dock').onsubmit = (e) => { e.preventDefault(); const t = $('text').value.trim(); if (t) { $('text').value = ''; turn(t); } };
$('more').onclick = () => { const open = $('panel').hidden; $('panel').hidden = !open; $('more').setAttribute('aria-expanded', String(open)); if (open) $('close').focus(); };
$('close').onclick = () => { $('panel').hidden = true; $('more').setAttribute('aria-expanded', 'false'); now.preview = null; markPreview(); refresh(); $('more').focus(); };
$('mode').value = saved.get('mode', 'open');
$('mode').onchange = () => saved.set('mode', $('mode').value);
$('voice').onchange = () => { spoken.voiceName = $('voice').value; saved.set(`voice.${spoken.kind}`, spoken.voiceName); if (!now.busy) { hush(); announce('[happy] How do I sound?'); } };
$('target').onchange = () => pickTarget($('target').value);
$('full').onclick = () => { const el = document.documentElement; (document.fullscreenElement ? document.exitFullscreen() : el.requestFullscreen()).catch(() => note('This browser won\'t go full screen here')); };
$('ask-yes').onclick = () => answerAsk('allow');
$('ask-no').onclick = () => answerAsk('deny');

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
  if (e.key === 'Escape') { if (!$('panel').hidden) $('close').click(); else { hush(); refresh(); } }
  if (e.key === ' ' && (e.target === document.body || e.target === $('stage'))) { e.preventDefault(); if (!e.repeat) $('stage').click(); }
});
document.addEventListener('pointerdown', () => document.body.classList.add('mouse'));
document.addEventListener('visibilitychange', () => { if (document.hidden && ears && ears.on && $('mode').value !== 'name') { now.wantEars = false; ears.stop(); } });

window.addEventListener('resize', makeRoom);
if (document.fonts && document.fonts.ready) document.fonts.ready.then(makeRoom);
face.start();
refresh();
window.__face = { face, now, turn, announce }; // for tests and tinkering in the console
