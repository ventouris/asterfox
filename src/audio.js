// Asterfox audio: 100% synthesized with the Web Audio API (no files, no network).
//
//   const audio = new Audio();
//   audio.unlock();                 // inside a user gesture (pointerdown/keydown/touchend). Cheap; call on every gesture.
//   audio.play('coin');             // SFX (no-op before unlock / when muted / when unsupported)
//   audio.startMusic(level.music);  // or 'menu'. May be called before unlock: starts once unlocked.
//   audio.stopMusic();
//   audio.setMuted(true); audio.muted;
//   audio.setMusicRate(1.15);       // red-star speed boost; reset to 1 by every startMusic()
//
// Everything that makes sound is built by plain functions taking (V, time, ...) where
// V = { ctx, out, wet, noise }, so the same code runs against an OfflineAudioContext
// (see dev/audio.html?offline=1). `AudioLab` exports those internals for testing.

const AC = (typeof window !== 'undefined') ? (window.AudioContext || window.webkitAudioContext) : null;

const EPS = 0.0001;
const LOOKAHEAD = 0.12;       // seconds of music scheduled ahead
const TICK_MS = 25;
const MAX_SFX_VOICES = 12;
const SFX_LEVEL = 0.6;
const MUSIC_LEVEL = 0.25;

const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const mod = (a, n) => ((a % n) + n) % n;

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function hashStr(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
const pick = (rnd, arr) => arr[Math.floor(rnd() * arr.length) % arr.length];
function pickW(rnd, pairs) { // [[value, weight], ...]
  let sum = 0; for (const p of pairs) sum += p[1];
  let r = rnd() * sum;
  for (const p of pairs) { r -= p[1]; if (r <= 0) return p[0]; }
  return pairs[pairs.length - 1][0];
}

// ---------------------------------------------------------------------------------------------
// Per-context caches (noise buffer, pulse wave, reverb impulse)
// ---------------------------------------------------------------------------------------------
const caches = new WeakMap();
function cacheOf(ctx) { let c = caches.get(ctx); if (!c) { c = {}; caches.set(ctx, c); } return c; }

function noiseBuffer(ctx) {
  const c = cacheOf(ctx);
  if (!c.noise) {
    const len = Math.floor(ctx.sampleRate * 2);
    const b = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = b.getChannelData(0);
    const r = mulberry32(777);
    for (let i = 0; i < len; i++) d[i] = r() * 2 - 1;
    c.noise = b;
  }
  return c.noise;
}
function pulseWave(ctx) { // 25% pulse: cute chiptune timbre
  const c = cacheOf(ctx);
  if (!c.pulse) {
    const n = 40, real = new Float32Array(n), imag = new Float32Array(n);
    for (let k = 1; k < n; k++) real[k] = (2 / (k * Math.PI)) * Math.sin(k * Math.PI * 0.25);
    c.pulse = ctx.createPeriodicWave(real, imag);
  }
  return c.pulse;
}
function impulse(ctx, seconds = 1.9) { // soft, dark-ish stereo tail
  const sr = ctx.sampleRate, len = Math.floor(sr * seconds);
  const b = ctx.createBuffer(2, len, sr);
  const r = mulberry32(4242);
  for (let ch = 0; ch < 2; ch++) {
    const d = b.getChannelData(ch);
    let y = 0;
    for (let i = 0; i < len; i++) {
      const p = i / len;
      const a = 0.55 - 0.45 * p;               // one-pole lowpass, darker over time
      y += a * ((r() * 2 - 1) - y);
      const fadeIn = Math.min(1, i / (sr * 0.004));
      d[i] = y * Math.pow(1 - p, 2.6) * fadeIn * 0.5;
    }
  }
  return b;
}
function softClipCurve() {
  const n = 2048, c = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1, ax = Math.abs(x);
    const y = ax < 0.8 ? ax : 0.8 + 0.18 * Math.tanh((ax - 0.8) / 0.18);
    c[i] = Math.sign(x) * y;
  }
  return c;
}

// ---------------------------------------------------------------------------------------------
// Graph: buses -> compressor -> limiter -> soft clip -> master (mute) -> destination
// ---------------------------------------------------------------------------------------------
function gainNode(ctx, v) { const g = ctx.createGain(); g.gain.value = v; return g; }

export function buildGraph(ctx, destination) {
  const mix = gainNode(ctx, 1);
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -12; comp.knee.value = 10; comp.ratio.value = 3;
  comp.attack.value = 0.005; comp.release.value = 0.25;
  const lim = ctx.createDynamicsCompressor();
  lim.threshold.value = -3; lim.knee.value = 0; lim.ratio.value = 20;
  lim.attack.value = 0.002; lim.release.value = 0.1;
  const shaper = ctx.createWaveShaper(); shaper.curve = softClipCurve();
  const master = gainNode(ctx, 1);
  mix.connect(comp); comp.connect(lim); lim.connect(shaper); shaper.connect(master); master.connect(destination);

  const reverbIn = gainNode(ctx, 1);
  const conv = ctx.createConvolver(); conv.buffer = impulse(ctx);
  const reverbOut = gainNode(ctx, 0.6);
  reverbIn.connect(conv); conv.connect(reverbOut); reverbOut.connect(mix);

  const sfx = gainNode(ctx, SFX_LEVEL); sfx.connect(mix);
  const sfxWet = gainNode(ctx, SFX_LEVEL); sfxWet.connect(reverbIn);
  const duck = gainNode(ctx, 1); duck.connect(mix);
  const duckWet = gainNode(ctx, 1); duckWet.connect(reverbIn);
  const music = gainNode(ctx, MUSIC_LEVEL); music.connect(duck);
  const musicWet = gainNode(ctx, MUSIC_LEVEL); musicWet.connect(duckWet);
  return { ctx, mix, master, sfx, sfxWet, music, musicWet, duck, duckWet, reverbIn, noise: noiseBuffer(ctx) };
}

// ---------------------------------------------------------------------------------------------
// Building blocks
// ---------------------------------------------------------------------------------------------
function route(V, node, send = 0, pan = 0) {
  const ctx = V.ctx;
  let n = node;
  if (pan && ctx.createStereoPanner) { const p = ctx.createStereoPanner(); p.pan.value = clamp(pan, -1, 1); n.connect(p); n = p; }
  n.connect(V.out);
  if (send > 0 && V.wet) { const s = gainNode(ctx, send); n.connect(s); s.connect(V.wet); }
}

// Click-free envelope: 0 -> (linear) peak -> (exp) peak*s -> hold -> (exp) ~0 -> (linear) 0.
// Returns the time the source can be stopped.
function env(param, t, peak, o = {}) {
  const a = Math.max(0.001, o.a ?? 0.005), d = o.d ?? 0, s = o.s ?? 1, r = Math.max(0.01, o.r ?? 0.1), dur = o.dur ?? 0;
  peak = Math.max(peak, EPS * 3);
  const sus = Math.max(peak * s, EPS * 2);
  param.setValueAtTime(0, t);
  param.linearRampToValueAtTime(peak, t + a);
  let te = t + a;
  if (d > 0 && s < 1) { te += d; param.exponentialRampToValueAtTime(sus, te); }
  const level = (d > 0 && s < 1) ? sus : peak;
  const hold = Math.max(t + dur, te);
  if (hold > te + 0.0005) param.setValueAtTime(level, hold);
  param.exponentialRampToValueAtTime(EPS, hold + r);
  param.linearRampToValueAtTime(0, hold + r + 0.01);
  return hold + r + 0.02;
}

