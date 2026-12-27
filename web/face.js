// The face. Draws on one canvas and knows nothing about Claude, speech or the network.
//
// Two independent channels, so the face can be read from across a room:
//   activity -> the colour of the whole screen (what it is doing)
//   emotion  -> eyes, brows and mouth          (how it feels about it)
//
// Everything on screen is a number in `pose`. Each frame, every number is pulled
// toward its target by a damped spring, so any state can follow any other.

const INK = '#2a1533';
const WHITE = '#ffffff';
const IRIS = '#6d4a8f';
const TONGUE = '#ff6b7a';
const CHEEK = '255,84,120';

export const FIELDS = {
  asleep: '#33244a',
  idle: '#8cc8f5',
  speaking: '#8cc8f5',
  listening: '#ffc94a',
  thinking: '#c7a6f5',
  working: '#f7a8cf',
  waiting: '#ff6242',
  offline: '#a3adba',
};

// Resting values. An emotion lists only what it changes.
const REST = {
  lidL: 0.97, lidR: 0.97,      // upper lid: 0 closed, 1 fully open
  lowL: 0, lowR: 0,            // lower lid pushed up by a smile
  lidTilt: 0,                  // + angry slant, - sad slant
  pupil: 1,
  browL: 0, browR: 0,          // height
  browTilt: 0,                 // + frown, - worry
  smile: 0.2, open: 0, wide: 1, skew: 0, teeth: 0,
  cheek: 0,
  tilt: 0,                     // whole head
  lift: 0,
  lookX: 0, lookY: 0,          // glance added to the gaze
  bounce: 0,
};

export const EMOTIONS = {
  neutral: {},
  happy: { smile: 0.8, lowL: 0.34, lowR: 0.34, browL: 0.25, browR: 0.25, lift: 0.1 },
  laughing: { smile: 1, open: 0.62, teeth: 1, wide: 1.12, lowL: 0.8, lowR: 0.8, lidL: 0.8, lidR: 0.8, browL: 0.4, browR: 0.4, cheek: 0.6, bounce: 1 },
  excited: { smile: 0.95, open: 0.38, teeth: 1, wide: 1.15, lidL: 1.05, lidR: 1.05, pupil: 1.28, browL: 0.7, browR: 0.7, lift: 0.25, bounce: 0.5 },
  curious: { smile: 0.18, lidL: 0.92, lidR: 1.05, pupil: 1.15, browL: -0.05, browR: 0.75, tilt: 0.07, wide: 0.82 },
  surprised: { smile: 0, open: 0.62, wide: 0.5, lidL: 1.12, lidR: 1.12, pupil: 0.72, browL: 1, browR: 1, lift: 0.2 },
  confused: { smile: -0.2, skew: 0.6, lidL: 0.98, lidR: 0.62, browL: 0.65, browR: -0.35, browTilt: 0.12, tilt: -0.06, wide: 0.8 },
  skeptical: { smile: -0.05, skew: 0.5, lidL: 0.5, lidR: 0.66, browL: -0.45, browR: 0.6, browTilt: 0.15, lookX: 0.25, wide: 0.85 },
  worried: { smile: -0.4, lidL: 0.98, lidR: 0.98, pupil: 0.92, browL: 0.35, browR: 0.35, browTilt: -0.6, wide: 0.75 },
  sad: { smile: -0.65, lidL: 0.62, lidR: 0.62, lidTilt: -0.45, browL: 0.1, browR: 0.1, browTilt: -0.8, wide: 0.75, lookY: 0.45, lift: -0.25 },
  oops: { smile: -0.12, open: 0.2, teeth: 2, wide: 1.2, lidL: 1.02, lidR: 1.02, pupil: 0.75, browL: 0.5, browR: 0.5, browTilt: -0.45, lookX: 0.55 },
  proud: { smile: 0.62, skew: 0.18, lidL: 0.52, lidR: 0.52, lowL: 0.22, lowR: 0.22, browL: 0.35, browR: 0.35, tilt: -0.04, lift: 0.3 },
  wink: { smile: 0.75, skew: 0.35, lidL: 0.92, lidR: 0, browL: 0.45, browR: -0.15, tilt: 0.05 },
  focused: { smile: 0.04, lidL: 0.64, lidR: 0.64, browL: -0.35, browR: -0.35, browTilt: 0.28, wide: 0.72 },
};

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a, b, t) => a + (b - a) * t;
const ease = (t) => t * t * (3 - 2 * t);

