// Asterfox — procedural cute fox model + animations.
// Feet at local y = 0, faces -z. See ARCHITECTURE.md (Fox API).
import * as THREE from 'three';

const STATES = ['idle', 'run', 'jump', 'fall', 'slide', 'hit', 'celebrate', 'sad'];
const S_INDEX = {};
STATES.forEach((s, i) => { S_INDEX[s] = i; });
// blend-in speed (1/s) for each state's weight
const RATES = [7, 11, 18, 10, 24, 26, 9, 5];

// ---- pose channels ---------------------------------------------------------
const BY = 0;      // body centre height
const PITCH = 1;   // body pitch (+ = nose up)
const ROLL = 2;    // body roll
const YAW = 3;     // whole-fox yaw (wobble)
const HP = 4;      // head pitch (+ = up)
const HY = 5;      // head yaw (+ = turn to -x)
const HR = 6;      // head roll (tilt)
const EAR = 7;     // ears back (+ = flattened back)
const EARS = 8;    // ears spread outward (droop)
const TUP = 9;     // tail lift (+ = up)
const TYAW = 10;   // tail sway
const TCURL = 11;  // tail curl (+ = curls up)
const LFL = 12, LFR = 13, LBL = 14, LBR = 15;  // leg swing (+ = forward)
const KFL = 16, KFR = 17, KBL = 18, KBR = 19;  // knee (+ = paw forward)
const SQ = 20;     // extra squash (+ = taller)
const EYE = 21;    // eye openness 0..1
const HOP = 22;    // whole-fox hop offset
const NY = 23;     // neck pivot y offset
const NZ = 24;     // neck pivot z offset
const TFL = 25;    // tail fluff scale (extra)
const N = 26;

const BASE_Y = 0.40;
const TAU = Math.PI * 2;

const DEF = new Float32Array(N);
DEF[BY] = BASE_Y; DEF[TUP] = 0.5; DEF[TCURL] = 0.2; DEF[EYE] = 1;

const smooth01 = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
const damp = (rate, dt) => 1 - Math.exp(-rate * dt);

const COL = {
  fur: 0xff7a1a,
  cream: 0xfff3e2,
  dark: 0x2b1a14,
  inner: 0xffb0a0,
  eye: 0x120a08,
  blush: 0xff8c9e,
  outline: 0x2a1308,
};

function makeHaloTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.35, 'rgba(255,255,255,0.55)');
  grd.addColorStop(0.7, 'rgba(255,255,255,0.15)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export class Fox {
  constructor() {
    this.object = new THREE.Group();
    this.object.name = 'fox';

    this._geos = [];
    this._mats = [];      // { m, color, emissive } — lit materials affected by powers
    this._allMats = [];   // every material (for blinking / dispose)
    this._build();

    // animation state
    this._pose = new Float32Array(N);
    this._tmp = new Float32Array(N);
    this._w = new Float32Array(STATES.length);
    this._w[0] = 1;
    this._pose.set(DEF);
    this._state = 'idle';
    this._stateT = 0;
    this._st = new Float32Array(STATES.length); // per-state local clocks (continuous while blending)
    this._time = 0;
    this._phase = 0;
    this._lean = 0;
    this._spin = 0;
    this._sq = 0; this._sqV = 0;
    this._ghostF = 0; this._boostF = 0;
    this._fxOn = false;
    this._hidden = false;
    this._seed = 1234567;
    this._blinkT = 2.5; this._blinkDur = 0;
    this._twitchT = 1.5; this._twitchSide = 1; this._twitchAge = 9;
    this._c1 = new THREE.Color();
    this._c2 = new THREE.Color();
    this._gold = new THREE.Color(0xffc93c);
    this._cyan = new THREE.Color(0x8ff7ff);
    this._fire = new THREE.Color(0xff3a0a);
    this._apply(this._pose, 0);
  }

  // ---------------------------------------------------------------- build
  _rand() {
    this._seed = (this._seed * 1664525 + 1013904223) >>> 0;
    return this._seed / 4294967296;
  }

  _geo(g) { this._geos.push(g); return g; }

  _mat(color, fade = true, glow = 1) {
    const m = new THREE.MeshToonMaterial({ color, gradientMap: this._grad });
    // fade: becomes see-through in ghost mode (eyes/nose stay solid so the face reads)
    this._mats.push({ m, color: m.color.clone(), emissive: m.emissive.clone(), fade, glow });
    this._allMats.push(m);
    return m;
  }

  _mesh(geo, mat, parent, x, y, z, sx, sy, sz, outline) {
    const me = new THREE.Mesh(geo, mat);
    me.position.set(x, y, z);
    me.scale.set(sx, sy, sz);
    me.castShadow = true;
    parent.add(me);
    if (outline) {
      const o = new THREE.Mesh(geo, this._outlineMat);
      // constant-ish world thickness regardless of the part's size
      const t = outline;
      o.scale.set(1 + t / sx, 1 + t / sy, 1 + t / sz);
      o.castShadow = false;
      me.add(o);
    }
    return me;
  }

  _build() {
    const grad = new THREE.DataTexture(new Uint8Array([150, 255]), 2, 1, THREE.RedFormat);
    grad.minFilter = grad.magFilter = THREE.NearestFilter;
    grad.generateMipmaps = false;
    grad.needsUpdate = true;
    this._grad = grad;

    const sphHead = this._geo(new THREE.SphereGeometry(1, 14, 10));
    const sphHi = this._geo(new THREE.SphereGeometry(1, 12, 9));
    const sph = this._geo(new THREE.SphereGeometry(1, 9, 7));
    const sphLo = this._geo(new THREE.SphereGeometry(1, 6, 4));
    const ear = this._geo(new THREE.ConeGeometry(1, 1, 6, 1).translate(0, 0.5, 0));
    const legU = this._geo(new THREE.CapsuleGeometry(0.058, 0.11, 1, 6));
    const legL = this._geo(new THREE.CapsuleGeometry(0.045, 0.09, 1, 5));

    const fur = this._mat(COL.fur);
    const cream = this._mat(COL.cream);
    const dark = this._mat(COL.dark);
    const inner = this._mat(COL.inner);
    const eyeM = this._mat(COL.eye, false, 0.12);
    const blush = this._mat(COL.blush);
    this._outlineMat = new THREE.MeshBasicMaterial({ color: COL.outline, side: THREE.BackSide });
    this._outlineBase = this._outlineMat.color.clone();
    this._hlMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    this._allMats.push(this._outlineMat, this._hlMat);

    const OL = 0.018; // outline thickness

    const root = this.root = new THREE.Group();
    this.object.add(root);
    const body = this.body = new THREE.Group();
    root.add(body);

    // torso + chest
    this._mesh(sphHi, fur, body, 0, 0, 0.01, 0.2, 0.185, 0.3, OL);
    this._mesh(sph, cream, body, 0, -0.04, -0.19, 0.135, 0.14, 0.12);

    // ---- head
    const neck = this.neck = new THREE.Group();
    body.add(neck);
    const head = new THREE.Group();
    head.position.set(0, 0.15, -0.05);
    neck.add(head);
    this._mesh(sphHead, fur, head, 0, 0, 0, 0.29, 0.255, 0.265, OL);
    // fluffy cheeks (cream) + muzzle
    for (const sd of [-1, 1]) {
      this._mesh(sph, cream, head, sd * 0.135, -0.105, -0.12, 0.125, 0.1, 0.12);
    }
    this._mesh(sph, cream, head, 0, -0.085, -0.2, 0.125, 0.1, 0.14);
    this._mesh(sphLo, eyeM, head, 0, -0.055, -0.335, 0.045, 0.034, 0.032); // nose
    // eyes
    this.eyes = [];
    for (const sd of [-1, 1]) {
      const e = this._mesh(sphLo, eyeM, head, sd * 0.115, 0.03, -0.225, 0.062, 0.082, 0.04);
      e.rotation.y = -sd * 0.42;
      const h1 = new THREE.Mesh(sphLo, this._hlMat);
      h1.position.set(0.3, 0.38, -0.8); h1.scale.set(0.36, 0.3, 0.3);
      e.add(h1);
      const h2 = new THREE.Mesh(sphLo, this._hlMat);
      h2.position.set(-0.3, -0.35, -0.85); h2.scale.set(0.17, 0.15, 0.15);
      e.add(h2);
      this.eyes.push(e);
      const b = this._mesh(sphLo, blush, head, sd * 0.19, -0.05, -0.18, 0.05, 0.03, 0.02);
      b.rotation.y = -sd * 0.8;
      b.castShadow = false;
    }
    // ears
    this.ears = [];
    for (const sd of [-1, 1]) {
      const g = new THREE.Group();
      g.position.set(sd * 0.13, 0.16, 0.0);
      head.add(g);
      this._mesh(ear, fur, g, 0, 0, 0, 0.13, 0.4, 0.065, OL * 0.8);
      const inn = this._mesh(ear, inner, g, 0, 0.02, -0.033, 0.083, 0.3, 0.035);
      inn.castShadow = false;
      this._mesh(ear, dark, g, 0, 0.25, 0, 0.054, 0.16, 0.03);
      this.ears.push(g);
    }

    // ---- tail (big & bushy, white tip)
    const tb = this.tailBase = new THREE.Group();
    tb.position.set(0, 0.07, 0.25);
    body.add(tb);
    this._mesh(sph, fur, tb, 0, 0, 0.1, 0.085, 0.085, 0.14);
    const tm = this.tailMid = new THREE.Group();
    tm.position.set(0, 0, 0.2);
    tb.add(tm);
    this._mesh(sph, fur, tm, 0, 0, 0.17, 0.16, 0.165, 0.23, OL);
    const tt = this.tailTip = new THREE.Group();
    tt.position.set(0, 0, 0.33);
    tm.add(tt);
    this._mesh(sph, cream, tt, 0, 0, 0.07, 0.125, 0.125, 0.15, OL);

    // ---- legs: hip group -> upper (fur) -> knee group -> lower + paw (dark)
    this.hips = []; this.knees = [];
    const hipPos = [[-0.1, -0.07, -0.15], [0.1, -0.07, -0.15], [-0.11, -0.05, 0.17], [0.11, -0.05, 0.17]];
    for (let i = 0; i < 4; i++) {
      const back = i >= 2;
      const hp = new THREE.Group();
      hp.position.set(hipPos[i][0], hipPos[i][1], hipPos[i][2]);
      body.add(hp);
      if (back) this._mesh(sph, fur, hp, 0, -0.03, 0.0, 0.095, 0.12, 0.12);
      this._mesh(legU, fur, hp, 0, -0.08, 0, 1, 1, 1);
      const kn = new THREE.Group();
      kn.position.set(0, -0.16, 0);
      hp.add(kn);
      this._mesh(legL, dark, kn, 0, -0.06, 0, 1, 1, 1);
      this._mesh(sphLo, dark, kn, 0, -0.13, -0.02, 0.06, 0.042, 0.08);
      this.hips.push(hp); this.knees.push(kn);
    }

    // Draw order for ghost mode (transparent): big "shell" parts first so they
    // write depth, then face/chest details — so the face never shows through
    // the back of the head when seen from the game camera.
    const detail = new Set([cream, eyeM, blush, inner, this._hlMat]);
    this.object.traverse((o) => {
      if (o.isMesh && detail.has(o.material) && o.parent !== tt) o.renderOrder = 1;
    });

    // ---- power halo (additive, no shadow)
    this._haloTex = makeHaloTexture();
    this._haloMat = new THREE.SpriteMaterial({
      map: this._haloTex, color: 0xffd24a, transparent: true, opacity: 0,
      blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false,
    });
    this.halo = new THREE.Sprite(this._haloMat);
    this.halo.position.set(0, 0.62, 0);
    this.halo.scale.set(2.3, 2.3, 1);
    this.halo.visible = false;
    this.halo.renderOrder = 2;
    this.object.add(this.halo);
  }

  // ---------------------------------------------------------------- poses
  _poseIdle(o, t) {
    o.set(DEF);
    o[BY] = 0.3; o[PITCH] = 0.55;
    o[HP] = -0.42 + 0.03 * Math.sin(t * 1.1);
    o[HR] = 0.13 * Math.sin(t * 0.55) * smooth01(Math.sin(t * 0.21) * 2);
    o[LFL] = o[LFR] = -0.55; o[KFL] = o[KFR] = 0;
    o[LBL] = o[LBR] = 1.0; o[KBL] = o[KBR] = -2.1;
    o[TUP] = 0.05; o[TCURL] = 0.4;
    o[TYAW] = 0.75 + 0.3 * Math.sin(t * 1.4);
    o[SQ] = 0.018 * Math.sin(t * 2.3);
    o[EAR] = -0.05;
  }

  _poseSad(o, t) {
    this._poseIdle(o, t);
    o[PITCH] = 0.5; o[BY] = 0.29;
    o[HP] = -1.0 + 0.04 * Math.sin(t * 0.8);
    o[HR] = 0.1;
    o[EAR] = 0.55; o[EARS] = 0.85;
    o[TUP] = -0.05; o[TYAW] = 0.55 + 0.05 * Math.sin(t * 0.6); o[TCURL] = 0.1;
    o[EYE] = 0.45;
    o[SQ] = -0.03 + 0.025 * Math.sin(t * 1.3);
  }

  _poseRun(o, t, b) {
    o.set(DEF);
    const p = this._phase;
    const amp = 0.72 + 0.15 * b;
    o[BY] = BASE_Y - 0.05 + 0.045 * (0.5 + 0.5 * Math.cos(p));
    o[PITCH] = 0.1 * Math.sin(p) - 0.16 * b;
    o[HP] = -0.7 * 0.1 * Math.sin(p) + 0.04 * Math.sin(p + 0.6) + 0.1 * b;
    const off = 0.4;
    o[LFL] = amp * Math.cos(p); o[LFR] = amp * Math.cos(p - off);
    o[LBL] = -amp * Math.cos(p - 0.15); o[LBR] = -amp * Math.cos(p - 0.15 - off);
    o[KFL] = -1.3 * Math.max(0, -Math.sin(p));
    o[KFR] = -1.3 * Math.max(0, -Math.sin(p - off));
    o[KBL] = -1.1 * Math.max(0, Math.sin(p - 0.15));
    o[KBR] = -1.1 * Math.max(0, Math.sin(p - 0.15 - off));
    o[EAR] = 0.12 + 0.1 * Math.sin(p - 0.9) + 0.45 * b;
    o[TUP] = 0.22 + 0.12 * Math.sin(p + 1.4) - 0.25 * b;
    o[TCURL] = 0.15 + 0.1 * Math.sin(p + 2.2) - 0.15 * b;
    o[TYAW] = 0.32 * Math.sin(p * 0.5);
    o[SQ] = 0.025 * Math.sin(p + 0.5);
  }

  _poseJump(o, t) {
    o.set(DEF);
    const k = Math.exp(-4 * t);
    o[BY] = BASE_Y + 0.05;
    o[PITCH] = 0.12 + 0.12 * k;
    o[HP] = 0.02;
    o[LFL] = o[LFR] = 0.95; o[KFL] = o[KFR] = -1.9;
    o[LBL] = o[LBR] = 0.55; o[KBL] = o[KBR] = -1.7;
    o[EAR] = 0.55; o[TUP] = 0.05; o[TCURL] = -0.1;
    o[TYAW] = 0.08 * Math.sin(t * 7);
  }

  _poseFall(o, t) {
    o.set(DEF);
    o[BY] = BASE_Y + 0.02;
    o[PITCH] = -0.12;
    o[HP] = 0.1;
    o[LFL] = 0.55; o[LFR] = 0.45; o[KFL] = o[KFR] = -0.25;
    o[LBL] = -0.35; o[LBR] = -0.25; o[KBL] = o[KBR] = 0.35;
    o[EAR] = -0.15; o[TUP] = 0.85; o[TCURL] = 0.35;
    o[TYAW] = 0.12 * Math.sin(t * 6);
    o[EYE] = 1.15;
  }

  _poseSlide(o, t) {
    o.set(DEF);
    o[BY] = 0.17; o[PITCH] = 0.02;
    o[NY] = -0.15; o[NZ] = -0.08;
    o[HP] = -0.12;
    o[LFL] = o[LFR] = 1.45; o[KFL] = o[KFR] = 0.1;
    o[LBL] = o[LBR] = -1.45; o[KBL] = o[KBR] = -0.1;
    o[EAR] = 1.45; o[EARS] = 0.15;
    o[TUP] = 0.12; o[TCURL] = 0; o[TYAW] = 0.18 * Math.sin(t * 14);
    o[SQ] = -0.06;
    o[EYE] = 0.75;
  }

  _poseHit(o, t) {
    o.set(DEF);
    const k = Math.exp(-3.2 * t);
    o[BY] = BASE_Y + 0.03;
    o[PITCH] = 0.3 * k;
    o[ROLL] = 0.28 * Math.sin(t * 17 + 1) * k;
    o[YAW] = 0.65 * Math.sin(t * 21) * k;
    o[HP] = 0.3 * k;
    o[EAR] = 0.95; o[EARS] = 0.2;
    o[LFL] = o[LFR] = 0.5; o[KFL] = o[KFR] = -0.4;
    o[LBL] = o[LBR] = -0.5; o[KBL] = o[KBR] = 0.3;
    o[TUP] = 0.95; o[TCURL] = 0.4; o[TFL] = 0.25 * k;
    o[EYE] = t < 0.45 ? 0.12 : 1;
  }

  _poseCelebrate(o, t) {
    o.set(DEF);
    const period = 0.56;
    const hp = (t % period) / period;
    const h = Math.sin(Math.PI * hp);
    o[HOP] = 0.36 * h;
    o[BY] = BASE_Y;
    o[PITCH] = 0.15 * h;
    o[HP] = 0.22 + 0.06 * h;
    o[HR] = 0.15 * Math.sin(t * 3.1);
    o[EAR] = -0.12 - 0.12 * h;
    o[LFL] = o[LFR] = 0.8 * h; o[KFL] = o[KFR] = -1.5 * h;
    o[LBL] = o[LBR] = 0.45 * h; o[KBL] = o[KBR] = -1.2 * h;
    o[TUP] = 0.95; o[TCURL] = 0.35;
    o[TYAW] = 0.75 * Math.sin(t * 17);
    o[SQ] = 0.07 * h - 0.09 * Math.max(0, 1 - h * 5);
  }

  _poseFor(i, o, t, b) {
    switch (i) {
      case 0: this._poseIdle(o, t); break;
      case 1: this._poseRun(o, t, b); break;
      case 2: this._poseJump(o, t); break;
      case 3: this._poseFall(o, t); break;
      case 4: this._poseSlide(o, t); break;
      case 5: this._poseHit(o, t); break;
      case 6: this._poseCelebrate(o, t); break;
      default: this._poseSad(o, t); break;
    }
  }

  // ---------------------------------------------------------------- update
  update(dt, s) {
    dt = Math.min(Math.max(dt || 0, 0), 0.1);
    this._time += dt;
    const state = S_INDEX[s.state] !== undefined ? s.state : 'run';
    const si = S_INDEX[state];

    // ---- state change bookkeeping (squash & stretch)
    if (state !== this._state) {
      const prevAir = this._state === 'jump' || this._state === 'fall';
      const air = state === 'jump' || state === 'fall';
      if (state === 'jump' && !prevAir) this._sqV += 3.2;           // takeoff stretch
      else if (prevAir && !air) this._sqV -= 3.6;                    // landing squash
      if (state === 'celebrate' || this._state === 'celebrate') this._spin %= TAU;
      this._state = state;
      this._stateT = 0;
      if (this._w[si] < 0.05 || state === 'hit' || state === 'jump') this._st[si] = 0;
    } else {
      this._stateT += dt;
    }

    // ---- timers
    const speed = s.speed || 0;
    const boostOn = !!s.boost;
    const freq = Math.min(5.2, (1.2 + 0.13 * speed) * (boostOn ? 1.25 : 1));
    this._phase = (this._phase + dt * freq * TAU) % (TAU * 2);

    this._ghostF += ((s.ghost ? 1 : 0) - this._ghostF) * damp(6, dt);
    this._boostF += ((boostOn ? 1 : 0) - this._boostF) * damp(6, dt);
    if (this._ghostF < 0.002 && !s.ghost) this._ghostF = 0;
    if (this._boostF < 0.002 && !boostOn) this._boostF = 0;

    // ---- blend weights
    const w = this._w;
    const k = damp(RATES[si], dt);
    let sum = 0;
    for (let i = 0; i < w.length; i++) {
      w[i] += ((i === si ? 1 : 0) - w[i]) * k;
      if (w[i] < 0.002) w[i] = 0;
      sum += w[i];
    }
    const pose = this._pose;
    pose.fill(0);
    for (let i = 0; i < w.length; i++) {
      if (w[i] === 0) continue;
      this._st[i] += dt;
      this._poseFor(i, this._tmp, this._st[i], this._boostF);
      const f = w[i] / sum;
      for (let j = 0; j < N; j++) pose[j] += this._tmp[j] * f;
    }

    // ---- lean into lane change
    const ld = s.laneDir || 0;
    this._lean += (ld - this._lean) * damp(9, dt);

    // ---- squash spring (sub-stepped for stability)
    const steps = Math.ceil(dt / 0.008);
    const h = dt / Math.max(1, steps);
    for (let i = 0; i < steps; i++) {
      this._sqV += (-260 * this._sq - 15 * this._sqV) * h;
      this._sq += this._sqV * h;
    }

    // ---- spin (celebrate)
    if (state === 'celebrate') {
      const period = 0.56;
      const cst = this._st[si];
      const idx = Math.floor(cst / period);
      const hp = (cst % period) / period;
      this._spin = idx % 3 === 2 ? TAU * smooth01(hp) : 0;
    } else {
      const target = Math.round(this._spin / TAU) * TAU;
      this._spin += (target - this._spin) * damp(8, dt);
    }

    // ---- eye blink
    this._blinkT -= dt;
    if (this._blinkT <= 0) { this._blinkDur = 0.16; this._blinkT = 1.8 + this._rand() * 3.5; }
    let blink = 1;
    if (this._blinkDur > 0) {
      this._blinkDur -= dt;
      blink = Math.abs(this._blinkDur / 0.08 - 1); // 1 -> 0 -> 1
      blink = Math.min(1, Math.max(0.05, blink));
    }
    // ---- ear twitch (mostly while idle)
    this._twitchT -= dt * (w[0] + w[7] * 0.5 + 0.15);
    if (this._twitchT <= 0) {
      this._twitchT = 1.2 + this._rand() * 2.8;
      this._twitchSide = this._rand() < 0.5 ? 0 : 1;
      this._twitchAge = 0;
    }
    this._twitchAge += dt;

    this._apply(pose, blink);

    this.object.position.x = s.x || 0;
    this.object.position.y = s.y || 0;
    this.object.position.z = 0;

    this._updateMaterials(dt, !!s.hurt);
  }

  _apply(o, blink) {
    const lean = this._lean || 0;
    const root = this.root;
    root.position.y = o[HOP];
    root.rotation.set(0, o[YAW] + (this._spin || 0) - 0.1 * lean, -0.2 * lean);
    const sq = (this._sq || 0) + o[SQ];
    root.scale.set(1 - 0.5 * sq, 1 + sq, 1 - 0.5 * sq);

    this.body.position.y = o[BY];
    this.body.rotation.set(o[PITCH], 0, o[ROLL]);
    this.neck.position.set(0, 0.15 + o[NY], -0.2 + o[NZ]);
    this.neck.rotation.set(o[HP], o[HY] - 0.38 * lean, o[HR] - 0.1 * lean);

    const ta = this._twitchAge === undefined ? 9 : this._twitchAge;
    const tw = ta < 0.35 ? Math.sin(ta / 0.35 * Math.PI) * 0.55 : 0;
    for (let i = 0; i < 2; i++) {
      const e = this.ears[i];
      const sd = i === 0 ? 1 : -1; // left ear rolls +z (outward)
      e.rotation.x = o[EAR] + (this._twitchSide === i ? tw : 0);
      e.rotation.z = sd * (0.2 + o[EARS]);
    }
    const eo = Math.max(0.06, o[EYE] * blink);
    for (let i = 0; i < 2; i++) this.eyes[i].scale.y = 0.082 * eo;

    this.tailBase.rotation.set(-o[TUP], o[TYAW], 0);
    const tf = 1 + o[TFL];
    this.tailBase.scale.set(tf, tf, 1);
    this.tailMid.rotation.set(-o[TCURL], o[TYAW] * 0.7, 0);
    this.tailTip.rotation.set(-o[TCURL] * 0.5, o[TYAW] * 0.5, 0);

    for (let i = 0; i < 4; i++) {
      this.hips[i].rotation.x = o[LFL + i];
      this.knees[i].rotation.x = o[KFL + i];
    }
  }

  _updateMaterials(dt, hurt) {
    const g = this._ghostF, b = this._boostF;
    const t = this._time;

    // hurt blink: hide colour but keep the shadow (shadow pass ignores colorWrite)
    const hide = hurt && (Math.floor(t * 16) % 2 === 1);
    if (hide !== this._hidden) {
      this._hidden = hide;
      for (let i = 0; i < this._allMats.length; i++) { const m = this._allMats[i]; m.colorWrite = !hide; m.depthWrite = !hide; }
      this._haloMat.colorWrite = !hide;
    }

    const on = g > 0 || b > 0;
    if (on) {
      const pg = 0.75 + 0.25 * Math.sin(t * 7);
      const pb = 0.7 + 0.3 * Math.sin(t * 13);
      const transparent = g > 0.01;
      for (let i = 0; i < this._mats.length; i++) {
        const e = this._mats[i];
        const m = e.m;
        const kg = 0.55 * g * pg * e.glow, kb = 0.6 * b * pb * e.glow;
        m.emissive.setRGB(
          e.emissive.r + this._gold.r * kg + this._fire.r * kb,
          e.emissive.g + this._gold.g * kg + this._fire.g * kb,
          e.emissive.b + this._gold.b * kg + this._fire.b * kb);
        // everything joins the transparent pass in ghost mode so renderOrder
        // (shells before face details) decides what shows through
        m.transparent = transparent;
        m.opacity = e.fade ? 1 - 0.5 * g : 1;
      }
      this._hlMat.transparent = transparent;
      const om = this._outlineMat;
      this._c1.copy(this._outlineBase).lerp(this._cyan, g).lerp(this._fire, b * (1 - 0.5 * g));
      om.color.copy(this._c1);
      om.transparent = transparent;
      om.opacity = 1 - 0.25 * g;
      // halo
      this._c2.copy(this._gold).lerp(this._fire, b / Math.max(0.0001, g + b));
      this._haloMat.color.copy(this._c2);
      this._haloMat.opacity = Math.max(g * 0.6 * pg, b * 0.75 * pb);
      const hs = 2.2 + 0.15 * Math.sin(t * 5);
      this.halo.scale.set(hs, hs, 1);
      this.halo.visible = true;
      this._fxOn = true;
    } else if (this._fxOn) {
      for (let i = 0; i < this._mats.length; i++) {
        const e = this._mats[i];
        e.m.emissive.copy(e.emissive);
        e.m.transparent = false;
        e.m.opacity = 1;
      }
      this._outlineMat.color.copy(this._outlineBase);
      this._outlineMat.transparent = false;
      this._outlineMat.opacity = 1;
      this._hlMat.transparent = false;
      this._haloMat.opacity = 0;
      this.halo.visible = false;
      this._fxOn = false;
    }
  }

  dispose() {
    if (this.object.parent) this.object.parent.remove(this.object);
    for (const g of this._geos) g.dispose();
    for (const m of this._allMats) m.dispose();
    this._haloMat.dispose();
    this._haloTex.dispose();
    this._grad.dispose();
  }
}