// Apply automation points [[dt, value], ...] (first = set, rest = exp ramps) to a param.
function automate(param, t, pts, lin = false) {
  param.setValueAtTime(pts[0][1], t + pts[0][0]);
  for (let i = 1; i < pts.length; i++) {
    const [dt, v] = pts[i];
    if (lin) param.linearRampToValueAtTime(v, t + dt);
    else param.exponentialRampToValueAtTime(Math.max(v, EPS), t + dt);
  }
}

function makeFilter(ctx, f, t) {
  const bq = ctx.createBiquadFilter();
  bq.type = f.type || 'lowpass';
  bq.Q.value = f.Q ?? 0.7;
  if (f.pts) automate(bq.frequency, t, f.pts);
  else bq.frequency.setValueAtTime(f.f, t);
  return bq;
}

// Oscillator voice.  o: { t, type, f, pts (freq automation [[dt,Hz]...]), lin, detune, peak, a,d,s,dur,r,
//                         filter:{type,f|pts,Q}, vib:{rate, cents, delay, decay}, send, pan }
function tone(V, o) {
  const ctx = V.ctx, t = o.t;
  const osc = ctx.createOscillator();
  if (o.type === 'pulse') osc.setPeriodicWave(pulseWave(ctx)); else osc.type = o.type || 'sine';
  if (o.pts) automate(osc.frequency, t, o.pts, o.lin); else osc.frequency.setValueAtTime(o.f, t);
  if (o.detune) osc.detune.setValueAtTime(o.detune, t);
  const g = ctx.createGain();
  const end = env(g.gain, t, o.peak ?? 0.3, o);
  let node = osc;
  if (o.filter) { const bq = makeFilter(ctx, o.filter, t); node.connect(bq); node = bq; }
  node.connect(g);
  if (o.vib) {
    const base = o.f || (o.pts ? o.pts[0][1] : 440);
    const depth = base * (Math.pow(2, (o.vib.cents ?? 15) / 1200) - 1);
    const lfo = ctx.createOscillator(); lfo.frequency.value = o.vib.rate ?? 5.5;
    const lg = ctx.createGain();
    const dl = o.vib.delay ?? 0;
    lg.gain.setValueAtTime(0, t);
    lg.gain.linearRampToValueAtTime(depth, t + dl + 0.05);
    if (o.vib.decay) lg.gain.exponentialRampToValueAtTime(Math.max(depth * 0.05, EPS), t + dl + 0.05 + o.vib.decay);
    lfo.connect(lg); lg.connect(osc.frequency);
    lfo.start(t); lfo.stop(end);
  }
  route(V, g, o.send || 0, o.pan || 0);
  osc.start(t); osc.stop(end);
  return end;
}

// Filtered noise.  o: { t, peak, a,d,s,dur,r, filter:{type,f|pts,Q}, send, pan, rate }
function noise(V, o) {
  const ctx = V.ctx, t = o.t;
  const src = ctx.createBufferSource();
  src.buffer = V.noise; src.loop = true;
  if (o.rate) src.playbackRate.value = o.rate;
  const g = ctx.createGain();
  const end = env(g.gain, t, o.peak ?? 0.2, o);
  let node = src;
  if (o.filter) { const bq = makeFilter(ctx, o.filter, t); node.connect(bq); node = bq; }
  if (o.filter2) { const bq = makeFilter(ctx, o.filter2, t); node.connect(bq); node = bq; }
  node.connect(g);
  route(V, g, o.send || 0, o.pan || 0);
  src.start(t, Math.random() * 1.5);
  src.stop(end);
  return end;
}

// FM bell.  o: { peak, decay, ratio, index, a, send, pan }
function bell(V, t, m, o = {}) {
  const ctx = V.ctx, f = mtof(m);
  const decay = o.decay ?? 0.8, ratio = o.ratio ?? 2, index = o.index ?? 1.2;
  const car = ctx.createOscillator(); car.type = 'sine'; car.frequency.setValueAtTime(f, t);
  const md = ctx.createOscillator(); md.type = 'sine'; md.frequency.setValueAtTime(f * ratio, t);
  const mg = ctx.createGain();
  mg.gain.setValueAtTime(f * index, t);
  mg.gain.exponentialRampToValueAtTime(Math.max(f * index * 0.06, 0.01), t + decay * 0.6);
  md.connect(mg); mg.connect(car.frequency);
  const g = ctx.createGain();
  const end = env(g.gain, t, o.peak ?? 0.2, { a: o.a ?? 0.002, r: decay });
  car.connect(g);
  route(V, g, o.send ?? 0.3, o.pan || 0);
  car.start(t); md.start(t); car.stop(end); md.stop(end);
  return end;
}

// ---------------------------------------------------------------------------------------------
// SFX — each (V, t, p) => end time
// ---------------------------------------------------------------------------------------------
const MAJ = [0, 2, 4, 5, 7, 9, 11, 12]; // coin streak climbs a major scale up to the octave