// Rough mouth shapes from spelling. No audio analysis, so it works with every
// voice engine, including ones that never let the page hear their output.
const SHAPES = {
  a: [0.85, 1.05], e: [0.5, 1.15], i: [0.4, 1.15], o: [0.75, 0.68], u: [0.5, 0.58], y: [0.38, 1.1],
  m: [0, 0.95], b: [0, 0.95], p: [0, 0.95], f: [0.14, 1], v: [0.14, 1], w: [0.3, 0.55], q: [0.3, 0.6],
  l: [0.42, 1], r: [0.34, 0.8], t: [0.24, 1], d: [0.24, 1], n: [0.24, 1], s: [0.16, 1.1], z: [0.16, 1.1],
  c: [0.24, 1], k: [0.3, 1], g: [0.3, 1], h: [0.45, 1], j: [0.3, 0.75], x: [0.2, 1.05],
};
export function mouthAt(text, index) {
  const ch = (text[Math.floor(index)] || ' ').toLowerCase();
  const hit = SHAPES[ch];
  if (hit) return hit;
  if (/[\s.,;:!?)\]]/.test(ch)) return [0.03, 1];
  return [0.4, 1]; // digits and letters from other scripts
}

export class Face {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.pose = Object.assign({}, REST, { gazeX: 0, gazeY: 0, mOpen: 0, mWide: 1, wave: 0, sleep: 1 });
    this.vel = {};
    this.activity = 'asleep';
    this.emotion = 'neutral';
    this.attention = null;       // where the person is, from the webcam: {x, y} in -1..1
    this.speech = null;          // {text, index}
    this.blink = 0; this.blinkAt = 0; this.nextBlink = 1500;
    this.saccade = { x: 0, y: 0 }; this.nextSaccade = 0;
    this.nod = 0;
    this.attentive = false;      // someone is speaking: hold still and look at them
    this.roam = { x: 0, y: 0 }; this.nextRoam = 6000;
    this.last = 0;
    this.slow = 0; this.scale = Math.min(window.devicePixelRatio || 1, 2);
    this.calm = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.room = null;            // {top, bottom}: the part of the screen that's free, in px
    this.resize = this.resize.bind(this);
    this.frame = this.frame.bind(this);
    window.addEventListener('resize', this.resize);
    this.resize();
  }

  start() { if (!this.raf) this.raf = requestAnimationFrame(this.frame); }

  setActivity(name) { if (FIELDS[name]) this.activity = name; }
  setEmotion(name) { this.emotion = EMOTIONS[name] ? name : 'neutral'; }
  setAttention(point) { this.attention = point; }
  setSpeech(speech) { this.speech = speech; }
  setRoom(top, bottom) { this.room = { top, bottom }; if (this.pose.roomTop === undefined) { this.pose.roomTop = top; this.pose.roomBottom = bottom; } }
  doBlink() { this.blinkAt = this.now || 0; this.blinking = true; }
  doNod() { this.nod = 1; }

  resize() {
    const box = this.canvas.getBoundingClientRect();
    this.w = Math.max(1, box.width); this.h = Math.max(1, box.height);
    this.canvas.width = Math.round(this.w * this.scale);
    this.canvas.height = Math.round(this.h * this.scale);
  }

  target(t) {
    const goal = Object.assign({}, REST, EMOTIONS[this.emotion]);
    const calm = this.calm ? 0 : 1;
    let gx = 0, gy = 0, wave = 0, sleep = 0;
    if (this.attention) { gx = this.attention.x * 0.75; gy = this.attention.y * 0.5; } else if (this.activity === 'idle') { gx = this.roam.x; gy = this.roam.y; }

    switch (this.activity) {
      case 'asleep':
        sleep = 1; goal.lidL = goal.lidR = 0; goal.smile = 0.12; goal.wide = 0.6;
        goal.browL = goal.browR = -0.25; goal.lift = -0.3 + Math.sin(t / 1400) * 0.16 * calm; gx = gy = 0;
        break;
      case 'listening':
        goal.lidL += 0.08; goal.lidR += 0.08; goal.pupil *= 1.12; goal.browL += 0.22; goal.browR += 0.22;
        goal.tilt += 0.03;
        break;
      case 'thinking':
        // Eyes go up and wander, the mouth line starts to travel.
        gx = 0.55 + Math.sin(t / 900) * 0.3; gy = -0.65 + Math.sin(t / 1300) * 0.12; wave = 1;
        goal.browL += 0.1; goal.browR += 0.4; goal.wide *= 0.85; goal.open = 0; goal.smile *= 0.3;
        break;
      case 'working': {
        // Reads line by line: sweep right, snap back, drop a little.
        const line = (t % 1500) / 1500, row = Math.floor(t / 1500) % 3;
        gx = line < 0.86 ? lerp(-0.7, 0.7, line / 0.86) : lerp(0.7, -0.7, (line - 0.86) / 0.14);
        gy = 0.15 + row * 0.2;
        const f = EMOTIONS.focused;
        goal.lidL = Math.min(goal.lidL, f.lidL + 0.08); goal.lidR = Math.min(goal.lidR, f.lidR + 0.08);
        goal.browL += -0.25; goal.browR += -0.25; goal.browTilt += 0.18;
        goal.wide *= 0.8;
        break;
      }
      case 'waiting':
        goal.browL += 0.45; goal.browR += 0.45; goal.lidL = Math.max(goal.lidL, 1); goal.lidR = Math.max(goal.lidR, 1);
        goal.lift += Math.abs(Math.sin(t / 260)) * ((t % 3200) < 820 ? 0.28 : 0) * calm;
        break;
      case 'offline':
        goal.lidL = goal.lidR = 0.45; goal.smile = -0.15; goal.wide = 0.7; gy = 0.35;
        break;
    }

    if (goal.bounce && calm) goal.lift += Math.sin(t / 95) * 0.09 * goal.bounce;
    goal.tilt *= this.calm ? 0.3 : 1;
    goal.gazeX = clamp(gx + goal.lookX + this.saccade.x, -1, 1);
    goal.gazeY = clamp(gy + goal.lookY + this.saccade.y, -1, 1);
    goal.wave = wave * calm; goal.sleep = sleep;

    // Speech drives its own mouth values so an open-mouthed emotion still articulates.
    if (this.speech) {
      const m = mouthAt(this.speech.text, this.speech.index);
      goal.mOpen = m[0]; goal.mWide = m[1]; goal.open = Math.min(goal.open, 0.12);
    } else { goal.mOpen = 0; goal.mWide = 1; }
    if (this.room) { goal.roomTop = this.room.top; goal.roomBottom = this.room.bottom; }
    return goal;
  }

  step(dt, t) {
    const goal = this.target(t);
    const p = this.pose, v = this.vel;
    for (const k in goal) {
      if (p[k] === undefined) p[k] = goal[k];
      const fast = k === 'mOpen' || k === 'mWide' ? 46 : k === 'gazeX' || k === 'gazeY' ? 24 : 13;
      const damp = fast * (k === 'smile' || k === 'lift' || k.indexOf('brow') === 0 ? 1.45 : 1.9);
      // Two half-steps keep the springs stable when an old laptop drops to 15 fps.
      for (let i = 0; i < 2; i++) {
        const h = dt / 2;
        v[k] = (v[k] || 0) + ((goal[k] - p[k]) * fast * fast - (v[k] || 0) * damp) * h;
        p[k] += v[k] * h;
      }
      if (!isFinite(p[k])) { p[k] = goal[k]; v[k] = 0; }
    }

    // Blinks and tiny eye movements are what make it look alive at rest.
    if (!this.blinking && t > this.nextBlink && this.activity !== 'asleep') this.doBlink();
    if (this.blinking) {
      const b = (t - this.blinkAt) / 170;
      this.blink = b < 1 ? Math.sin(Math.PI * clamp(b, 0, 1)) : 0;
      if (b >= 1) {
        this.blinking = false;
        this.nextBlink = t + (Math.random() < 0.16 ? 160 : 2200 + Math.random() * 3800);
      }
    }
    // With nobody to look at he glances about, the way anyone does in a quiet room.
    if (t > this.nextRoam) {
      const away = !this.roam.x && !this.attentive;
      this.roam = away ? { x: (Math.random() - 0.5) * 1.5, y: (Math.random() - 0.6) * 0.8 } : { x: 0, y: 0 };
      this.nextRoam = t + (away ? 900 + Math.random() * 1600 : 5000 + Math.random() * 9000);
    }
    if (this.attentive) { this.saccade = { x: 0, y: 0 }; this.nextSaccade = t + 400; }
    if (t > this.nextSaccade) {
      this.saccade = { x: (Math.random() - 0.5) * 0.14, y: (Math.random() - 0.5) * 0.1 };
      this.nextSaccade = t + 500 + Math.random() * 1900;
    }
    this.nod *= Math.exp(-dt * 6);
  }

  frame(t) {
    this.raf = requestAnimationFrame(this.frame);
    // 30 fps is plenty for this drawing, and keeps the fan of an old laptop quiet.
    if (t - this.last < 31) return;
    const dt = Math.min((t - this.last) / 1000, 0.07);
    this.last = t; this.now = t;
    const began = performance.now();
    this.step(dt, t);
    this.draw(t);
    const cost = performance.now() - began;
    // Too slow for this machine: give up sharpness before giving up motion.
    this.slow = cost > 14 ? this.slow + 1 : Math.max(0, this.slow - 1);
    if (this.slow > 20 && this.scale > 0.75) { this.scale = Math.max(0.75, this.scale * 0.75); this.slow = 0; this.resize(); }
  }

  draw(t) {
    const { ctx, w, h, pose: p } = this;
    ctx.setTransform(this.scale, 0, 0, this.scale, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const top = p.roomTop === undefined ? 0 : p.roomTop, bottom = p.roomBottom === undefined ? h : p.roomBottom;
    const free = Math.max(120, bottom - top);
    const portrait = h > w;
    const u = Math.min(w / (portrait ? 4.2 : 5.2), free / 3.95); // one unit is a bit more than half an eye's height
    const nod = Math.sin(this.nod * Math.PI) * 0.16;
    ctx.translate(w / 2, top + free * 0.53 - p.lift * u * 0.45 + nod * u);
    ctx.rotate(p.tilt);
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';

    const ink = p.sleep > 0.5 ? '#b9a5dc' : INK;
    const gap = u * (portrait ? 1 : 1.3);
    const rx = u * (portrait ? 0.68 : 0.76);
    // The left eye is a touch bigger. Perfect symmetry looks like a logo, not somebody.
    this.eye(-gap, -u * 0.3, rx * 1.03, u * 0.82, p.lidL, p.lowL, p.lidTilt, ink, u, p);
    this.eye(gap, -u * 0.3, rx * 0.97, u * 0.77, p.lidR, p.lowR, -p.lidTilt, ink, u, p);
    this.brow(-gap, -u * 1.3, u, p.browL, p.browTilt, ink, 1);
    this.brow(gap, -u * 1.3, u, p.browR, -p.browTilt, ink, -1);
    if (p.cheek > 0.02) {
      ctx.fillStyle = `rgba(${CHEEK},${clamp(p.cheek * 0.5, 0, 0.5)})`;
      for (const s of [-1, 1]) {
        ctx.beginPath(); ctx.ellipse(s * gap * 1.42, u * 0.76, u * 0.32, u * 0.18, 0, 0, Math.PI * 2); ctx.fill();
      }
    }
    this.mouth(0, u * 1.02, u, p, ink, t);
  }

  eye(cx, cy, rx, ry, lidIn, low, tilt, ink, u, p) {
    const { ctx } = this;
    const lid = clamp(lidIn, 0, 1.15) * (1 - this.blink);
    const grow = lidIn > 1 ? 1 + (lidIn - 1) * 0.6 : 1;
    rx *= grow; ry *= grow;
    const shut = 1 - clamp(lid, 0, 1);
    const merge = ease(clamp((0.24 - lid) / 0.24, 0, 1)); // last stretch: the lids meet
    const N = 40, top = [], bot = [];
    for (let i = 0; i <= N; i++) {
      // Bunch the samples toward the corners, where the outline turns fastest.
      const s = Math.sin(((i / N) - 0.5) * Math.PI), k = Math.sign(s) * Math.pow(Math.abs(s), 0.72);
      const x = k * rx;
      // Squarish ovals, somewhere between an eye and a keycap.
      const edge = ry * Math.pow(Math.max(0, 1 - Math.pow(Math.abs(k), 2.6)), 1 / 2.6);
      const bow = 1 - k * k;
      let upper = -ry + shut * ry * 1.3 + bow * shut * ry * 0.34 + tilt * k * ry * 0.7;
      let lower = ry - low * ry * 1.25 - bow * low * ry * 0.5;
      let y0 = Math.max(-edge, upper), y1 = Math.min(edge, lower);
      if (y1 < y0) { const m = clamp((y0 + y1) / 2, -edge, edge); y0 = y1 = m; }
      y1 = lerp(y1, y0, merge);
      top.push([cx + x, cy + y0]); bot.push([cx + x, cy + y1]);
    }
    let gapMax = 0;
    for (let i = 0; i <= N; i++) gapMax = Math.max(gapMax, bot[i][1] - top[i][1]);

    if (gapMax > u * 0.05) {
      ctx.beginPath();
      top.forEach((q, i) => (i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1])));
      for (let i = N; i >= 0; i--) ctx.lineTo(bot[i][0], bot[i][1]);
      ctx.closePath();
      ctx.fillStyle = WHITE; ctx.fill();
      ctx.save(); ctx.clip();
      const r = rx * 0.56 * clamp(p.pupil, 0.4, 1.5);
      const px = cx + p.gazeX * rx * 0.46, py = cy + p.gazeY * ry * 0.44;
      ctx.fillStyle = INK;
      ctx.beginPath(); ctx.ellipse(px, py, r, r * 1.12, 0, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = IRIS; ctx.lineWidth = r * 0.2;
      ctx.beginPath(); ctx.ellipse(px, py, r * 0.76, r * 0.86, 0, 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = WHITE;
      const glint = Math.max(py - r * 0.42, top[N / 2][1] + r * 0.42); // stays below a heavy lid
      if (glint < py + r * 0.3) { ctx.beginPath(); ctx.ellipse(px + r * 0.34, glint, r * 0.27, r * 0.27, 0, 0, Math.PI * 2); ctx.fill(); }
      ctx.restore();
    }
    // One heavy line along the upper lid; it becomes the whole eye when shut.
    ctx.strokeStyle = ink; ctx.lineWidth = u * 0.115;
    ctx.beginPath();
    const a = gapMax > u * 0.05 ? 0 : 3, b = gapMax > u * 0.05 ? N : N - 3;
    for (let i = a; i <= b; i++) (i === a ? ctx.moveTo(top[i][0], top[i][1]) : ctx.lineTo(top[i][0], top[i][1]));
    ctx.stroke();
    if (gapMax > u * 0.05) {
      ctx.lineWidth = u * 0.05;
      ctx.beginPath();
      bot.forEach((q, i) => (i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1])));
      ctx.stroke();
    }
  }

  brow(cx, cy, u, height, tilt, ink, side) {
    const { ctx } = this;
    const y = cy - height * u * 0.34;
    const half = u * 0.46;
    ctx.save();
    ctx.translate(cx, y); ctx.rotate(tilt * 0.55 + side * -0.05);
    ctx.strokeStyle = ink; ctx.lineWidth = u * 0.15;
    ctx.beginPath(); ctx.moveTo(-half, u * 0.04);
    ctx.quadraticCurveTo(0, -u * (0.16 + Math.max(0, height) * 0.08), half, u * 0.04);
    ctx.stroke(); ctx.restore();
  }

  mouth(cx, cy, u, p, ink, t) {
    const { ctx } = this;
    const talk = clamp(p.mOpen, 0, 1.1);
    const open = Math.max(clamp(p.open, 0, 1.2), talk * 0.62);
    const half = u * (this.w > this.h ? 0.95 : 0.78) * clamp(p.wide, 0.35, 1.4) * lerp(1, clamp(p.mWide, 0.4, 1.3), clamp(talk * 2.5, 0, 1));
    const N = 26, top = [], bot = [];
    for (let i = 0; i <= N; i++) {
      const k = -1 + (2 * i) / N, bow = 1 - k * k;
      let y = p.smile * u * 0.46 * (bow - 0.55) + p.skew * -k * u * 0.13;
      y += Math.sin(k * 7 - t / 170) * u * 0.075 * p.wave * Math.pow(bow, 0.5);
      const lip = Math.pow(bow, 0.62);
      // A smile opens downward from a flat top lip; a round "oh" opens both ways.
      const up = open * u * lerp(0.42, 0.12, clamp(p.smile, 0, 1));
      const down = open * u * lerp(0.55, 0.85, clamp(p.smile, 0, 1));
      top.push([cx + k * half, cy + y - lip * up]);
      bot.push([cx + k * half, cy + y + lip * down]);
    }
    ctx.strokeStyle = ink; ctx.lineWidth = u * 0.12;
    if (open > 0.035) {
      ctx.beginPath();
      top.forEach((q, i) => (i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1])));
      for (let i = N; i >= 0; i--) ctx.lineTo(bot[i][0], bot[i][1]);
      ctx.closePath(); ctx.fillStyle = INK; ctx.fill();
      ctx.save(); ctx.clip();
      const mid = bot[N / 2][1];
      if (p.teeth > 1.2) { // gritted, for "oops"
        ctx.fillStyle = WHITE; ctx.fillRect(cx - half, cy - u, half * 2, u * 2);
        ctx.strokeStyle = INK; ctx.lineWidth = u * 0.035; ctx.beginPath();
        for (let i = 3; i < N; i += 4) { ctx.moveTo(top[i][0], top[i][1]); ctx.lineTo(bot[i][0], bot[i][1]); }
        ctx.stroke(); ctx.strokeStyle = ink; ctx.lineWidth = u * 0.12;
      } else {
        ctx.fillStyle = TONGUE;
        ctx.beginPath(); ctx.ellipse(cx, mid + u * 0.06, half * 0.5, open * u * 0.42, 0, 0, Math.PI * 2); ctx.fill();
        if (p.teeth > 0.2 && open > 0.12) {
          ctx.fillStyle = WHITE;
          ctx.beginPath();
          top.forEach((q, i) => (i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1])));
          for (let i = N; i >= 0; i--) ctx.lineTo(top[i][0], top[i][1] + u * 0.17 * clamp(p.teeth, 0, 1));
          ctx.closePath(); ctx.fill();
        }
      }
      ctx.restore();
      ctx.beginPath();
      top.forEach((q, i) => (i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1])));
      for (let i = N; i >= 0; i--) ctx.lineTo(bot[i][0], bot[i][1]);
      ctx.closePath(); ctx.stroke();
    } else {
      ctx.beginPath();
      top.forEach((q, i) => (i ? ctx.lineTo(q[0], (q[1] + bot[i][1]) / 2) : ctx.moveTo(q[0], (q[1] + bot[i][1]) / 2)));
      ctx.stroke();
    }
  }
}