const SFX = {
  coin(V, t, p = {}) {
    const k = 2 ** ((p.semis || 0) / 12);
    const f1 = mtof(83) * k, f2 = mtof(88) * k; // B5 -> E6, the classic bling
    const pts = [[0, f1], [0.07, f1], [0.075, f2]];
    tone(V, { t, type: 'square', pts, lin: true, peak: 0.16, a: 0.003, dur: 0.075, r: 0.34, filter: { type: 'lowpass', f: 5200, Q: 0.5 }, send: 0.15 });
    return tone(V, { t, type: 'sine', pts, lin: true, peak: 0.34, a: 0.003, dur: 0.075, r: 0.38, send: 0.15 });
  },
  fruit(V, t) {
    noise(V, { t, peak: 0.25, a: 0.002, r: 0.04, filter: { type: 'bandpass', f: 1600, Q: 1.5 } });
    tone(V, { t, type: 'sine', pts: [[0, 260], [0.06, 950]], peak: 0.5, a: 0.004, dur: 0.03, r: 0.12 });
    tone(V, { t: t + 0.08, type: 'sine', pts: [[0, 480], [0.05, 1400]], peak: 0.38, a: 0.004, dur: 0.02, r: 0.12, send: 0.15 });
    return tone(V, { t: t + 0.05, type: 'triangle', f: 720, peak: 0.16, a: 0.01, r: 0.3, vib: { rate: 17, cents: 120, decay: 0.3 }, send: 0.2 });
  },
  star(V, t) {
    const notes = [84, 88, 91, 96, 100, 103];
    let end = t;
    notes.forEach((m, i) => {
      end = Math.max(end, bell(V, t + i * 0.055, m, { peak: 0.2, decay: 0.7, ratio: 3, index: 0.9, send: 0.45, pan: i % 2 ? 0.35 : -0.35 }));
      tone(V, { t: t + i * 0.055, type: 'triangle', f: mtof(m), peak: 0.08, a: 0.003, r: 0.25 });
    });
    const sh = noise(V, { t, peak: 0.07, a: 0.15, dur: 0.35, r: 0.5, filter: { type: 'highpass', f: 7500, Q: 0.7 }, send: 0.5 });
    return Math.max(end, sh);
  },
  power(V, t) {
    tone(V, { t, type: 'sawtooth', pts: [[0, 180], [0.55, 880]], peak: 0.12, a: 0.05, dur: 0.45, r: 0.2, filter: { type: 'lowpass', pts: [[0, 400], [0.55, 5000]], Q: 2 }, send: 0.2 });
    tone(V, { t, type: 'square', pts: [[0, 181], [0.55, 884]], peak: 0.06, a: 0.05, dur: 0.45, r: 0.2, filter: { type: 'lowpass', pts: [[0, 400], [0.55, 4000]], Q: 1 } });
    noise(V, { t, peak: 0.3, a: 0.2, dur: 0.25, r: 0.25, filter: { type: 'bandpass', pts: [[0, 400], [0.6, 6000]], Q: 1.4 }, send: 0.2 });
    let end = t;
    [84, 88, 91, 96].forEach((m, i) => { end = Math.max(end, bell(V, t + 0.5 + i * 0.04, m, { peak: 0.14, decay: 0.6, ratio: 2, index: 1, send: 0.4, pan: (i - 1.5) * 0.25 })); });
    return end;
  },
  jump(V, t) {
    tone(V, { t, type: 'triangle', pts: [[0, 520], [0.14, 1240]], peak: 0.1, a: 0.004, dur: 0.06, r: 0.14 });
    return tone(V, { t, type: 'sine', pts: [[0, 260], [0.14, 620], [0.2, 590]], peak: 0.5, a: 0.004, dur: 0.06, r: 0.18, vib: { rate: 28, cents: 60, decay: 0.2 } });
  },
  land(V, t) {
    noise(V, { t, peak: 0.45, a: 0.003, r: 0.16, filter: { type: 'lowpass', f: 800, Q: 0.7 } });
    return tone(V, { t, type: 'sine', pts: [[0, 160], [0.14, 60]], peak: 0.9, a: 0.004, dur: 0.02, r: 0.28 });
  },
  slide(V, t) {
    tone(V, { t, type: 'sine', pts: [[0, 620], [0.35, 240]], peak: 0.12, a: 0.03, dur: 0.15, r: 0.2 });
    return noise(V, { t, peak: 0.6, a: 0.04, dur: 0.15, r: 0.22, filter: { type: 'bandpass', pts: [[0, 2800], [0.38, 500]], Q: 1.2 }, send: 0.1 });
  },
  lane(V, t) {
    return noise(V, { t, peak: 1.2, a: 0.02, dur: 0.02, r: 0.16, filter: { type: 'bandpass', pts: [[0, 1300], [0.12, 4200]], Q: 1.1 } });
  },
  hit(V, t) {
    noise(V, { t, peak: 0.15, a: 0.002, r: 0.03, filter: { type: 'bandpass', f: 1200, Q: 1 } });
    tone(V, { t, type: 'sine', pts: [[0, 560], [0.12, 190]], peak: 0.5, a: 0.003, r: 0.2 });
    tone(V, { t, type: 'triangle', pts: [[0, 280], [0.12, 95]], peak: 0.25, a: 0.003, r: 0.2 });
    return tone(V, { t: t + 0.08, type: 'triangle', f: 340, peak: 0.22, a: 0.02, dur: 0.1, r: 0.45, vib: { rate: 9, cents: 160, decay: 0.55 }, send: 0.15 });
  },
  smash(V, t) {
    tone(V, { t, type: 'sine', pts: [[0, 170], [0.15, 48]], peak: 0.6, a: 0.003, r: 0.32 });
    noise(V, { t, peak: 0.35, a: 0.003, r: 0.28, filter: { type: 'lowpass', pts: [[0, 3200], [0.25, 350]], Q: 0.8 }, send: 0.15 });
    noise(V, { t: t + 0.01, peak: 0.12, a: 0.002, r: 0.1, filter: { type: 'bandpass', f: 2600, Q: 2 } });
    tone(V, { t: t + 0.02, type: 'triangle', pts: [[0, 600], [0.06, 1500]], peak: 0.2, a: 0.003, r: 0.08 });
    let end = t + 0.5;
    [91, 96].forEach((m, i) => { end = Math.max(end, bell(V, t + 0.09 + i * 0.05, m, { peak: 0.1, decay: 0.45, ratio: 3, index: 0.8, send: 0.35, pan: i ? 0.3 : -0.3 })); });
    return end;
  },
  lose(V, t) { // "wah wah wah waaah" (soft muted trombone)
    const notes = [[55, 0, 0.26], [54, 0.3, 0.26], [53, 0.6, 0.26], [52, 0.9, 0.62]];
    let end = t;
    for (const [m, dt, len] of notes) {
      const f = mtof(m), last = len > 0.5;
      const fpts = [[0, 300], [0.08, 1500], [len, 450]];
      tone(V, { t: t + dt, type: 'sawtooth', f, peak: 0.16, a: 0.03, dur: len - 0.05, r: 0.12, filter: { type: 'lowpass', pts: fpts, Q: 2.5 }, vib: last ? { rate: 6, cents: 35, delay: 0.15 } : null, send: 0.15 });
      end = tone(V, { t: t + dt, type: 'triangle', f, peak: 0.26, a: 0.03, dur: len - 0.05, r: 0.12, vib: last ? { rate: 6, cents: 35, delay: 0.15 } : null });
    }
    return end;
  },
  win(V, t) { // little fanfare, ~2 s
    const seq = [[67, 0, 0.11], [72, 0.13, 0.11], [76, 0.26, 0.11], [79, 0.39, 0.26], [76, 0.7, 0.12], [79, 0.85, 0.95]];
    let end = t;
    for (const [m, dt, len] of seq) {
      const f = mtof(m);
      tone(V, { t: t + dt, type: 'sawtooth', f, peak: 0.1, a: 0.02, dur: len, r: 0.15, filter: { type: 'lowpass', pts: [[0, 900], [0.05, 3500], [len + 0.1, 1800]], Q: 1 }, vib: len > 0.5 ? { rate: 5.5, cents: 14, delay: 0.25 } : null, send: 0.25 });
      tone(V, { t: t + dt, type: 'pulse', f, peak: 0.1, a: 0.01, dur: len, r: 0.15, filter: { type: 'lowpass', f: 4000 } });
      end = tone(V, { t: t + dt, type: 'triangle', f, peak: 0.2, a: 0.01, dur: len, r: 0.18 });
    }
    // chord under the last note
    for (const m of [60, 64, 67, 72]) {
      tone(V, { t: t + 0.85, type: 'sawtooth', f: mtof(m), peak: 0.035, a: 0.05, dur: 0.9, r: 0.3, filter: { type: 'lowpass', f: 1800 }, send: 0.3 });
      tone(V, { t: t + 0.85, type: 'triangle', f: mtof(m), peak: 0.06, a: 0.05, dur: 0.9, r: 0.3 });
    }
    tone(V, { t: t + 0.85, type: 'sine', pts: [[0, 140], [0.1, 50]], peak: 0.4, a: 0.003, r: 0.25 });
    noise(V, { t: t + 0.85, peak: 0.08, a: 0.003, r: 1.1, filter: { type: 'highpass', f: 6000 }, send: 0.3 });
    [84, 88, 91, 96, 100].forEach((m, i) => { end = Math.max(end, bell(V, t + 1.05 + i * 0.07, m, { peak: 0.09, decay: 0.7, ratio: 3, index: 0.8, send: 0.45, pan: (i - 2) * 0.2 })); });
    return Math.max(end, t + 2.1);
  },
  click(V, t) {
    tone(V, { t, type: 'triangle', f: 2100, peak: 0.08, a: 0.002, r: 0.06 });
    return tone(V, { t, type: 'sine', pts: [[0, 900], [0.04, 1500]], peak: 0.6, a: 0.003, dur: 0.015, r: 0.13 });
  },
  unlock(V, t) {
    let end = t;
    [88, 92, 95, 100, 104].forEach((m, i) => {
      end = Math.max(end, bell(V, t + i * 0.075, m, { peak: 0.18, decay: 0.9, ratio: 2, index: 1.1, send: 0.5, pan: (i - 2) * 0.25 }));
    });
    for (const m of [76, 80, 83]) tone(V, { t, type: 'sine', f: mtof(m), peak: 0.06, a: 0.08, dur: 0.4, r: 0.6, send: 0.4 });
    noise(V, { t: t + 0.1, peak: 0.05, a: 0.2, dur: 0.3, r: 0.5, filter: { type: 'highpass', f: 8000 }, send: 0.5 });
    return end;
  },
  count(V, t) {
    tone(V, { t, type: 'square', f: mtof(74), peak: 0.07, a: 0.004, dur: 0.12, r: 0.08, filter: { type: 'lowpass', f: 3000 } });
    return tone(V, { t, type: 'triangle', f: mtof(74), peak: 0.45, a: 0.004, dur: 0.12, r: 0.1 });
  },
  go(V, t) {
    tone(V, { t, type: 'square', f: mtof(86), peak: 0.07, a: 0.004, dur: 0.35, r: 0.15, filter: { type: 'lowpass', f: 4000 }, send: 0.15 });
    tone(V, { t, type: 'triangle', f: mtof(93), peak: 0.12, a: 0.004, dur: 0.35, r: 0.15 });
    return tone(V, { t, type: 'triangle', f: mtof(86), peak: 0.45, a: 0.004, dur: 0.35, r: 0.18, send: 0.15 });
  },
  gameover(V, t) { // gentle sad little melody, ~2 s
    const seq = [[76, 0, 0.28], [74, 0.3, 0.28], [72, 0.6, 0.28], [71, 0.9, 0.28], [69, 1.2, 0.8]];
    let end = t;
    for (const [m, dt, len] of seq) {
      tone(V, { t: t + dt, type: 'sine', f: mtof(m), peak: 0.26, a: 0.03, dur: len, r: 0.25, vib: { rate: 5, cents: 14, delay: 0.12 }, send: 0.3 });
      end = Math.max(end, bell(V, t + dt, m, { peak: 0.08, decay: 0.6, ratio: 4, index: 0.6, send: 0.3 }));
    }
    for (const m of [57, 60, 64]) end = Math.max(end, tone(V, { t, type: 'triangle', f: mtof(m), peak: 0.06, a: 0.3, dur: 1.5, r: 0.5, send: 0.4 }));
    return end;
  },
};
const SFX_NAMES = Object.keys(SFX);
const SFX_MIN_GAP = { lane: 0.04, coin: 0.03, click: 0.03, land: 0.06 };
// per-sound trim (balanced with the offline test in dev/audio.html?offline=1)
const SFX_TRIM = { coin: 1.4, fruit: 1.35, star: 1.35, power: 1.9, jump: 1.3, land: 1.4, slide: 1.2, lane: 1.8, hit: 1.9,
  smash: 2.1, lose: 1.3, win: 1.1, click: 1.7, unlock: 1.3, count: 1.3, go: 1.1, gameover: 1.2 };

// Play one SFX on a fresh voice gain. Returns { gain, wet, end } or null.
export function playSfx(ctx, graph, name, t, p) {
  const fn = SFX[name];
  if (!fn) return null;
  const trim = SFX_TRIM[name] ?? 1;
  const gain = gainNode(ctx, trim), wet = gainNode(ctx, trim);
  gain.connect(graph.sfx); wet.connect(graph.sfxWet);
  const end = fn({ ctx, out: gain, wet, noise: graph.noise }, t, p || {});
  return { gain, wet, end };
}

// ---------------------------------------------------------------------------------------------
// Music instruments — (V, t, midi | midi[], dur, vel)
// ---------------------------------------------------------------------------------------------
const INST = {
  // leads
  pulse(V, t, m, dur, v) {
    const f = mtof(m), d = Math.max(0.05, dur * 0.85);
    tone(V, { t, type: 'pulse', f, peak: 0.14 * v, a: 0.006, d: 0.12, s: 0.6, dur: d, r: 0.08, filter: { type: 'lowpass', f: 3400 }, vib: { rate: 5.5, cents: 10, delay: 0.18 }, send: 0.12 });
    tone(V, { t, type: 'triangle', f, peak: 0.16 * v, a: 0.006, d: 0.15, s: 0.75, dur: d, r: 0.1 });
  },
  flute(V, t, m, dur, v) {
    const f = mtof(m);
    tone(V, { t, type: 'sine', f, peak: 0.22 * v, a: 0.05, d: 0.2, s: 0.8, dur: dur * 0.95, r: 0.22, vib: { rate: 5, cents: 14, delay: 0.15 }, send: 0.35 });
    tone(V, { t, type: 'triangle', f, detune: 5, peak: 0.08 * v, a: 0.05, dur: dur * 0.95, r: 0.2, send: 0.35 });
  },
  wobble(V, t, m, dur, v) {
    const f = mtof(m), d = Math.max(0.06, dur * 0.65);
    tone(V, { t, type: 'triangle', f, peak: 0.24 * v, a: 0.01, d: 0.1, s: 0.7, dur: d, r: 0.12, vib: { rate: 6.5, cents: 28 }, send: 0.25 });
    tone(V, { t, type: 'square', f, peak: 0.035 * v, a: 0.01, dur: d, r: 0.08, filter: { type: 'lowpass', f: 1600 }, vib: { rate: 6.5, cents: 28 } });
  },
  brass(V, t, m, dur, v) {
    const f = mtof(m), d = Math.max(0.08, dur * 0.9);
    const fp = [[0, 700], [0.06, 2800], [0.35, 1500]];
    tone(V, { t, type: 'sawtooth', f, detune: -7, peak: 0.07 * v, a: 0.025, d: 0.2, s: 0.8, dur: d, r: 0.12, filter: { type: 'lowpass', pts: fp, Q: 1 }, vib: { rate: 5.5, cents: 10, delay: 0.25 }, send: 0.25 });
    tone(V, { t, type: 'sawtooth', f, detune: 7, peak: 0.07 * v, a: 0.025, d: 0.2, s: 0.8, dur: d, r: 0.12, filter: { type: 'lowpass', pts: fp, Q: 1 }, send: 0.25 });
    tone(V, { t, type: 'triangle', f, peak: 0.12 * v, a: 0.02, dur: d, r: 0.12 });
  },
  bell(V, t, m, dur, v) {
    bell(V, t, m, { peak: 0.26 * v, decay: Math.max(0.6, dur + 0.5), ratio: 2, index: 1.1, send: 0.45 });
    tone(V, { t, type: 'sine', f: mtof(m), peak: 0.1 * v, a: 0.01, dur: dur * 0.8, r: 0.3, send: 0.3 });
  },
  musicbox(V, t, m, dur, v) {
    bell(V, t, m, { peak: 0.22 * v, decay: Math.max(0.5, dur + 0.35), ratio: 4, index: 0.7, send: 0.35 });
    tone(V, { t, type: 'triangle', f: mtof(m), peak: 0.12 * v, a: 0.006, d: 0.1, s: 0.6, dur: dur * 0.8, r: 0.12 });
  },
  arp(V, t, m, dur, v) {
    bell(V, t, m, { peak: 0.09 * v, decay: 0.55, ratio: 3, index: 0.7, send: 0.5, pan: ((m % 5) - 2) * 0.2 });
  },
  // bass
  bassTri(V, t, m, dur, v) {
    const f = mtof(m), d = Math.max(0.05, dur * 0.8);
    tone(V, { t, type: 'triangle', f, peak: 0.42 * v, a: 0.005, d: 0.1, s: 0.7, dur: d, r: 0.06 });
    tone(V, { t, type: 'sine', f, peak: 0.18 * v, a: 0.005, dur: d, r: 0.06 });
  },
  bassSine(V, t, m, dur, v) {
    const f = mtof(m);
    tone(V, { t, type: 'sine', f, peak: 0.36 * v, a: 0.03, dur: dur * 0.9, r: 0.25 });
    tone(V, { t, type: 'triangle', f, peak: 0.12 * v, a: 0.03, dur: dur * 0.9, r: 0.25 });
  },
  bassPizz(V, t, m, dur, v) {
    tone(V, { t, type: 'triangle', f: mtof(m), peak: 0.45 * v, a: 0.003, r: 0.28 });
    tone(V, { t, type: 'sine', f: mtof(m + 12), peak: 0.06 * v, a: 0.003, r: 0.1 });
  },
  bassSaw(V, t, m, dur, v) {
    const f = mtof(m), d = Math.max(0.05, dur * 0.8);
    tone(V, { t, type: 'sawtooth', f, peak: 0.16 * v, a: 0.005, d: 0.1, s: 0.6, dur: d, r: 0.05, filter: { type: 'lowpass', f: 480, Q: 1 } });
    tone(V, { t, type: 'sine', f, peak: 0.25 * v, a: 0.005, dur: d, r: 0.05 });
  },
  // chords
  stab(V, t, ms, dur, v) {
    for (const m of ms) tone(V, { t, type: 'triangle', f: mtof(m), peak: 0.07 * v, a: 0.004, r: 0.16, send: 0.15 });
  },
  pad(V, t, ms, dur, v) {
    ms.forEach((m, i) => {
      const f = mtof(m), pan = (i - 1) * 0.35;
      tone(V, { t, type: 'sawtooth', f, detune: -8, peak: 0.022 * v, a: 0.45, dur, r: 0.7, filter: { type: 'lowpass', f: 1100 }, send: 0.5, pan });
      tone(V, { t, type: 'sawtooth', f, detune: 8, peak: 0.022 * v, a: 0.45, dur, r: 0.7, filter: { type: 'lowpass', f: 1100 }, send: 0.5, pan: -pan });
      tone(V, { t, type: 'triangle', f, peak: 0.04 * v, a: 0.45, dur, r: 0.7, send: 0.4 });
    });
  },
  // drums
  kick(V, t, m, dur, v) {
    tone(V, { t, type: 'sine', pts: [[0, 150], [0.1, 48]], peak: 0.65 * v, a: 0.002, r: 0.28 });
    noise(V, { t, peak: 0.06 * v, a: 0.001, r: 0.02, filter: { type: 'lowpass', f: 3000 } });
  },
  snare(V, t, m, dur, v) {
    noise(V, { t, peak: 0.28 * v, a: 0.002, r: 0.16, filter: { type: 'bandpass', f: 2000, Q: 0.7 }, send: 0.15 });
    tone(V, { t, type: 'triangle', pts: [[0, 250], [0.08, 175]], peak: 0.2 * v, a: 0.002, r: 0.1 });
  },
  hat(V, t, m, dur, v) {
    noise(V, { t, peak: 0.1 * v, a: 0.001, r: 0.045, filter: { type: 'highpass', f: 7500 }, pan: 0.25 });
  },
  shaker(V, t, m, dur, v) {
    noise(V, { t, peak: 0.1 * v, a: 0.015, r: 0.07, filter: { type: 'bandpass', f: 5500, Q: 1.2 }, pan: -0.2 });
  },
  clap(V, t, m, dur, v) {
    noise(V, { t, peak: 0.18 * v, a: 0.001, r: 0.03, filter: { type: 'bandpass', f: 2400, Q: 1.8 } });
    noise(V, { t: t + 0.012, peak: 0.22 * v, a: 0.001, r: 0.09, filter: { type: 'bandpass', f: 2400, Q: 1.8 }, send: 0.2 });
  },
  rim(V, t, m, dur, v) {
    tone(V, { t, type: 'triangle', f: 1700, peak: 0.1 * v, a: 0.001, r: 0.03 });
    tone(V, { t, type: 'sine', f: 820, peak: 0.12 * v, a: 0.001, r: 0.05 });
  },
  tom(V, t, m, dur, v) {
    const f = mtof(m);
    tone(V, { t, type: 'sine', pts: [[0, f], [0.15, f * 0.62]], peak: 0.45 * v, a: 0.002, r: 0.28 });
  },
  crash(V, t, m, dur, v) {
    noise(V, { t, peak: 0.07 * v, a: 0.002, r: 1.2, filter: { type: 'highpass', f: 5000 }, send: 0.3 });
  },
};

// ---------------------------------------------------------------------------------------------
// Composer: music params -> 8-bar looping song (events per 16th step)
// ---------------------------------------------------------------------------------------------
const SCALES = {
  major: [0, 2, 4, 5, 7, 9, 11], minor: [0, 2, 3, 5, 7, 8, 10], dorian: [0, 2, 3, 5, 7, 9, 10],
  lydian: [0, 2, 4, 6, 7, 9, 11], pentatonic: [0, 2, 4, 7, 9],
};
// chord progressions (scale degrees of the 7-note harmony scale; diminished chords avoided)
const PROGS = {
  major: {
    happy: [[0, 4, 5, 3], [0, 3, 4, 0], [0, 5, 3, 4], [0, 3, 0, 4]],
    dreamy: [[0, 5, 3, 4], [0, 2, 3, 0], [0, 3, 5, 4]],
    icy: [[0, 3, 5, 4], [0, 5, 3, 0], [0, 2, 5, 3]],
    epic: [[0, 4, 5, 3], [5, 3, 0, 4]],
    spooky: [[5, 3, 0, 4], [5, 2, 3, 4]],
    menu: [[0, 5, 3, 4], [0, 4, 5, 3]],
  },
  lydian: { _: [[0, 1, 0, 1], [0, 1, 4, 0], [0, 1, 5, 4], [0, 5, 1, 0]] },
  minor: {
    spooky: [[0, 5, 3, 4], [0, 3, 0, 4], [0, 6, 5, 4]],
    epic: [[0, 5, 2, 6], [0, 6, 5, 6], [0, 3, 5, 6]],
    _: [[0, 5, 2, 6], [0, 3, 6, 2], [0, 5, 3, 6]],
  },
  dorian: {
    epic: [[0, 2, 6, 3], [0, 6, 3, 0], [0, 3, 6, 0]],
    _: [[0, 3, 0, 3], [0, 3, 6, 0], [0, 6, 3, 4], [0, 2, 3, 0]],
  },
};
const RHYTHMS = {
  bouncy: [
    [[0, 2], [2, 2], [4, 2], [6, 2], [8, 4], [12, 4]],
    [[0, 2], [2, 2], [4, 4], [8, 2], [10, 2], [12, 4]],
    [[0, 3], [3, 3], [6, 2], [8, 2], [10, 2], [12, 4]],
    [[0, 2], [2, 1], [3, 1], [4, 2], [6, 2], [8, 4], [12, 2], [14, 2]],
    [[0, 4], [4, 2], [6, 2], [8, 4], [12, 4]],
    [[0, 2], [4, 2], [6, 2], [8, 2], [10, 2], [12, 4]],
    [[0, 3], [3, 1], [4, 4], [8, 3], [11, 1], [12, 4]],
  ],
  smooth: [
    [[0, 4], [4, 4], [8, 8]],
    [[0, 6], [6, 2], [8, 8]],
    [[0, 4], [4, 2], [6, 2], [8, 8]],
    [[0, 8], [8, 4], [12, 4]],
    [[0, 4], [4, 4], [8, 4], [12, 4]],
    [[0, 6], [6, 2], [8, 4], [12, 4]],
  ],
};
const END_RHYTHM = { bouncy: [[0, 2], [2, 2], [4, 4], [8, 8]], smooth: [[0, 4], [4, 4], [8, 8]] };
const CONTOUR = [[1, 26], [-1, 26], [2, 12], [-2, 12], [0, 9], [3, 6], [-3, 5], [4, 2]];

const STYLES = {
  happy: { lead: 'pulse', bass: 'bounce', chords: 'stab', drums: 'pop', rh: 'bouncy', double: 'bell', stacc: 1, gain: 0.7 },
  dreamy: { lead: 'flute', bass: 'long', chords: 'pad', drums: 'soft', rh: 'smooth', arp: 8, double: null, stacc: 1, gain: 0.5 },
  spooky: { lead: 'wobble', bass: 'walk', chords: 'pluck', drums: 'tiptoe', rh: 'bouncy', double: 'bell', stacc: 1, gain: 1.1 },
  epic: { lead: 'brass', bass: 'drive', chords: 'pad', drums: 'big', rh: 'bouncy', double: 'bell', stacc: 1, gain: 0.8 },
  icy: { lead: 'bell', bass: 'long', chords: 'pad', drums: 'shimmer', rh: 'smooth', arp: 16, double: null, stacc: 1, gain: 0.5 },
  menu: { lead: 'musicbox', bass: 'bounce', chords: 'stab', drums: 'cozy', rh: 'bouncy', arp: null, double: 'flute', stacc: 1, gain: 0.7 },
};
const BASS_INST = { bounce: 'bassTri', long: 'bassSine', walk: 'bassPizz', drive: 'bassSaw' };
const MENU_MUSIC = { tempo: 104, scale: 'major', root: 60, mood: 'menu', seed: 20240601 };

function normalizeMusic(music) {
  if (music === 'menu') return { ...MENU_MUSIC };
  const m = (music && typeof music === 'object') ? music : {};
  const tempo = clamp(Number(m.tempo) || 110, 60, 180);
  const scale = SCALES[m.scale] ? m.scale : 'major';
  const root = Number.isFinite(m.root) ? Math.round(m.root) : 60;
  const mood = STYLES[m.mood] ? m.mood : 'happy';
  const seed = m.seed != null ? hashStr(String(m.seed)) : hashStr(`${tempo}|${root}|${scale}|${mood}`);
  return { tempo, scale, root, mood, seed };
}

function compose(spec) {
  const st = STYLES[spec.mood] || STYLES.happy;
  const rnd = mulberry32(spec.seed);
  const minorFam = spec.scale === 'minor' || spec.scale === 'dorian' || (spec.scale === 'pentatonic' && (spec.mood === 'spooky' || spec.mood === 'epic'));
  const hName = spec.scale === 'pentatonic' ? (minorFam ? 'minor' : 'major') : spec.scale;
  const H = SCALES[hName];
  const M = spec.scale === 'pentatonic' ? (minorFam ? [0, 3, 5, 7, 10] : [0, 2, 4, 7, 9]) : H;
  const n = M.length;
  const ps = PROGS[hName];
  const prog = pick(rnd, ps[spec.mood] || ps._ || ps.happy);

  let r = spec.root; while (r < 55) r += 12; while (r > 66) r -= 12;
  const leadBase = r + 12;
  const BARS = 8, S = 16, total = BARS * S;
  const events = Array.from({ length: total }, () => []);
  const add = (bar, step, ev) => events[bar * S + step].push(ev);

  const chordOffsets = (c) => [0, 2, 4].map((k) => H[(c + k) % 7] + 12 * Math.floor((c + k) / 7));
  const chordPcs = (c) => chordOffsets(c).map((x) => x % 12);
  const voice = (c, lo, hi) => chordOffsets(c).map((o) => { let x = r + (o % 12); while (x < lo) x += 12; while (x > hi) x -= 12; return x; }).sort((a, b) => a - b);
  const idxMidi = (i) => leadBase + M[mod(i, n)] + 12 * Math.floor(i / n);
  const lo = -2, hi = Math.round(9 * n / 7);
  const snap = (i, pcs) => {
    for (const d of [0, -1, 1, -2, 2, -3, 3]) { const j = i + d; if (j >= lo && j <= hi && pcs.includes(mod(idxMidi(j) - r, 12))) return j; }
    return clamp(i, lo, hi);
  };

  const RH = RHYTHMS[st.rh];
  const makeMotif = (avoid) => {
    let rhythm = pick(rnd, RH);
    for (let k = 0; k < 6 && avoid && avoid.includes(rhythm); k++) rhythm = pick(rnd, RH);
    return { rhythm, steps: rhythm.slice(1).map(() => pickW(rnd, CONTOUR)) };
  };
  const A = makeMotif(), B = makeMotif([A.rhythm]), C = makeMotif([A.rhythm]), D = makeMotif([A.rhythm, B.rhythm]);
  const plan = [A, B, A, C, A, B, D, null];
  const anchors = [4, 3, 4, 2, 4, 3, 5, 2].map((a) => Math.round(a * n / 7));
  let prev = Math.round(3 * n / 7);

  for (let bar = 0; bar < BARS; bar++) {
    const c = prog[bar % 4], pcs = chordPcs(c);
    const motif = plan[bar];
    // --- melody
    if (!motif) {
      const rh = END_RHYTHM[st.rh];
      const tail = rh.length === 3 ? [2, 1, 0] : (n === 5 ? [3, 2, 1, 0] : [4, 2, 1, 0]);
      rh.forEach(([s0, len], k) => {
        let i = tail[k];
        if (k === rh.length - 1) i = snap(0, pcs);
        add(bar, s0, { i: 'lead', m: idxMidi(i), d: len, v: k === rh.length - 1 ? 1 : 0.9 });
      });
      prev = 0;
    } else {
      let i = snap(Math.round((anchors[bar] + prev) / 2), pcs);
      motif.rhythm.forEach(([s0, len], k) => {
        if (k > 0) {
          let step = motif.steps[k - 1];
          if (i + step > hi || i + step < lo) step = -step;
          i = clamp(i + step, lo, hi);
        }
        if (s0 % 8 === 0 || (motif === C && k === motif.rhythm.length - 1)) i = snap(i, pcs);
        add(bar, s0, { i: 'lead', m: idxMidi(i), d: len, v: s0 % 4 === 0 ? 1 : 0.82 });
      });
      prev = i;
    }
    // --- bass
    const off = chordOffsets(c);
    let br = r - 12 + (off[0] % 12); while (br > 54) br -= 12; while (br < 40) br += 12;
    const fifth = br + (off[2] - off[0]), third = br + (off[1] - off[0]);
    const bi = BASS_INST[st.bass];
    if (st.bass === 'bounce') {
      add(bar, 0, { i: bi, m: br, d: 3, v: 1 }); add(bar, 4, { i: bi, m: fifth, d: 2, v: 0.85 });
      add(bar, 8, { i: bi, m: br, d: 3, v: 0.95 }); add(bar, 12, { i: bi, m: bar % 2 ? br + 12 : fifth, d: 2, v: 0.85 });
    } else if (st.bass === 'long') {
      add(bar, 0, { i: bi, m: br, d: 8, v: 1 }); add(bar, 8, { i: bi, m: spec.mood === 'icy' ? fifth : br, d: 8, v: 0.85 });
    } else if (st.bass === 'walk') {
      [br, third, fifth, bar % 2 ? third : br + 12].forEach((m, k) => add(bar, k * 4, { i: bi, m, d: 2, v: k ? 0.85 : 1 }));
    } else { // drive
      for (let s = 0; s < 16; s += 2) add(bar, s, { i: bi, m: (s === 6 || s === 14) ? br + 12 : br, d: 1.5, v: s % 4 ? 0.8 : 1 });
    }
    // --- chords
    if (st.chords === 'pad') add(bar, 0, { i: 'pad', m: voice(c, r - 3, r + 10), d: 16, v: 1 });
    else if (st.chords === 'stab') for (const s of [2, 6, 10, 14]) add(bar, s, { i: 'stab', m: voice(c, r + 2, r + 15), d: 1, v: spec.mood === 'menu' ? 0.75 : 1 });
    else if (st.chords === 'pluck') for (const s of [4, 12]) add(bar, s, { i: 'stab', m: voice(c, r + 2, r + 15), d: 1, v: 1.1 });
    // --- arpeggio
    if (st.arp) {
      const ch = voice(c, r + 12, r + 24);
      const tones = [ch[0], ch[1], ch[2], ch[0] + 12, ch[1] + 12, ch[2] + 12];
      const pat = st.arp === 16 ? [0, 1, 2, 3, 4, 3, 2, 1] : [0, 2, 1, 3, 2, 4, 3, 1];
      const every = st.arp === 16 ? 1 : 2;
      for (let s = 0, k = 0; s < 16; s += every, k++) add(bar, s, { i: 'arp', m: tones[pat[k % pat.length]], d: every, v: st.arp === 16 ? (s % 4 ? 0.45 : 0.7) : (s % 4 ? 0.75 : 1) });
    }
    // --- drums
    const fill = bar === BARS - 1;
    switch (st.drums) {
      case 'pop':
        add(bar, 0, { i: 'kick', v: 1 }); add(bar, 8, { i: 'kick', v: 0.9 });
        add(bar, 4, { i: 'snare', v: 0.9 });
        if (fill) { add(bar, 12, { i: 'snare', v: 0.7 }); add(bar, 14, { i: 'snare', v: 0.8 }); add(bar, 15, { i: 'snare', v: 0.9 }); }
        else add(bar, 12, { i: 'snare', v: 0.9 });
        for (let s = 0; s < 16; s += 2) add(bar, s, { i: 'hat', v: s % 4 ? 0.8 : 0.5 });
        break;
      case 'big':
        if (bar === 0) add(bar, 0, { i: 'crash', v: 1 });
        add(bar, 0, { i: 'kick', v: 1 }); add(bar, 6, { i: 'kick', v: 0.7 }); add(bar, 8, { i: 'kick', v: 0.95 }); add(bar, 10, { i: 'kick', v: 0.6 });
        add(bar, 4, { i: 'snare', v: 0.9 });
        if (fill) [[8, 64], [10, 60], [12, 55], [14, 50]].forEach(([s, m]) => add(bar, s, { i: 'tom', m, v: 0.8 }));
        else add(bar, 12, { i: 'snare', v: 0.9 });
        for (let s = 0; s < 16; s += 2) add(bar, s, { i: 'hat', v: s % 4 ? 0.8 : 0.5 });
        break;
      case 'tiptoe':
        add(bar, 0, { i: 'kick', v: 0.7 }); add(bar, 8, { i: 'kick', v: 0.6 });
        add(bar, 4, { i: 'clap', v: 0.7 }); add(bar, 12, { i: 'clap', v: 0.7 });
        for (const s of [2, 6, 10, 14]) add(bar, s, { i: 'hat', v: 0.6 });
        if (fill) add(bar, 15, { i: 'rim', v: 0.8 });
        break;
      case 'soft':
        add(bar, 0, { i: 'kick', v: 0.45 });
        add(bar, 4, { i: 'shaker', v: 0.6 }); add(bar, 12, { i: 'shaker', v: 0.6 });
        break;
      case 'shimmer':
        for (const s of [2, 6, 10, 14]) add(bar, s, { i: 'shaker', v: 0.45 });
        if (bar % 2 === 0) add(bar, 0, { i: 'kick', v: 0.35 });
        break;
      case 'cozy':
        add(bar, 0, { i: 'kick', v: 0.7 }); add(bar, 8, { i: 'kick', v: 0.55 });
        add(bar, 4, { i: 'rim', v: 0.8 }); add(bar, 12, { i: 'rim', v: 0.8 });
        for (let s = 0; s < 16; s += 2) add(bar, s, { i: 'shaker', v: s % 4 ? 0.65 : 0.4 });
        break;
    }
  }
  return { spec, style: st, events, total, steps: S };
}

// ---------------------------------------------------------------------------------------------
// Music player: lookahead scheduling into a fade gain (crossfades)
// ---------------------------------------------------------------------------------------------
export class MusicPlayer {
  constructor(ctx, graph, music) {
    this.ctx = ctx;
    this.spec = normalizeMusic(music);
    this.key = JSON.stringify(this.spec);
    this.song = compose(this.spec);
    this.fade = gainNode(ctx, 0); this.fade.connect(graph.music);
    this.wetFade = gainNode(ctx, 0); this.wetFade.connect(graph.musicWet);
    this.V = { ctx, out: this.fade, wet: this.wetFade, noise: graph.noise };
    this.rate = 1; this.step = 0; this.loop = 0; this.nextTime = 0; this.stopAt = null;
  }
  stepDur() { return 60 / (this.spec.tempo * this.rate) / 4; }
  start(t, fadeIn = 0.05) {
    const lvl = this.song.style.gain ?? 1;
    for (const g of [this.fade.gain, this.wetFade.gain]) { g.setValueAtTime(0, t); g.linearRampToValueAtTime(lvl, t + Math.max(0.02, fadeIn)); }
    this.nextTime = t + 0.03;
  }
  stop(t, fadeOut = 0.4) {
    if (this.stopAt != null) return;
    for (const g of [this.fade.gain, this.wetFade.gain]) {
      const v = g.value;
      g.cancelScheduledValues(t); g.setValueAtTime(v, t); g.linearRampToValueAtTime(0, t + fadeOut);
    }
    this.stopAt = t + fadeOut;
  }
  scheduleUntil(until) {
    const now = this.ctx.currentTime;
    if (this.nextTime < now - 0.25) this.nextTime = now + 0.03; // fell behind (background tab): skip ahead
    if (this.stopAt != null) until = Math.min(until, this.stopAt);
    let guard = 0;
    while (this.nextTime < until && guard++ < 256) {
      this.playStep(this.step, this.nextTime);
      this.nextTime += this.stepDur();
      this.step++;
      if (this.step >= this.song.total) { this.step = 0; this.loop++; }
    }
  }
  playStep(step, t) {
    const sd = this.stepDur(), st = this.song.style, V = this.V;
    for (const ev of this.song.events[step]) {
      const dur = (ev.d || 1) * sd;
      if (ev.i === 'lead') {
        INST[st.lead](V, t, ev.m, dur * st.stacc, ev.v);
        if (st.double && this.loop % 2 === 1) INST[st.double](V, t, ev.m + 12, dur, ev.v * 0.35);
      } else {
        const fn = INST[ev.i];
        if (fn) fn(V, t, ev.m, dur, ev.v);
      }
    }
  }
  dispose() { try { this.fade.disconnect(); this.wetFade.disconnect(); } catch (e) { /* ignore */ } }
}

// ---------------------------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------------------------
export class Audio {
  constructor() {
    this.ctx = null; this.graph = null;
    this._muted = false;
    this._wanted = null;        // music the game wants (kept even before unlock)
    this._player = null; this._old = [];
    this._timer = null;
    this._voices = [];
    this._last = {};
    this._coinStep = 0; this._lastCoin = -10;
    this._rate = 1;
    this._autoSuspended = false;
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => this._onVisibility());
    }
  }

  get supported() { return !!AC; }
  get muted() { return this._muted; }
  get unlocked() { return !!(this.ctx && this.ctx.state === 'running'); }

  unlock() {
    if (!AC) return false;
    try {
      if (!this.ctx) {
        try { this.ctx = new AC({ latencyHint: 'interactive' }); } catch (e) { this.ctx = new AC(); }
        this.graph = buildGraph(this.ctx, this.ctx.destination);
        this.graph.master.gain.value = this._muted ? 0 : 1;
        if (this.ctx.addEventListener) this.ctx.addEventListener('statechange', () => this._onState());
      }
      const ctx = this.ctx;
      if (ctx.state !== 'running') {
        // iOS: resume + start a buffer synchronously inside the gesture.
        const b = ctx.createBuffer(1, 1, ctx.sampleRate);
        const s = ctx.createBufferSource(); s.buffer = b; s.connect(ctx.destination);
        s.start ? s.start(0) : s.noteOn(0);
        const p = ctx.resume && ctx.resume();
        if (p && p.then) p.then(() => this._onState(), () => {});
      }
      this._onState();
      return true;
    } catch (e) {
      return false;
    }
  }

  play(name, opts) {
    const ctx = this.ctx;
    if (!ctx || !this.graph || this._muted || ctx.state !== 'running' || !SFX[name]) return;
    try {
      const now = ctx.currentTime;
      const gap = SFX_MIN_GAP[name] ?? 0.02;
      if (now - (this._last[name] ?? -10) < gap) return;
      this._last[name] = now;
      let p = opts || {};
      if (name === 'coin') {
        this._coinStep = (now - this._lastCoin < 0.4) ? Math.min(this._coinStep + 1, MAJ.length - 1) : 0;
        this._lastCoin = now;
        p = { semis: MAJ[this._coinStep] };
      }
      this._voices = this._voices.filter((v) => v.end > now);
      while (this._voices.length >= MAX_SFX_VOICES) {
        const v = this._voices.shift();
        for (const g of [v.gain.gain, v.wet.gain]) { g.cancelScheduledValues(now); g.setValueAtTime(g.value, now); g.linearRampToValueAtTime(0, now + 0.03); }
      }
      const t = now + 0.005;
      const v = playSfx(ctx, this.graph, name, t, p);
      if (v) {
        this._voices.push(v);
        if (name === 'win' || name === 'gameover' || name === 'lose') this._duck(t, v.end - t);
      }
    } catch (e) { /* never let audio break the game */ }
  }

  startMusic(music) {
    this._wanted = music == null ? 'menu' : music;
    this._rate = 1;
    const ctx = this.ctx;
    if (!ctx || !this.graph || ctx.state !== 'running') return; // started by unlock()/resume
    try {
      const key = JSON.stringify(normalizeMusic(this._wanted));
      if (this._player && this._player.key === key && this._player.stopAt == null) { this._player.rate = 1; return; }
      const now = ctx.currentTime;
      const hadOld = !!this._player;
      this._retire(now, 0.35);
      const p = new MusicPlayer(ctx, this.graph, this._wanted);
      p.start(now + 0.02, hadOld ? 0.35 : 0.08);
      this._player = p;
      this._tick();
      this._ensureTimer();
    } catch (e) { /* ignore */ }
  }

  stopMusic() {
    this._wanted = null;
    if (!this.ctx) return;
    try { this._retire(this.ctx.currentTime, 0.4); } catch (e) { /* ignore */ }
  }

  setMuted(b) {
    this._muted = !!b;
    if (!this.graph) return;
    try {
      const g = this.graph.master.gain, now = this.ctx.currentTime;
      g.cancelScheduledValues(now); g.setValueAtTime(g.value, now);
      g.linearRampToValueAtTime(this._muted ? 0 : 1, now + 0.15);
    } catch (e) { /* ignore */ }
  }

  setMusicRate(mult) {
    this._rate = clamp(Number(mult) || 1, 0.5, 2);
    if (this._player) this._player.rate = this._rate;
  }

  // --- internals
  _retire(now, fade) {
    if (!this._player) return;
    this._player.stop(now, fade);
    this._old.push(this._player);
    this._player = null;
  }
  _duck(t, dur) {
    const g1 = this.graph.duck.gain, g2 = this.graph.duckWet.gain;
    for (const g of [g1, g2]) {
      g.cancelScheduledValues(t); g.setValueAtTime(g.value, t);
      g.linearRampToValueAtTime(0.3, t + 0.08);
      g.setValueAtTime(0.3, t + Math.max(0.1, dur - 0.2));
      g.linearRampToValueAtTime(1, t + dur + 0.5);
    }
  }
  _ensureTimer() {
    if (this._timer == null) this._timer = setInterval(() => this._tick(), TICK_MS);
  }
  _tick() {
    const ctx = this.ctx;
    if (!ctx) return;
    try {
      const now = ctx.currentTime;
      if (this._player) this._player.scheduleUntil(now + LOOKAHEAD);
      this._old = this._old.filter((p) => {
        p.scheduleUntil(now + LOOKAHEAD);
        if (now > p.stopAt + 0.3) { p.dispose(); return false; }
        return true;
      });
      if (!this._player && !this._old.length && this._timer != null) { clearInterval(this._timer); this._timer = null; }
    } catch (e) { /* ignore */ }
  }
  _onState() {
    if (!this.ctx || this.ctx.state !== 'running') return;
    if (this._wanted != null && !this._player) this.startMusic(this._wanted);
  }
  _onVisibility() {
    const ctx = this.ctx;
    if (!ctx) return;
    try {
      if (document.hidden) {
        if (ctx.state === 'running' && ctx.suspend) { this._autoSuspended = true; ctx.suspend(); }
      } else if (this._autoSuspended) {
        this._autoSuspended = false;
        const p = ctx.resume && ctx.resume();
        if (p && p.then) p.then(() => this._onState(), () => {});
      }
    } catch (e) { /* ignore */ }
  }
}

// Internals for dev/audio.html (offline rendering tests). Not needed by the game.
export const AudioLab = { buildGraph, playSfx, MusicPlayer, SFX_NAMES, MOODS: Object.keys(STYLES), normalizeMusic, compose, COIN_STEPS: MAJ };
