// Asterfox — entities: obstacles, coins, fruits, power stars, finish arch, layout generation, collisions.
//
//   const ents = new Entities(scene);
//   ents.build(level, levelIndex);   // deterministic layout seeded from level.id
//   ents.update(dt, distance);       // spawn/despawn by distance, animate
//   const events = ents.collide({ x, y, sliding, distance });
//   ents.smash(id); ents.finishDistance; ents.totals; ents.clear();
//
// collide() returns a REUSED array of REUSED event objects — valid until the next collide() call
// (copy what you need to keep). Event shapes:
//   { type: 'hit',   id, kind }                                 kind: low|high|wall|gate|mover|spinner
//   { type: 'coin',  position: Vector3, color }
//   { type: 'fruit', fruit: 'apple', position: Vector3, color }
//   { type: 'star',  color: 'yellow'|'red', position: Vector3 }
// `position` is a world-space Vector3 from a small ring pool (also reused).
//
// Moving obstacles (gates, movers, spinners) run on a "track clock" derived from distance
// (nominal time to reach that distance), so every gate is in its planned state when the fox
// arrives no matter how many stumbles/boosts happened — fair and deterministic.

import * as THREE from 'three';
import { LANES, LANE_WIDTH, TRACK_WIDTH, VIEW_AHEAD, VIEW_BEHIND, FOX, bendY, bendAngle } from './config.js';

// ------------------------------------------------------------------ dimensions (track space)
const LOW_H = 0.85, LOW_HW = 0.74, LOW_HD = 0.45;          // jump over
const LOG_H = 0.8, LOG_HD = 0.42;
const HIGH_Y0 = 0.98, HIGH_Y1 = 4.6, HIGH_HD = 0.3;        // slide under (bottom of the beam)
const BEAM_TOP = 1.48, FRAME_TOP = 3.15;
const WALL_HW = 0.86, WALL_HD = 0.55, WALL_H = 3.0;        // change lane
const GATE_HW = 0.92, GATE_HD = 0.32, GATE_H = 2.75, GATE_P = 3.0;
const MOVER_HW = 0.66, MOVER_HD = 0.48, MOVER_LOW_H = 0.8, MOVER_TALL_H = 2.3;
const SPIN_R = 1.12, SPIN_T = 0.12, SPIN_Y0 = 0.36, SPIN_Y1 = 0.62, POST_HW = 0.16, POST_H = 0.8;
const PICK_DX = 0.95, PICK_DD = 1.0, PICK_DY = 0.4;
const WARMUP = 45, FINISH_CLEAR = 32;
const COIN_Y = 0.62, FRUIT_Y = 0.75, STAR_Y = 0.88;

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const smooth = (t) => t * t * (3 - 2 * t);

// ------------------------------------------------------------------ seeded rng
function hashStr(s) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ------------------------------------------------------------------ obstacle pattern library
// cells per lane: '.' free | L low | l log (span) | W wall | H high (1 lane) | h high (span)
// G gate (open on arrival) | g gate (closed on arrival) | M low mover (2-lane run) | m low mover (3 lanes)
// T tall mover (2-lane run) | S spinner
const PATTERNS = [
  { c: 'L..', perm: 1, min: 0, w: (d) => Math.max(0.5, 3.2 - 2.4 * d) },
  { c: 'W..', perm: 1, min: 0, w: (d) => Math.max(0.4, 2.6 - 1.8 * d) },
  { c: 'H..', perm: 1, min: 0, w: (d) => Math.max(0.4, 2.2 - 1.4 * d) },
  { c: 'hh.', mir: 1, min: 0.05, w: (d) => 0.5 + 0.9 * d },
  { c: 'LL.', perm: 1, min: 0.08, w: (d) => 0.4 + 1.4 * d },
  { c: 'LW.', perm: 1, min: 0.12, w: (d) => 0.4 + 1.6 * d },
  { c: 'WW.', perm: 1, min: 0.18, w: (d) => 0.3 + 1.4 * d },
  { c: 'lll', min: 0.15, w: (d) => 0.2 + 0.9 * d },
  { c: 'hhh', min: 0.1, w: (d) => 0.3 + 0.9 * d },
  { c: 'HW.', perm: 1, min: 0.25, w: (d) => 1.2 * d },
  { c: 'HL.', perm: 1, min: 0.25, w: (d) => 1.1 * d },
  { c: 'WLW', perm: 1, min: 0.4, w: (d) => 1.1 * d },
  { c: 'WHW', perm: 1, min: 0.4, w: (d) => 1.0 * d },
  { c: 'LHW', perm: 1, min: 0.55, w: (d) => 1.2 * d },
  { c: 'LLL', min: 0.35, w: (d) => 0.6 * d },
  { c: 'hhL', mir: 1, min: 0.5, w: (d) => 0.9 * d },
  { c: 'hhW', mir: 1, min: 0.45, w: (d) => 0.9 * d },
  { c: 'G..', perm: 1, min: 0, w: () => 1.6 },
  { c: 'GW.', perm: 1, min: 0.15, w: (d) => 0.5 + 1.0 * d },
  { c: 'gL.', perm: 1, min: 0.3, w: (d) => 0.9 * d },
  { c: 'GgW', perm: 1, min: 0.5, w: (d) => 1.0 * d },
  { c: 'GLG', min: 0.4, w: (d) => 0.8 * d },
  { c: 'MM.', mir: 1, min: 0, w: () => 1.6 },
  { c: 'TT.', mir: 1, min: 0.25, w: (d) => 0.6 + 1.0 * d },
  { c: 'mmm', min: 0.35, w: (d) => 0.8 * d },
  { c: 'TTL', mir: 1, min: 0.55, w: (d) => 1.0 * d },
  { c: 'MMW', mir: 1, min: 0.45, w: (d) => 0.9 * d },
  { c: 'TTH', mir: 1, min: 0.5, w: (d) => 0.8 * d },
  { c: 'S..', perm: 1, min: 0, w: () => 1.4 },
  { c: 'SW.', perm: 1, min: 0.25, w: (d) => 0.8 * d },
  { c: 'S.S', min: 0.35, w: (d) => 0.9 * d },
  { c: 'SLW', perm: 1, min: 0.6, w: (d) => 0.8 * d },
];
const CELL_KIND = { L: 'low', l: 'low', W: 'wall', H: 'high', h: 'high', G: 'gate', g: 'gate', M: 'mover', m: 'mover', T: 'mover', S: 'spinner' };
const CELL_ACT = { '.': 'free', L: 'jump', l: 'jump', M: 'jump', m: 'jump', S: 'jump', H: 'slide', h: 'slide', W: 'block', T: 'block', g: 'block', G: 'gate' };
for (const p of PATTERNS) p.k = [...new Set(p.c.split('').filter((ch) => ch !== '.').map((ch) => CELL_KIND[ch]))];

// ------------------------------------------------------------------ themes
const FAMILY = {
  earth: 'earth', sky: 'sky', moon: 'moon', deimos: 'moon', callisto: 'moon', titania: 'moon',
  mercury: 'hot', venus: 'hot', io: 'hot', mars: 'mars', phobos: 'mars',
  jupiter: 'space', titan: 'space', uranus: 'space',
  europa: 'ice', ganymede: 'ice', enceladus: 'ice', saturn: 'saturn', neptune: 'neptune', triton: 'neptune',
};
// main, dark, accent, light, glow, metal
const PALETTE = {
  earth: ['#c8843a', '#8a5524', '#e8453c', '#f7d774', '#ffe066', '#9a6b3f'],
  sky: ['#ffffff', '#c9d6ff', '#ff7eb6', '#fff3a8', '#ffe27a', '#f2f4ff'],
  moon: ['#b8b8c4', '#7c7c8c', '#ffb43a', '#e8e8f0', '#7fe3ff', '#9aa0b4'],
  deimos: ['#b49e8a', '#7d6a5a', '#ffb43a', '#e8ddd0', '#7fe3ff', '#a09080'],
  callisto: ['#8f8577', '#5a5248', '#ff9e3a', '#d8d0c0', '#8fe8ff', '#8a8a96'],
  titania: ['#a8b4c8', '#6a7690', '#ff8ad0', '#e4ecf8', '#9ff0ff', '#9aa6c0'],
  mercury: ['#8a8078', '#3e3532', '#ff7a2a', '#cfc6bc', '#ffb030', '#8c8c96'],
  venus: ['#d4a24a', '#5a3a22', '#ff6a2a', '#ffe0a0', '#ffc840', '#b08a5a'],
  io: ['#e8d84a', '#4a3a1e', '#ff5a1e', '#fff4a0', '#ff9a2a', '#c0a860'],
  mars: ['#c8502a', '#7a2e18', '#ffd24a', '#f4a878', '#ffd060', '#e8e4dc'],
  phobos: ['#9a7a64', '#5e4636', '#ffd24a', '#d8b8a0', '#ffd060', '#c8c0b8'],
  jupiter: ['#b07ae8', '#4a2a78', '#ff9a3a', '#f0d8ff', '#ff6af0', '#7a7aa0'],
  titan: ['#e8a040', '#6a3a18', '#5ad0ff', '#ffe0a0', '#ffb84a', '#8a7a6a'],
  uranus: ['#5ae0e0', '#1e5a78', '#ff7ad8', '#d0ffff', '#7affea', '#7aa0b4'],
  europa: ['#cfe8ff', '#7aa8d8', '#ff8a5a', '#ffffff', '#9ff4ff', '#9ab4d0'],
  ganymede: ['#c4d4e4', '#8a7a6a', '#ffa04a', '#f4f8ff', '#a0f0ff', '#a0a8b8'],
  enceladus: ['#e8f6ff', '#9ac8f0', '#ff8ad8', '#ffffff', '#b0faff', '#b8c8e0'],
  saturn: ['#e8cf8a', '#a8844a', '#ff8a5a', '#fff4d0', '#ffe08a', '#b8a890'],
  neptune: ['#6aa8ff', '#2a4ab0', '#7affd8', '#d8ecff', '#6af0ff', '#8aa0d0'],
  triton: ['#f0c8d8', '#7a90c8', '#7affd8', '#fff0f6', '#8af4ff', '#b0a8c8'],
  default: ['#9a8ae8', '#4a3a8a', '#ff9a3a', '#e8e0ff', '#7affea', '#8a8aa8'],
};

// ------------------------------------------------------------------ shared primitives & materials
let SH = null;           // created lazily (needs no renderer)
function shared() {
  if (SH) return SH;
  const tex = (w, h, draw) => {
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    draw(c.getContext('2d'), w, h);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
  };
  const stripeTex = tex(64, 64, (g, w, h) => {
    g.fillStyle = '#ffcf1f'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#2a2050';
    for (let i = -2; i < 3; i++) {
      g.beginPath(); g.moveTo(i * 32, 0); g.lineTo(i * 32 + 16, 0); g.lineTo(i * 32 + 16 + 64, h); g.lineTo(i * 32 + 64, h); g.closePath(); g.fill();
    }
  });
  stripeTex.wrapS = stripeTex.wrapT = THREE.RepeatWrapping;
  stripeTex.repeat.set(1.6, 1.6);
  const halo = tex(128, 128, (g, w) => {
    const gr = g.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2);
    gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.25, 'rgba(255,255,255,0.55)');
    gr.addColorStop(0.6, 'rgba(255,255,255,0.12)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, w, w);
  });
  const rays = tex(128, 128, (g, w) => {
    g.translate(w / 2, w / 2);
    for (let i = 0; i < 10; i++) {
      g.rotate(Math.PI / 5);
      const gr = g.createLinearGradient(0, 0, 0, -w / 2);
      gr.addColorStop(0, 'rgba(255,255,255,0.9)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = gr; g.beginPath(); g.moveTo(-5, 0); g.lineTo(0, -w / 2); g.lineTo(5, 0); g.closePath(); g.fill();
    }
  });
  const checker = tex(128, 32, (g, w, h) => {
    const s = 16;
    for (let y = 0; y < h / s; y++) for (let x = 0; x < w / s; x++) { g.fillStyle = (x + y) % 2 ? '#1c1c2a' : '#ffffff'; g.fillRect(x * s, y * s, s, s); }
  });
  checker.wrapS = checker.wrapT = THREE.RepeatWrapping;
  checker.magFilter = THREE.NearestFilter;
  SH = {
    box: new THREE.BoxGeometry(1, 1, 1),
    sph: new THREE.SphereGeometry(1, 16, 12),
    sphLo: new THREE.SphereGeometry(1, 10, 7),
    cyl: new THREE.CylinderGeometry(1, 1, 1, 18),
    cyl6: new THREE.CylinderGeometry(1, 1, 1, 6),
    cone: new THREE.ConeGeometry(1, 1, 14),
    cone4: new THREE.ConeGeometry(1, 1, 4),
    dode: new THREE.DodecahedronGeometry(1, 0),
    ico: new THREE.IcosahedronGeometry(1, 0),
    oct: new THREE.OctahedronGeometry(1, 0),
    rbox: new Map(),
    mats: {
      solid: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.05 }),
      glow: new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false }),
      stripe: new THREE.MeshStandardMaterial({ map: stripeTex, emissiveMap: stripeTex, emissive: 0xffffff, emissiveIntensity: 0.22, roughness: 0.45 }),
      ice: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.12, metalness: 0.0, transparent: true, opacity: 0.8, emissive: 0x16304a }),
      fruit: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.38, metalness: 0.0, emissive: 0x1a1410 }),
      coin: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.28, metalness: 0.45, emissive: 0x5a3800 }),
      starY: new THREE.MeshStandardMaterial({ vertexColors: true, color: 0xffd000, roughness: 0.35, emissive: 0xff9a00, emissiveIntensity: 0.38 }),
      starR: new THREE.MeshStandardMaterial({ vertexColors: true, color: 0xff2238, roughness: 0.35, emissive: 0xff0820, emissiveIntensity: 0.4 }),
      haloY: new THREE.SpriteMaterial({ map: halo, color: 0xffd23a, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.95 }),
      haloR: new THREE.SpriteMaterial({ map: halo, color: 0xff3a4a, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.95 }),
      raysY: new THREE.SpriteMaterial({ map: rays, color: 0xfff0a0, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.7 }),
      raysR: new THREE.SpriteMaterial({ map: rays, color: 0xffa0a8, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.7 }),
      fruitHalo: new THREE.SpriteMaterial({ map: halo, color: 0xffffff, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.42 }),
      checker: new THREE.MeshStandardMaterial({ map: checker, roughness: 0.6 }),
      checkerGlow: new THREE.MeshBasicMaterial({ map: checker }),
    },
    textures: { checker },
  };
  return SH;
}
function rboxGeo(w, h, d, r) {
  const S = shared();
  const key = `${w.toFixed(3)}|${h.toFixed(3)}|${d.toFixed(3)}|${r.toFixed(3)}`;
  let g = S.rbox.get(key);
  if (g) return g;
  r = Math.min(r, w / 2 - 0.001, h / 2 - 0.001, d / 2 - 0.001);
  const hw = w / 2 - r, hh = h / 2 - r;
  const s = new THREE.Shape();
  s.moveTo(-hw, -hh); s.lineTo(hw, -hh); s.lineTo(hw, hh); s.lineTo(-hw, hh); s.lineTo(-hw, -hh);
  g = new THREE.ExtrudeGeometry(s, { depth: Math.max(0.001, d - 2 * r), bevelEnabled: true, bevelThickness: r, bevelSize: r, bevelSegments: 2, curveSegments: 1 });
  g.translate(0, 0, -(d - 2 * r) / 2);
  S.rbox.set(key, g);
  return g;
}
function starShape(ro, ri) {
  const s = new THREE.Shape();
  for (let i = 0; i < 10; i++) {
    const a = Math.PI / 2 + (i * Math.PI) / 5, r = i % 2 ? ri : ro;
    const x = Math.cos(a) * r, y = Math.sin(a) * r;
    if (i === 0) s.moveTo(x, y); else s.lineTo(x, y);
  }
  s.closePath();
  return s;
}

// ------------------------------------------------------------------ Kit: merge many colored parts into few meshes
const _m4 = new THREE.Matrix4(), _q4 = new THREE.Quaternion(), _e4 = new THREE.Euler(), _v4 = new THREE.Vector3(), _s4 = new THREE.Vector3(), _c4 = new THREE.Color();
class Kit {
  constructor() { this.parts = {}; this.cur = 'main'; this.offsets = {}; }
  part(name, x = 0, y = 0, z = 0) { this.cur = name; if (!this.parts[name]) this.parts[name] = {}; this.offsets[name] = [x, y, z]; return this; }
  // o: { c: color, p:[x,y,z], r:[rx,ry,rz], s:[sx,sy,sz] | number, ch:'solid'|'glow'|'stripe'|'ice', flat }
  add(geo, o = {}) {
    const P = this.parts[this.cur] || (this.parts[this.cur] = {});
    const ch = o.ch || 'solid';
    (P[ch] || (P[ch] = [])).push({ geo, o });
    return this;
  }
  box(w, h, d, o = {}) { return this.add(shared().box, { ...o, s: [w, h, d] }); }
  rbox(w, h, d, r, o = {}) { return this.add(rboxGeo(w, h, d, r), o); }
  sph(rx, ry, rz, o = {}) { return this.add(o.lo ? shared().sphLo : shared().sph, { ...o, s: [rx, ry ?? rx, rz ?? rx] }); }
  cyl(r, h, o = {}) { return this.add(o.six ? shared().cyl6 : shared().cyl, { ...o, s: [r, h, r] }); }
  cone(r, h, o = {}) { return this.add(o.four ? shared().cone4 : shared().cone, { ...o, s: [r, h, r] }); }
  rock(r, o = {}) { return this.add(o.ico ? shared().ico : shared().dode, { flat: true, ...o, s: o.s || [r, r * 0.75, r] }); }
  // eyes looking at +z (toward the camera / approaching fox)
  eyes(x, y, z, gap = 0.18, size = 0.09) {
    for (const sx of [-1, 1]) {
      this.sph(size, size * 1.15, size * 0.6, { c: '#ffffff', p: [x + sx * gap, y, z] });
      this.sph(size * 0.55, size * 0.65, size * 0.4, { c: '#1a1430', p: [x + sx * gap, y - size * 0.15, z + size * 0.38] });
      this.sph(size * 0.18, size * 0.18, size * 0.1, { c: '#ffffff', p: [x + sx * gap + size * 0.15, y + size * 0.15, z + size * 0.62] });
    }
    return this;
  }
  build() {
    const out = {};
    for (const name in this.parts) {
      out[name] = { off: this.offsets[name] || [0, 0, 0], geos: {} };
      for (const ch in this.parts[name]) out[name].geos[ch] = mergeParts(this.parts[name][ch], ch === 'stripe');
    }
    return out;
  }
}
function mergeParts(list, withUV) {
  const tmp = []; let n = 0;
  for (const { geo, o } of list) {
    let g = geo.index ? geo.toNonIndexed() : geo.clone();
    const p = o.p || [0, 0, 0], r = o.r || [0, 0, 0];
    const s = typeof o.s === 'number' ? [o.s, o.s, o.s] : o.s || [1, 1, 1];
    _q4.setFromEuler(_e4.set(r[0], r[1], r[2]));
    _m4.compose(_v4.set(p[0], p[1], p[2]), _q4, _s4.set(s[0], s[1], s[2]));
    g.applyMatrix4(_m4);
    if (o.flat) g.computeVertexNormals();
    tmp.push([g, o.c || '#ffffff']);
    n += g.attributes.position.count;
  }
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), col = new Float32Array(n * 3);
  const uv = withUV ? new Float32Array(n * 2) : null;
  let k = 0;
  for (const [g, c] of tmp) {
    const P = g.attributes.position, N = g.attributes.normal, U = g.attributes.uv;
    _c4.set(c);
    pos.set(P.array, k * 3); nor.set(N.array, k * 3);
    for (let i = 0; i < P.count; i++) { col[(k + i) * 3] = _c4.r; col[(k + i) * 3 + 1] = _c4.g; col[(k + i) * 3 + 2] = _c4.b; }
    if (uv && U) uv.set(U.array, k * 2);
    k += P.count;
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  if (uv) out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  out.computeBoundingSphere();
  return out;
}
function instantiate(proto, shadows) {
  const S = shared();
  const g = new THREE.Group();
  g.userData.parts = {};
  for (const name in proto) {
    const sub = new THREE.Group();
    sub.position.set(...proto[name].off);
    for (const ch in proto[name].geos) {
      const m = new THREE.Mesh(proto[name].geos[ch], S.mats[ch]);
      if (shadows && ch !== 'glow') m.castShadow = true;
      sub.add(m);
    }
    g.add(sub);
    g.userData.parts[name] = sub;
  }
  return g;
}

// ------------------------------------------------------------------ obstacle skins
// Every builder draws an object whose FRONT faces +z (toward the approaching fox) and whose
// base sits at y = 0, centered on x = 0.
function arrowDown(k, x, y, z, s, c) {
  // a chunky "duck!" chevron pointing down (glow)
  k.add(arrowGeo(), { ch: 'glow', c, p: [x, y, z], s: [s, s, 1] });
}
let _arrow = null;
function arrowGeo() {
  if (_arrow) return _arrow;
  const s = new THREE.Shape();
  s.moveTo(-0.32, 0.2); s.lineTo(-0.14, 0.2); s.lineTo(0, 0.02); s.lineTo(0.14, 0.2); s.lineTo(0.32, 0.2); s.lineTo(0, -0.18); s.closePath();
  _arrow = new THREE.ExtrudeGeometry(s, { depth: 0.04, bevelEnabled: false });
  return _arrow;
}

function lowSkins(fam, p) {
  const [main, dark, acc, light, glow] = p;
  const W = LOW_HW * 2 + 0.06, H = LOW_H, D = LOW_HD * 2 + 0.05;
  const crate = (k) => {
    k.rbox(W, H, D, 0.06, { c: main, p: [0, H / 2, 0] });
    for (const z of [D / 2 + 0.01, -D / 2 - 0.01]) {
      k.box(W - 0.02, 0.12, 0.04, { c: dark, p: [0, 0.08, z] });
      k.box(W - 0.02, 0.12, 0.04, { c: dark, p: [0, H - 0.08, z] });
      k.box(0.12, H - 0.04, 0.04, { c: dark, p: [-W / 2 + 0.08, H / 2, z] });
      k.box(0.12, H - 0.04, 0.04, { c: dark, p: [W / 2 - 0.08, H / 2, z] });
      k.box(Math.hypot(W, H) - 0.35, 0.11, 0.04, { c: dark, p: [0, H / 2, z], r: [0, 0, Math.atan2(H, W)] });
    }
  };
  const rockPile = (k, c1, c2, c3) => {
    k.rock(0.62, { c: c1, p: [-0.28, 0.4, 0], s: [0.62, 0.48, 0.5] });
    k.rock(0.5, { c: c2, p: [0.42, 0.32, 0.05], s: [0.48, 0.38, 0.44], r: [0.3, 0.8, 0.2] });
    k.rock(0.3, { c: c3, p: [0.05, 0.7, 0.02], s: [0.34, 0.22, 0.3], r: [0.5, 0.2, 0.1] });
  };
  switch (fam) {
    case 'earth': return [
      crate,
      (k) => { // hay bale
        k.cyl(0.43, W, { c: '#f2c94c', p: [0, 0.43, 0], r: [0, 0, Math.PI / 2] });
        k.cyl(0.36, W + 0.04, { c: '#f8dc78', p: [0, 0.43, 0], r: [0, 0, Math.PI / 2] });
        for (const x of [-0.4, 0.4]) k.cyl(0.445, 0.06, { c: '#b07a2a', p: [x, 0.43, 0], r: [0, 0, Math.PI / 2] });
      },
      (k) => { // bush with berries
        const g = ['#46a843', '#5cc04f', '#3d9a3d'];
        [[-0.45, 0.38, 0, 0.42], [0.42, 0.36, 0.02, 0.4], [0, 0.5, -0.05, 0.48], [-0.1, 0.3, 0.2, 0.34], [0.2, 0.62, 0.05, 0.3]]
          .forEach(([x, y, z, r], i) => k.sph(r, r * 0.9, r, { c: g[i % 3], p: [x, y, z], flat: true, lo: 1 }));
        [[-0.3, 0.55, 0.34], [0.15, 0.4, 0.42], [0.45, 0.6, 0.3], [-0.05, 0.78, 0.25], [0.32, 0.25, 0.38]]
          .forEach(([x, y, z]) => k.sph(0.07, 0.07, 0.07, { c: '#ff3b5c', p: [x, y, z] }));
      },
    ];
    case 'sky': return [
      (k) => { // cloud puff
        [[-0.5, 0.34, 0, 0.36], [0.5, 0.34, 0, 0.36], [-0.15, 0.48, 0, 0.46], [0.25, 0.5, -0.05, 0.4], [0, 0.3, 0.2, 0.34]]
          .forEach(([x, y, z, r], i) => k.sph(r, r * 0.85, r * 0.9, { c: i % 2 ? '#ffffff' : '#f4f0ff', p: [x, y, z] }));
        k.box(W - 0.2, 0.06, D - 0.2, { c: '#d8d0ff', p: [0, 0.03, 0] });
        k.eyes(0, 0.48, 0.42, 0.16, 0.07);
        k.sph(0.06, 0.04, 0.03, { c: '#ff8ab8', p: [-0.3, 0.38, 0.4] }); k.sph(0.06, 0.04, 0.03, { c: '#ff8ab8', p: [0.3, 0.38, 0.4] });
      },
      (k) => { // gift-box cushion with ribbon
        k.rbox(W, H, D, 0.14, { c: '#ff9ed2', p: [0, H / 2, 0] });
        k.box(0.18, H + 0.02, D + 0.02, { c: '#fff27a', p: [0, H / 2, 0] });
        k.box(W + 0.02, H * 0.25, 0.18, { c: '#fff27a', p: [0, H / 2, D / 2 - 0.08] });
        k.sph(0.16, 0.12, 0.16, { c: '#fff27a', p: [-0.14, H + 0.06, 0], r: [0, 0, 0.6] }); k.sph(0.16, 0.12, 0.16, { c: '#fff27a', p: [0.14, H + 0.06, 0], r: [0, 0, -0.6] });
      },
    ];
    case 'moon': return [
      (k) => { rockPile(k, main, light, dark); k.sph(0.13, 0.05, 0.13, { c: dark, p: [-0.3, 0.68, 0.22] }); k.sph(0.1, 0.04, 0.1, { c: dark, p: [0.4, 0.52, 0.25] }); },
      (k) => rover(k, '#e8e8f0', '#3a6ad8', acc),
    ];
    case 'mars': return [
      (k) => rockPile(k, main, dark, light),
      (k) => rover(k, '#f4f0e8', '#3a5ad0', acc),
    ];
    case 'hot': return [
      (k) => { // basalt rock with glowing cracks
        rockPile(k, dark, '#2a2024', '#4a3a36');
        [[-0.3, 0.52, 0.32, 0.4], [0.35, 0.4, 0.33, -0.5], [0, 0.8, 0.18, 0.2]].forEach(([x, y, z, rz]) => k.box(0.42, 0.06, 0.08, { ch: 'glow', c: glow, p: [x, y, z], r: [0, 0, rz] }));
        k.sph(0.12, 0.08, 0.1, { ch: 'glow', c: acc, p: [0.1, 0.25, 0.4] });
      },
      (k) => { // lava block
        k.rbox(W, H - 0.12, D, 0.08, { c: dark, p: [0, (H - 0.12) / 2, 0] });
        k.rbox(W - 0.14, 0.14, D - 0.14, 0.05, { ch: 'glow', c: glow, p: [0, H - 0.08, 0] });
        k.box(0.08, H * 0.6, 0.05, { ch: 'glow', c: acc, p: [-0.3, H * 0.4, D / 2] });
        k.box(0.08, H * 0.45, 0.05, { ch: 'glow', c: acc, p: [0.35, H * 0.45, D / 2], r: [0, 0, 0.3] });
        k.box(0.5, 0.07, 0.05, { ch: 'glow', c: acc, p: [0, H * 0.3, D / 2], r: [0, 0, -0.15] });
      },
    ];
    case 'ice': case 'neptune': return [
      (k) => { // ice block with snow cap
        k.rbox(W, H - 0.08, D, 0.1, { ch: 'ice', c: main, p: [0, (H - 0.08) / 2, 0] });
        k.rbox(W + 0.04, 0.14, D + 0.04, 0.06, { c: '#ffffff', p: [0, H - 0.07, 0] });
        k.box(0.06, 0.4, 0.02, { ch: 'glow', c: light, p: [-0.4, 0.42, D / 2 + 0.01], r: [0, 0, 0.5] });
        k.box(0.04, 0.25, 0.02, { ch: 'glow', c: light, p: [-0.28, 0.32, D / 2 + 0.01], r: [0, 0, 0.5] });
      },
      (k) => { // snow mound with crystals
        k.sph(0.78, 0.55, 0.5, { c: '#f4faff', p: [0, 0.12, 0] });
        k.add(shared().oct, { ch: 'ice', c: main, p: [-0.35, 0.6, 0.05], s: [0.16, 0.36, 0.16], r: [0, 0, 0.25] });
        k.add(shared().oct, { ch: 'ice', c: dark, p: [0.3, 0.55, 0.1], s: [0.14, 0.3, 0.14], r: [0, 0, -0.3] });
        k.add(shared().oct, { ch: 'ice', c: light, p: [0, 0.72, -0.05], s: [0.17, 0.42, 0.17] });
      },
    ];
    case 'saturn': return [
      (k) => { // ring chunks (icy + dusty)
        k.rock(0.6, { c: main, p: [-0.3, 0.36, 0], s: [0.6, 0.36, 0.48], r: [0, 0.4, 0.2] });
        k.rock(0.5, { ch: 'ice', c: '#e8f4ff', p: [0.38, 0.4, 0.05], s: [0.42, 0.42, 0.42], r: [0.4, 0.2, 0], flat: true });
        k.rock(0.3, { c: dark, p: [0.05, 0.72, 0], s: [0.3, 0.18, 0.28], r: [0.3, 0.9, 0.4] });
      },
      crate,
    ];
    default: return [ // space
      (k) => { // crystal cluster
        k.rock(0.6, { c: dark, p: [0, 0.18, 0], s: [0.72, 0.24, 0.48] });
        k.add(shared().oct, { c: main, p: [-0.3, 0.5, 0], s: [0.2, 0.42, 0.2], r: [0, 0.3, 0.3], flat: true });
        k.add(shared().oct, { c: acc, p: [0.32, 0.48, 0.05], s: [0.18, 0.38, 0.18], r: [0, 0.6, -0.35], flat: true });
        k.add(shared().oct, { c: light, p: [0, 0.62, -0.05], s: [0.22, 0.48, 0.22], r: [0, 0.2, 0.05], flat: true });
        k.sph(0.08, 0.08, 0.08, { ch: 'glow', c: glow, p: [0, 0.6, 0.18] });
      },
      (k) => { // alien tech block
        k.rbox(W, H, D, 0.12, { c: p[5], p: [0, H / 2, 0] });
        k.box(W - 0.3, 0.1, 0.04, { ch: 'glow', c: glow, p: [0, H * 0.55, D / 2] });
        k.box(W + 0.02, 0.06, D + 0.02, { ch: 'glow', c: acc, p: [0, 0.12, 0] });
        k.sph(0.08, 0.08, 0.04, { ch: 'glow', c: acc, p: [-0.5, H * 0.8, D / 2] }); k.sph(0.08, 0.08, 0.04, { ch: 'glow', c: acc, p: [0.5, H * 0.8, D / 2] });
      },
      (k) => rockPile(k, '#8a7a9a', '#6a5a7a', '#a898b8'),
    ];
  }
}
function rover(k, body, panel, acc) {
  const W = 1.3;
  for (const x of [-0.52, 0, 0.52]) for (const z of [-0.36, 0.36]) {
    k.cyl(0.17, 0.14, { c: '#3a3a48', p: [x, 0.17, z], r: [Math.PI / 2, 0, 0] });
    k.cyl(0.08, 0.15, { c: '#c8c8d8', p: [x, 0.17, z], r: [Math.PI / 2, 0, 0] });
  }
  k.rbox(W, 0.3, 0.7, 0.07, { c: body, p: [0, 0.42, 0] });
  k.box(W - 0.1, 0.04, 0.8, { c: panel, p: [0, 0.6, -0.05] });
  k.cyl(0.03, 0.3, { c: '#8888a0', p: [0, 0.72, 0.18] });
  k.rbox(0.42, 0.2, 0.18, 0.05, { c: body, p: [0, 0.88, 0.18] });
  k.eyes(0, 0.88, 0.28, 0.1, 0.065);
  k.cyl(0.015, 0.35, { c: '#8888a0', p: [-0.45, 0.8, -0.2] });
  k.sph(0.05, 0.05, 0.05, { ch: 'glow', c: acc, p: [-0.45, 0.99, -0.2] });
}

function logSkin(fam, p, width) {
  const [main, dark, acc, light, glow] = p;
  return (k) => {
    switch (fam) {
      case 'earth':
        k.cyl(0.4, width, { c: '#8d5a2b', p: [0, 0.4, 0], r: [0, 0, Math.PI / 2] });
        for (const s of [-1, 1]) {
          k.cyl(0.34, 0.03, { c: '#e7b981', p: [s * width / 2, 0.4, 0], r: [0, 0, Math.PI / 2] });
          k.cyl(0.18, 0.035, { c: '#c99055', p: [s * width / 2, 0.4, 0], r: [0, 0, Math.PI / 2] });
        }
        for (const x of [-2.2, 0.3, 2]) k.box(0.5, 0.05, 0.03, { c: '#6a4020', p: [x, 0.5, 0.4] });
        for (const [x, r] of [[-1.3, 0.16], [1.2, 0.12], [-1.05, 0.1]]) { // cute mushrooms
          k.cyl(0.04, 0.14, { c: '#fff4e0', p: [x, 0.82, 0.05] });
          k.sph(r, r * 0.6, r, { c: '#ff3b3b', p: [x, 0.88, 0.05] });
          k.sph(0.025, 0.02, 0.02, { c: '#ffffff', p: [x - r * 0.4, 0.92, 0.05 + r * 0.6] });
          k.sph(0.025, 0.02, 0.02, { c: '#ffffff', p: [x + r * 0.4, 0.9, 0.05 + r * 0.6] });
        }
        k.sph(0.18, 0.1, 0.18, { c: '#5cc04f', p: [0.5, 0.78, -0.05], flat: true, lo: 1 });
        break;
      case 'sky': {
        const cols = ['#ffffff', '#f4f0ff', '#ffeef8'];
        for (let i = 0; i < 9; i++) { const x = -width / 2 + 0.35 + i * (width - 0.7) / 8; k.sph(0.42, 0.36, 0.38, { c: cols[i % 3], p: [x, 0.36 + (i % 2) * 0.08, 0] }); }
        const rb = ['#ff6b6b', '#ffb84a', '#fff06a', '#6ae08a', '#6ab8ff'];
        rb.forEach((c, i) => k.box(width - 0.6, 0.05, 0.03, { c, p: [0, 0.22 + i * 0.07, 0.4] }));
        break;
      }
      case 'hot':
        k.rbox(width, LOG_H - 0.1, LOG_HD * 2, 0.12, { c: dark, p: [0, (LOG_H - 0.1) / 2, 0] });
        k.box(width - 0.3, 0.12, LOG_HD * 2 - 0.2, { ch: 'glow', c: glow, p: [0, LOG_H - 0.08, 0] });
        for (const x of [-2.4, -0.8, 0.9, 2.3]) k.box(0.07, 0.45, 0.04, { ch: 'glow', c: acc, p: [x, 0.38, LOG_HD + 0.01], r: [0, 0, x * 0.15] });
        break;
      case 'ice': case 'neptune':
        k.rbox(width, LOG_H - 0.1, LOG_HD * 2, 0.12, { ch: 'ice', c: main, p: [0, (LOG_H - 0.1) / 2, 0] });
        k.rbox(width + 0.04, 0.14, LOG_HD * 2 + 0.06, 0.06, { c: '#ffffff', p: [0, LOG_H - 0.08, 0] });
        for (let i = 0; i < 7; i++) k.cone(0.06, 0.2, { c: '#ffffff', p: [-width / 2 + 0.6 + i * (width - 1.2) / 6, LOG_H - 0.22, LOG_HD + 0.02], r: [Math.PI, 0, 0] });
        break;
      case 'moon': case 'mars': case 'saturn':
        for (let i = 0; i < 7; i++) {
          const x = -width / 2 + 0.5 + i * (width - 1) / 6;
          k.rock(0.5, { c: i % 2 ? main : (fam === 'saturn' ? '#f4ead0' : dark), p: [x, 0.36, (i % 3 - 1) * 0.06], s: [0.55, 0.42, 0.42], r: [i, i * 0.7, 0] });
        }
        break;
      default:
        k.rbox(width, 0.5, LOG_HD * 2, 0.14, { c: p[5], p: [0, 0.4, 0] });
        k.box(width + 0.02, 0.08, LOG_HD * 2 + 0.02, { ch: 'glow', c: glow, p: [0, 0.4, 0] });
        for (const x of [-width / 2 + 0.2, width / 2 - 0.2]) k.cyl(0.18, LOG_H, { c: dark, p: [x, LOG_H / 2, 0] });
        k.box(width - 0.5, 0.04, 0.04, { ch: 'glow', c: acc, p: [0, 0.7, 0] });
    }
  };
}

function wallSkins(fam, p) {
  const [main, dark, acc, light, glow, metal] = p;
  const W = WALL_HW * 2 + 0.08, H = WALL_H, D = WALL_HD * 2 + 0.05;
  switch (fam) {
    case 'earth': return [
      (k) => { // tree
        k.cyl(0.32, 1.5, { c: '#8a5a2e', p: [0, 0.75, 0] });
        k.cyl(0.4, 0.16, { c: '#7a4c24', p: [0, 0.08, 0] });
        [[0, 2.2, 0, 0.9], [-0.42, 1.85, 0.12, 0.6], [0.45, 1.9, 0.1, 0.62], [0, 2.75, 0.05, 0.55]]
          .forEach(([x, y, z, r], i) => k.sph(r, r * 0.92, r * 0.8, { c: ['#3fa34d', '#55bb55', '#47ad4a', '#66c75a'][i], p: [x, y, z], flat: true, lo: 1 }));
        [[-0.4, 2.1, 0.6], [0.35, 2.4, 0.62], [0.1, 1.75, 0.72], [-0.15, 2.75, 0.45]].forEach(([x, y, z]) => k.sph(0.1, 0.1, 0.1, { c: '#ff3b3b', p: [x, y, z] }));
      },
      (k) => { // red barn wall
        k.rbox(W, H - 0.3, D, 0.06, { c: '#d84b3a', p: [0, (H - 0.3) / 2, 0] });
        k.add(shared().cone4, { c: '#7a3a2a', p: [0, H - 0.15, 0], s: [W * 0.72, 0.5, D * 0.72], r: [0, Math.PI / 4, 0] });
        const z = D / 2 + 0.02;
        k.box(W - 0.1, 0.1, 0.03, { c: '#ffffff', p: [0, 0.1, z] }); k.box(W - 0.1, 0.1, 0.03, { c: '#ffffff', p: [0, H - 0.4, z] });
        k.box(0.1, H - 0.4, 0.03, { c: '#ffffff', p: [-W / 2 + 0.1, (H - 0.3) / 2, z] }); k.box(0.1, H - 0.4, 0.03, { c: '#ffffff', p: [W / 2 - 0.1, (H - 0.3) / 2, z] });
        const a = Math.atan2(H - 0.5, W - 0.2), len = Math.hypot(H - 0.5, W - 0.2) - 0.1;
        k.box(len, 0.1, 0.03, { c: '#ffffff', p: [0, (H - 0.3) / 2, z], r: [0, 0, a] }); k.box(len, 0.1, 0.03, { c: '#ffffff', p: [0, (H - 0.3) / 2, z], r: [0, 0, -a] });
      },
    ];
    case 'sky': return [
      (k) => { // hot air balloon
        k.rbox(0.8, 0.6, 0.8, 0.08, { c: '#b07a3a', p: [0, 0.3, 0] });
        k.box(0.86, 0.08, 0.86, { c: '#8a5a2a', p: [0, 0.6, 0] });
        for (const [x, z] of [[-0.35, -0.35], [0.35, -0.35], [-0.35, 0.35], [0.35, 0.35]]) k.cyl(0.02, 0.8, { c: '#6a4a2a', p: [x * 0.9, 1.0, z * 0.9], r: [z * 0.3, 0, -x * 0.3] });
        const cols = ['#ff5a6a', '#ffd84a', '#5ac8ff', '#ff9ed2', '#7ae07a', '#b48aff'];
        for (let i = 0; i < 6; i++) k.add(new THREE.SphereGeometry(1, 6, 12, (i * Math.PI) / 3, Math.PI / 3), { c: cols[i], p: [0, 2.2, 0], s: [0.92, 1.0, 0.92] });
        k.cone(0.4, 0.3, { c: '#ff5a6a', p: [0, 1.28, 0], r: [Math.PI, 0, 0] });
        k.eyes(0, 2.25, 0.86, 0.22, 0.11);
      },
      (k) => { // cloud tower
        [[0, 0.5, 0.72], [0, 1.25, 0.7], [0, 2.0, 0.66], [0, 2.62, 0.52], [-0.45, 0.9, 0.42], [0.48, 1.6, 0.42], [-0.42, 2.25, 0.36]]
          .forEach(([x, y, r], i) => k.sph(r, r * 0.85, r * 0.85, { c: i % 2 ? '#ffffff' : '#eef0ff', p: [x, y, 0] }));
        k.eyes(0, 1.5, 0.62, 0.2, 0.1);
      },
    ];
    case 'moon': return [
      (k) => { // rock spire
        k.rock(0.9, { c: main, p: [0, 0.55, 0], s: [0.92, 0.7, 0.62] });
        k.rock(0.7, { c: light, p: [0.05, 1.5, 0], s: [0.72, 0.65, 0.52], r: [0.2, 0.6, 0.1] });
        k.rock(0.5, { c: main, p: [-0.05, 2.35, 0], s: [0.55, 0.55, 0.42], r: [0.5, 0.2, 0.3] });
        k.rock(0.3, { c: dark, p: [0.05, 2.85, 0], s: [0.3, 0.3, 0.26] });
        k.sph(0.16, 0.08, 0.06, { c: dark, p: [-0.3, 0.6, 0.62] }); k.sph(0.12, 0.06, 0.05, { c: dark, p: [0.3, 1.6, 0.5] });
      },
      (k) => { // lunar lander
        for (const [x, z] of [[-0.75, -0.45], [0.75, -0.45], [-0.75, 0.45], [0.75, 0.45]]) {
          k.cyl(0.04, 1.2, { c: '#c8c8d0', p: [x * 0.8, 0.6, z * 0.8], r: [z * 0.5, 0, -x * 0.4] });
          k.cyl(0.14, 0.05, { c: '#c8c8d0', p: [x, 0.03, z] });
        }
        k.rbox(1.4, 0.8, 1.0, 0.06, { c: '#f0b830', p: [0, 1.25, 0] });
        k.rbox(1.0, 0.9, 0.8, 0.12, { c: '#e8e8f0', p: [0, 2.05, 0] });
        k.cyl(0.22, 0.04, { c: '#3a4a8a', p: [0, 2.15, 0.41], r: [Math.PI / 2, 0, 0] });
        k.cyl(0.03, 0.5, { c: '#aaaab8', p: [0.3, 2.75, 0] }); k.sph(0.07, 0.07, 0.07, { ch: 'glow', c: acc, p: [0.3, 3.0, 0] });
        k.box(0.04, 0.8, 0.04, { c: '#aaaab8', p: [-0.45, 2.8, 0] }); k.box(0.45, 0.3, 0.02, { c: '#ff4a5a', p: [-0.22, 3.05, 0] });
      },
    ];
    case 'mars': return [
      (k) => { // layered hoodoo
        const c = [dark, main, light, main, dark];
        [[0.9, 0.5], [0.78, 0.5], [0.72, 0.5], [0.6, 0.5], [0.8, 0.45]].forEach(([r, h], i) =>
          k.rock(r, { c: c[i], p: [i % 2 ? 0.05 : -0.05, 0.3 + i * 0.6, 0], s: [r, h, r * 0.7], r: [0, i * 0.7, 0] }));
      },
      (k) => { // habitat tower
        k.cyl(0.8, 2.2, { c: '#f0ece4', p: [0, 1.1, 0] });
        k.sph(0.8, 0.5, 0.8, { c: '#e0dcd4', p: [0, 2.2, 0] });
        k.cyl(0.82, 0.12, { c: acc, p: [0, 0.8, 0] });
        k.cyl(0.25, 0.04, { c: '#5ab8ff', p: [0, 1.5, 0.8], r: [Math.PI / 2, 0, 0] });
        k.cyl(0.03, 0.6, { c: '#999', p: [0, 2.9, 0] }); k.sph(0.08, 0.08, 0.08, { ch: 'glow', c: '#ff4a4a', p: [0, 3.2, 0] });
      },
    ];
    case 'hot': return [
      (k) => { // basalt column with lava
        k.cyl(0.85, H, { c: dark, p: [0, H / 2, 0], six: 1, flat: true });
        k.cyl(0.88, 0.1, { c: '#1e1618', p: [0, H, 0], six: 1 });
        for (const [x, y, h, rz] of [[-0.35, 1.8, 1.4, 0.1], [0.4, 1.2, 1.0, -0.08], [0.05, 2.3, 0.9, 0]]) k.box(0.12, h, 0.06, { ch: 'glow', c: glow, p: [x, y, 0.76], r: [0, 0, rz] });
        k.cyl(0.6, 0.06, { ch: 'glow', c: acc, p: [0, H + 0.04, 0], six: 1 });
      },
      (k) => { // lava rock stack
        k.rock(0.9, { c: dark, p: [0, 0.6, 0], s: [0.92, 0.75, 0.6] });
        k.rock(0.72, { c: '#3a2a26', p: [0, 1.6, 0], s: [0.75, 0.7, 0.55], r: [0.3, 0.4, 0] });
        k.rock(0.55, { c: dark, p: [0, 2.5, 0], s: [0.58, 0.55, 0.45], r: [0.1, 0.9, 0.2] });
        for (const [x, y] of [[-0.3, 0.9], [0.35, 1.7], [0, 2.4], [0.2, 0.4]]) k.sph(0.13, 0.08, 0.06, { ch: 'glow', c: glow, p: [x, y, 0.52] });
      },
    ];
    case 'ice': return [
      (k) => {
        k.cyl(0.82, H - 0.2, { ch: 'ice', c: main, p: [0, (H - 0.2) / 2, 0], six: 1, flat: true });
        k.sph(0.86, 0.3, 0.86, { c: '#ffffff', p: [0, H - 0.2, 0] });
        k.add(shared().oct, { ch: 'ice', c: light, p: [0, H + 0.15, 0], s: [0.25, 0.5, 0.25] });
        k.box(0.06, 1.4, 0.02, { ch: 'glow', c: light, p: [-0.3, 1.5, 0.72], r: [0, 0, 0.2] });
      },
      (k) => { // snowman tower
        k.sph(0.85, 0.78, 0.7, { c: '#ffffff', p: [0, 0.72, 0] });
        k.sph(0.62, 0.58, 0.55, { c: '#f8fcff', p: [0, 1.85, 0] });
        k.sph(0.42, 0.42, 0.4, { c: '#ffffff', p: [0, 2.62, 0] });
        k.cone(0.07, 0.35, { c: '#ff8a2a', p: [0, 2.6, 0.52], r: [Math.PI / 2, 0, 0] });
        k.eyes(0, 2.74, 0.36, 0.14, 0.07);
        k.cyl(0.6, 0.12, { c: acc, p: [0, 2.28, 0] });
        k.sph(0.07, 0.07, 0.07, { c: '#2a2a3a', p: [0, 1.95, 0.56] }); k.sph(0.07, 0.07, 0.07, { c: '#2a2a3a', p: [0, 1.7, 0.6] });
      },
    ];
    case 'neptune': return [
      (k) => { // ice geyser
        k.sph(0.9, 0.5, 0.7, { ch: 'ice', c: main, p: [0, 0.1, 0] });
        k.add(new THREE.CylinderGeometry(0.22, 0.42, 1, 12), { ch: 'glow', c: glow, p: [0, 1.6, 0], s: [1, 2.6, 1] });
        k.add(new THREE.CylinderGeometry(0.1, 0.25, 1, 10), { ch: 'glow', c: '#ffffff', p: [0, 1.6, 0], s: [1, 2.6, 1] });
        [[0, 3.0, 0.45], [-0.35, 2.75, 0.32], [0.38, 2.8, 0.3], [0, 2.5, 0.35]].forEach(([x, y, r]) => k.sph(r, r, r, { ch: 'ice', c: light, p: [x, y, 0] }));
        k.rock(0.4, { ch: 'ice', c: dark, p: [-0.55, 0.4, 0.2], s: [0.3, 0.45, 0.3] }); k.rock(0.4, { ch: 'ice', c: dark, p: [0.6, 0.35, 0.1], s: [0.28, 0.4, 0.28] });
      },
      (k) => {
        k.cyl(0.82, H - 0.2, { ch: 'ice', c: main, p: [0, (H - 0.2) / 2, 0], six: 1, flat: true });
        k.sph(0.86, 0.3, 0.86, { c: '#ffffff', p: [0, H - 0.2, 0] });
        k.box(0.06, 1.4, 0.02, { ch: 'glow', c: glow, p: [0.25, 1.3, 0.72], r: [0, 0, -0.2] });
      },
    ];
    case 'saturn': return [
      (k) => {
        k.rock(0.9, { c: main, p: [0, 0.55, 0], s: [0.95, 0.65, 0.6], r: [0, 0.3, 0.1] });
        k.rock(0.8, { ch: 'ice', c: '#eef6ff', p: [0, 1.5, 0], s: [0.8, 0.7, 0.55], r: [0.4, 0.2, 0.3] });
        k.rock(0.6, { c: light, p: [0, 2.4, 0], s: [0.65, 0.6, 0.48], r: [0.2, 0.9, 0.1] });
        k.cyl(1.05, 0.06, { c: acc, p: [0, 1.5, 0], r: [0.25, 0, 0.15] });
      },
    ];
    default: return [
      (k) => { // alien monolith
        k.rbox(W, H, D, 0.1, { c: '#2e2a48', p: [0, H / 2, 0] });
        k.box(0.1, H - 0.5, 0.03, { ch: 'glow', c: glow, p: [-0.45, H / 2, D / 2 + 0.01] });
        k.box(0.1, H - 0.5, 0.03, { ch: 'glow', c: glow, p: [0.45, H / 2, D / 2 + 0.01] });
        for (let i = 0; i < 4; i++) k.add(shared().oct, { ch: 'glow', c: acc, p: [0, 0.8 + i * 0.55, D / 2 + 0.02], s: [0.12, 0.16, 0.03] });
        k.box(W + 0.04, 0.12, D + 0.04, { c: metal, p: [0, H - 0.06, 0] });
      },
      (k) => { // giant crystal
        k.rock(0.8, { c: dark, p: [0, 0.25, 0], s: [0.95, 0.35, 0.65] });
        k.add(shared().oct, { c: main, p: [0, 1.6, 0], s: [0.62, 1.55, 0.52], flat: true });
        k.add(shared().oct, { c: light, p: [-0.5, 0.9, 0.1], s: [0.26, 0.7, 0.26], r: [0, 0, 0.35], flat: true });
        k.add(shared().oct, { c: acc, p: [0.52, 0.8, 0.12], s: [0.24, 0.6, 0.24], r: [0, 0, -0.4], flat: true });
        k.sph(0.18, 0.4, 0.1, { ch: 'glow', c: glow, p: [0, 1.6, 0.36] });
      },
    ];
  }
}

function highSkin(fam, p, span) {
  const [main, dark, acc, light, glow, metal] = p;
  const width = span * LANE_WIDTH;
  const postC = fam === 'earth' ? '#9a6b3f' : fam === 'sky' ? '#ffffff' : fam === 'ice' || fam === 'neptune' ? light : metal;
  const fillC = fam === 'earth' ? '#6cc05a' : fam === 'sky' ? '#ff9ed2' : fam === 'hot' ? dark : main;
  return (k) => {
    for (const s of [-1, 1]) {
      const x = s * width / 2;
      k.rbox(0.28, FRAME_TOP + 0.15, 0.36, 0.08, { c: postC, p: [x, (FRAME_TOP + 0.15) / 2, 0] });
      k.rbox(0.44, 0.16, 0.5, 0.05, { c: dark, p: [x, 0.08, 0] });
      k.sph(0.17, 0.17, 0.17, { c: acc, p: [x, FRAME_TOP + 0.22, 0] });
    }
    // duck beam (hazard stripes) + glowing underside line
    k.rbox(width - 0.24, BEAM_TOP - HIGH_Y0, HIGH_HD * 2, 0.08, { ch: 'stripe', p: [0, (HIGH_Y0 + BEAM_TOP) / 2, 0] });
    k.box(width - 0.36, 0.05, 0.05, { ch: 'glow', c: '#fff4a0', p: [0, HIGH_Y0 + 0.01, HIGH_HD - 0.02] });
    // top crossbar
    k.rbox(width + 0.1, 0.26, 0.42, 0.08, { c: postC, p: [0, FRAME_TOP, 0] });
    // themed panel between beam and crossbar (says: you can't jump over this)
    const ph = FRAME_TOP - BEAM_TOP - 0.18, py = BEAM_TOP + 0.04 + ph / 2;
    if (fam === 'sky') {
      const rb = ['#ff6b6b', '#ffb84a', '#fff06a', '#6ae08a', '#6ab8ff', '#b48aff'];
      rb.forEach((c, i) => k.box(width - 0.3, ph / 6, 0.12, { c, p: [0, FRAME_TOP - 0.13 - (i + 0.5) * ph / 6, 0] }));
    } else if (fam === 'ice' || fam === 'neptune') {
      k.box(width - 0.3, ph, 0.1, { ch: 'ice', c: main, p: [0, py, 0] });
      for (let i = 0; i < span * 4; i++) k.cone(0.08, 0.32, { c: '#ffffff', p: [-width / 2 + 0.35 + i * (width - 0.7) / (span * 4 - 1), FRAME_TOP - 0.28, 0.12], r: [Math.PI, 0, 0] });
    } else if (fam === 'space' || fam === 'saturn' || fam === 'moon' || fam === 'mars') {
      k.box(width - 0.3, ph, 0.08, { c: fam === 'space' ? '#2e2a48' : dark, p: [0, py, 0] });
      for (let i = 1; i < 4; i++) k.box(width - 0.34, 0.035, 0.03, { ch: 'glow', c: glow, p: [0, BEAM_TOP + 0.04 + i * ph / 4, 0.06] });
    } else {
      k.box(width - 0.3, ph, 0.1, { c: fillC, p: [0, py, 0] });
      if (fam === 'earth') for (let i = 0; i < span * 3; i++) k.sph(0.07, 0.07, 0.04, { c: ['#ff5a7a', '#fff06a', '#ffffff'][i % 3], p: [-width / 2 + 0.4 + i * (width - 0.8) / (span * 3 - 1), py + ((i % 2) - 0.5) * 0.5, 0.06] });
      if (fam === 'hot') for (let i = 1; i < 4; i++) k.box(width - 0.34, 0.04, 0.03, { ch: 'glow', c: glow, p: [0, BEAM_TOP + 0.04 + i * ph / 4, 0.06] });
    }
    // "duck!" chevrons
    const n = span;
    for (let i = 0; i < n; i++) {
      const x = -width / 2 + (i + 0.5) * width / n;
      arrowDown(k, x, py + 0.08, 0.09, 1.25, '#fff27a');
      arrowDown(k, x, py - 0.32, 0.09, 1.0, '#fff27a');
    }
  };
}

function gateSkin(fam, p) {
  const [main, dark, acc, light, glow, metal] = p;
  const frameC = fam === 'earth' ? '#9a6b3f' : fam === 'sky' ? '#ffffff' : metal;
  const doorC = fam === 'earth' ? '#c8843a' : fam === 'sky' ? '#9ec8ff' : main;
  const dw = GATE_HW + 0.02, dh = GATE_H - 0.15;
  return (k) => {
    k.part('frame');
    for (const s of [-1, 1]) {
      k.rbox(0.32, GATE_H + 0.2, 0.5, 0.08, { c: frameC, p: [s * (GATE_HW + 0.16), (GATE_H + 0.2) / 2, 0] });
      k.box(0.06, GATE_H - 0.3, 0.04, { ch: 'glow', c: glow, p: [s * (GATE_HW + 0.16), GATE_H / 2, 0.26] });
    }
    k.rbox(GATE_HW * 2 + 0.7, 0.34, 0.55, 0.1, { c: frameC, p: [0, GATE_H + 0.22, 0] });
    k.rbox(0.5, 0.2, 0.3, 0.06, { c: dark, p: [0, GATE_H + 0.48, 0] });
    for (const s of [-1, 1]) { // doors: anchored at the posts, scaled in x by the gate
      k.part(s < 0 ? 'doorL' : 'doorR', s * GATE_HW, 0, 0);
      k.rbox(dw, dh, 0.16, 0.05, { c: doorC, p: [-s * dw / 2, dh / 2 + 0.05, 0] });
      k.box(dw * 0.8, 0.12, 0.03, { c: dark, p: [-s * dw / 2, dh * 0.35, 0.09] });
      k.box(dw * 0.8, 0.12, 0.03, { c: dark, p: [-s * dw / 2, dh * 0.7, 0.09] });
      k.box(0.08, dh - 0.1, 0.04, { c: acc, p: [-s * (dw - 0.05), dh / 2 + 0.05, 0.08] });
    }
    k.part('lightG', 0, GATE_H + 0.65, 0.05); k.sph(0.2, 0.2, 0.2, { ch: 'glow', c: '#3dff7a' });
    k.part('lightR', 0, GATE_H + 0.65, 0.05); k.sph(0.2, 0.2, 0.2, { ch: 'glow', c: '#ff3040' });
  };
}

function moverSkin(fam, p, tall) {
  const [main, dark, acc, light, glow, metal] = p;
  if (!tall) {
    return (k) => {
      if (fam === 'earth') { // fluffy sheep
        [[-0.35, 0.5, 0], [0.3, 0.52, 0], [0, 0.62, -0.05], [-0.05, 0.42, 0.15], [0.45, 0.4, -0.1], [-0.45, 0.4, -0.1]].forEach(([x, y, z]) => k.sph(0.34, 0.3, 0.34, { c: '#fbfaf4', p: [x, y, z], lo: 1 }));
        for (const x of [-0.35, 0.35]) for (const z of [-0.18, 0.18]) k.cyl(0.06, 0.26, { c: '#3a3038', p: [x, 0.13, z] });
        k.sph(0.24, 0.22, 0.2, { c: '#3a3038', p: [0, 0.55, 0.4] });
        k.sph(0.08, 0.05, 0.08, { c: '#3a3038', p: [-0.24, 0.62, 0.38], r: [0, 0, 0.6] }); k.sph(0.08, 0.05, 0.08, { c: '#3a3038', p: [0.24, 0.62, 0.38], r: [0, 0, -0.6] });
        k.eyes(0, 0.6, 0.55, 0.09, 0.06);
      } else if (fam === 'sky') { // round bird
        k.sph(0.5, 0.42, 0.42, { c: '#7ac8ff', p: [0, 0.48, 0] });
        k.sph(0.32, 0.26, 0.2, { c: '#fff4c8', p: [0, 0.4, 0.28] });
        k.cone(0.09, 0.2, { c: '#ffb020', p: [0, 0.5, 0.5], r: [Math.PI / 2, 0, 0] });
        k.sph(0.36, 0.08, 0.22, { c: '#5ab0f0', p: [-0.55, 0.62, 0], r: [0, 0, 0.5] }); k.sph(0.36, 0.08, 0.22, { c: '#5ab0f0', p: [0.55, 0.62, 0], r: [0, 0, -0.5] });
        k.eyes(0, 0.66, 0.35, 0.14, 0.07);
      } else if (fam === 'ice' || fam === 'neptune') { // sliding penguin
        k.sph(0.4, 0.42, 0.36, { c: '#25283a', p: [0, 0.42, 0] });
        k.sph(0.28, 0.32, 0.12, { c: '#ffffff', p: [0, 0.38, 0.27] });
        k.cone(0.07, 0.16, { c: '#ffa020', p: [0, 0.55, 0.42], r: [Math.PI / 2, 0, 0] });
        k.sph(0.12, 0.05, 0.18, { c: '#ffa020', p: [-0.15, 0.04, 0.2] }); k.sph(0.12, 0.05, 0.18, { c: '#ffa020', p: [0.15, 0.04, 0.2] });
        k.sph(0.08, 0.26, 0.12, { c: '#25283a', p: [-0.42, 0.4, 0], r: [0, 0, 0.4] }); k.sph(0.08, 0.26, 0.12, { c: '#25283a', p: [0.42, 0.4, 0], r: [0, 0, -0.4] });
        k.eyes(0, 0.66, 0.3, 0.1, 0.06);
        k.box(1.2, 0.06, 0.8, { ch: 'ice', c: light, p: [0, 0.03, 0] });
      } else if (fam === 'moon' || fam === 'mars') {
        rover(k, fam === 'mars' ? '#f4f0e8' : '#e8e8f0', '#3a5ad0', acc);
      } else { // UFO saucer
        k.sph(0.68, 0.18, 0.62, { c: metal, p: [0, 0.42, 0] });
        k.sph(0.32, 0.26, 0.3, { ch: 'ice', c: light, p: [0, 0.6, 0] });
        k.sph(0.12, 0.16, 0.12, { c: '#7aff7a', p: [0, 0.6, 0] });
        k.eyes(0, 0.68, 0.11, 0.05, 0.035);
        for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2; k.sph(0.07, 0.05, 0.07, { ch: 'glow', c: i % 2 ? glow : acc, p: [Math.cos(a) * 0.55, 0.38, Math.sin(a) * 0.5] }); }
        k.cyl(0.25, 0.04, { ch: 'glow', c: glow, p: [0, 0.22, 0] });
      }
    };
  }
  return (k) => { // tall friendly blob-bot on a hover pad
    const bodyC = fam === 'earth' ? '#ff8a5a' : fam === 'sky' ? '#b48aff' : fam === 'ice' || fam === 'neptune' ? '#ffffff' : main;
    if (fam === 'ice' || fam === 'neptune') { // snowman
      k.sph(0.62, 0.55, 0.55, { c: '#ffffff', p: [0, 0.55, 0] });
      k.sph(0.48, 0.45, 0.45, { c: '#f8fcff', p: [0, 1.35, 0] });
      k.sph(0.36, 0.36, 0.34, { c: '#ffffff', p: [0, 1.98, 0] });
      k.cone(0.06, 0.3, { c: '#ff8a2a', p: [0, 1.96, 0.44], r: [Math.PI / 2, 0, 0] });
      k.eyes(0, 2.08, 0.3, 0.12, 0.06);
      k.cyl(0.28, 0.08, { c: '#2a2a3a', p: [0, 2.3, 0] }); k.cyl(0.2, 0.3, { c: '#2a2a3a', p: [0, 2.45, 0] });
      k.cyl(0.46, 0.1, { c: acc, p: [0, 1.7, 0] });
      return;
    }
    k.cyl(0.62, 0.14, { c: dark, p: [0, 0.1, 0] });
    k.cyl(0.64, 0.05, { ch: 'glow', c: glow, p: [0, 0.2, 0] });
    k.rbox(1.22, MOVER_TALL_H - 0.3, 0.9, 0.38, { c: bodyC, p: [0, 0.25 + (MOVER_TALL_H - 0.3) / 2, 0] });
    k.rbox(0.9, 0.5, 0.06, 0.12, { c: '#ffffff', p: [0, 1.65, 0.44] });
    k.eyes(0, 1.68, 0.5, 0.2, 0.11);
    k.sph(0.16, 0.06, 0.05, { c: '#2a2040', p: [0, 1.25, 0.46] });
    k.box(0.9, 0.12, 0.04, { c: acc, p: [0, 0.75, 0.46] });
    k.cyl(0.03, 0.35, { c: dark, p: [0, MOVER_TALL_H + 0.1, 0] });
    k.sph(0.09, 0.09, 0.09, { ch: 'glow', c: acc, p: [0, MOVER_TALL_H + 0.3, 0] });
  };
}

function spinnerSkin(fam, p) {
  const [main, dark, acc, light, glow, metal] = p;
  const postC = fam === 'earth' ? '#9a6b3f' : fam === 'sky' ? '#ffffff' : metal;
  const c1 = fam === 'earth' ? '#e8453c' : acc, c2 = fam === 'sky' ? '#ff9ed2' : '#ffffff';
  return (k) => {
    k.part('base');
    k.cyl(0.42, 0.12, { c: dark, p: [0, 0.06, 0] });
    k.cyl(POST_HW, POST_H, { c: postC, p: [0, POST_H / 2, 0] });
    k.sph(0.2, 0.2, 0.2, { c: acc, p: [0, POST_H, 0] });
    k.part('rotor', 0, (SPIN_Y0 + SPIN_Y1) / 2, 0);
    const n = 8, seg = (SPIN_R * 2) / n;
    for (let i = 0; i < n; i++) k.box(seg, SPIN_Y1 - SPIN_Y0, SPIN_T * 2, { c: i % 2 ? c1 : c2, p: [-SPIN_R + (i + 0.5) * seg, 0, 0] });
    for (const s of [-1, 1]) k.sph(0.13, 0.13, 0.13, { ch: 'glow', c: glow, p: [s * SPIN_R, 0, 0] });
    k.cyl(0.24, 0.3, { c: postC, p: [0, 0, 0] });
  };
}

// ------------------------------------------------------------------ collectible models
function coinProto() {
  const k = new Kit();
  k.add(new THREE.CylinderGeometry(0.4, 0.4, 0.1, 28), { c: '#ffc61a', r: [Math.PI / 2, 0, 0] });
  k.add(new THREE.TorusGeometry(0.4, 0.05, 8, 28), { c: '#f0a000' });
  const st = new THREE.ExtrudeGeometry(starShape(0.24, 0.1), { depth: 0.04, bevelEnabled: false });
  k.add(st, { c: '#fff27a', p: [0, 0, 0.045] });
  k.add(st, { c: '#fff27a', p: [0, 0, -0.045], r: [0, Math.PI, 0] });
  return k.build().main.geos.solid;
}
const FRUIT_COLORS = { apple: '#ff3a3a', orange: '#ff9a1f', banana: '#ffe14a', strawberry: '#ff2d55', cherry: '#e0102a', grapes: '#9b59b6', watermelon: '#ff4a6a', pear: '#c5e04a', peach: '#ffaa80', lemon: '#fff04a' };
function fruitProto(kind) {
  const k = new Kit();
  const leaf = (x, y, z, rz = 0.6) => k.sph(0.12, 0.035, 0.07, { c: '#4cc23a', p: [x, y, z], r: [0, 0.3, rz] });
  const stem = (x, y, h = 0.14, rz = 0) => k.cyl(0.025, h, { c: '#7a4a22', p: [x, y, 0], r: [0, 0, rz] });
  switch (kind) {
    case 'apple':
      k.sph(0.3, 0.27, 0.3, { c: '#ff3a3a' }); k.sph(0.1, 0.06, 0.05, { c: '#ffb0a0', p: [-0.12, 0.12, 0.25] });
      stem(0.02, 0.3); leaf(0.12, 0.33, 0); break;
    case 'orange':
      k.sph(0.29, 0.28, 0.29, { c: '#ff9a1f' }); k.sph(0.05, 0.03, 0.05, { c: '#5a9a2a', p: [0, 0.28, 0] }); leaf(0.1, 0.3, 0, 0.3); break;
    case 'banana': {
      const arc = 2.2;
      k.add(new THREE.TorusGeometry(0.34, 0.085, 8, 18, arc), { c: '#ffe14a', p: [0, 0.22, 0], r: [0, 0, -Math.PI / 2 - arc / 2] });
      for (const s of [-1, 1]) { const a = -Math.PI / 2 + s * arc / 2; k.sph(0.05, 0.05, 0.05, { c: '#7a5a22', p: [Math.cos(a) * 0.34, 0.22 + Math.sin(a) * 0.34, 0] }); }
      break;
    }
    case 'strawberry': {
      const pts = [[0, -0.3], [0.12, -0.24], [0.24, -0.06], [0.26, 0.08], [0.2, 0.18], [0, 0.21]].map(([x, y]) => new THREE.Vector2(x, y));
      k.add(new THREE.LatheGeometry(pts, 16), { c: '#ff2d55' });
      for (let i = 0; i < 12; i++) { const a = i * 2.4, y = -0.15 + (i % 4) * 0.08; const r = 0.2 + (y > 0 ? -0.02 : 0.02) - (y < -0.1 ? 0.06 : 0); k.sph(0.022, 0.03, 0.015, { c: '#fff27a', p: [Math.cos(a) * r, y, Math.sin(a) * r] }); }
      for (let i = 0; i < 5; i++) { const a = (i / 5) * Math.PI * 2; k.sph(0.11, 0.025, 0.05, { c: '#3cb83a', p: [Math.cos(a) * 0.09, 0.21, Math.sin(a) * 0.09], r: [0, -a, 0.35] }); }
      stem(0, 0.27, 0.1); break;
    }
    case 'cherry':
      k.sph(0.17, 0.16, 0.17, { c: '#e0102a', p: [-0.14, -0.1, 0] }); k.sph(0.17, 0.16, 0.17, { c: '#d00a24', p: [0.15, -0.12, 0.02] });
      k.sph(0.05, 0.04, 0.03, { c: '#ff9aa0', p: [-0.2, -0.03, 0.14] }); k.sph(0.05, 0.04, 0.03, { c: '#ff9aa0', p: [0.09, -0.05, 0.16] });
      k.cyl(0.018, 0.36, { c: '#3a8a2a', p: [-0.07, 0.12, 0], r: [0, 0, -0.4] }); k.cyl(0.018, 0.38, { c: '#3a8a2a', p: [0.08, 0.11, 0], r: [0, 0, 0.45] });
      leaf(0.08, 0.3, 0, 0.3); break;
    case 'grapes': {
      const rows = [[3, 0.14], [3, 0.0], [2, -0.13], [1, -0.25]];
      rows.forEach(([n, y], ri) => { for (let i = 0; i < n; i++) k.sph(0.1, 0.1, 0.1, { c: (i + ri) % 2 ? '#8e44ad' : '#a55ec8', p: [(i - (n - 1) / 2) * 0.17, y, (ri % 2) * 0.04] }); });
      stem(0, 0.24, 0.12); leaf(0.12, 0.25, 0, 0.4); break;
    }
    case 'watermelon': {
      const slab = (r, d, c) => k.add(new THREE.CylinderGeometry(r, r, d, 20, 1, false, -Math.PI / 2, Math.PI), { c, p: [0, 0.14, 0], r: [Math.PI / 2, 0, 0] });
      slab(0.4, 0.12, '#2e9e3e'); slab(0.36, 0.13, '#e8ffd8'); slab(0.33, 0.14, '#ff4a6a');
      for (const [x, y] of [[-0.15, 0.04], [0.15, 0.04], [0, -0.06], [-0.07, -0.14], [0.08, -0.13]]) k.sph(0.025, 0.04, 0.02, { c: '#2a1a1a', p: [x, y, 0.072] });
      break;
    }
    case 'pear': {
      const pts = [[0, -0.28], [0.18, -0.25], [0.26, -0.12], [0.22, 0.03], [0.13, 0.14], [0.1, 0.24], [0, 0.28]].map(([x, y]) => new THREE.Vector2(x, y));
      k.add(new THREE.LatheGeometry(pts, 16), { c: '#c5e04a' });
      k.sph(0.07, 0.06, 0.03, { c: '#f0ff9a', p: [-0.1, -0.05, 0.22] });
      stem(0.02, 0.32, 0.12, 0.2); leaf(0.12, 0.32, 0, 0.5); break;
    }
    case 'peach':
      k.sph(0.29, 0.28, 0.29, { c: '#ffb07a' }); k.sph(0.22, 0.2, 0.2, { c: '#ff7a8a', p: [0.1, 0.02, 0.12] });
      stem(0, 0.28, 0.08); leaf(0.1, 0.3, 0, 0.4); break;
    case 'lemon':
    default:
      k.sph(0.32, 0.25, 0.25, { c: '#fff04a' });
      k.sph(0.07, 0.06, 0.06, { c: '#f0d830', p: [0.32, 0, 0] }); k.sph(0.07, 0.06, 0.06, { c: '#f0d830', p: [-0.32, 0, 0] });
      k.sph(0.08, 0.05, 0.03, { c: '#fffac0', p: [-0.1, 0.1, 0.22] }); leaf(0.06, 0.24, 0, 0.3); break;
  }
  return k.build().main.geos.solid;
}
function starProto() {
  const k = new Kit();
  k.add(new THREE.ExtrudeGeometry(starShape(0.66, 0.3), { depth: 0.2, bevelEnabled: true, bevelThickness: 0.08, bevelSize: 0.06, bevelSegments: 2 }), { c: '#ffffff', p: [0, 0, -0.1] });
  for (const zs of [1, -1]) {
    for (const sx of [-1, 1]) {
      k.sph(0.06, 0.1, 0.04, { c: '#2a1a30', p: [sx * 0.13, 0.06, zs * 0.19] });
      k.sph(0.022, 0.022, 0.02, { c: '#ffffff', p: [sx * 0.13 + 0.02, 0.1, zs * 0.22] });
    }
    k.add(new THREE.TorusGeometry(0.08, 0.02, 6, 12, Math.PI), { c: '#2a1a30', p: [0, -0.07, zs * 0.19], r: [0, zs < 0 ? Math.PI : 0, Math.PI] });
  }
  return k.build().main.geos.solid;
}

// ------------------------------------------------------------------ finish arch
function buildFinish() {
  const S = shared();
  const k = new Kit();
  const R = 4.55;
  const rb = ['#ff4a4a', '#ff9a2a', '#ffe23a', '#4ad86a', '#3aa8ff', '#5a6aff', '#b45aff'];
  rb.forEach((c, i) => k.add(new THREE.TorusGeometry(R + 0.75 - i * 0.22, 0.12, 8, 56, Math.PI), { ch: 'glow', c }));
  for (const s of [-1, 1]) {
    for (let y = 0; y < 12; y++) for (let x = 0; x < 2; x++) k.box(0.3, 0.3, 0.6, { c: (x + y) % 2 ? '#1c1c2a' : '#ffffff', p: [s * (R - 0.15) + (x - 0.5) * 0.3, 0.15 + y * 0.3, 0] });
    k.rbox(0.9, 0.2, 0.9, 0.06, { c: '#ff5aa8', p: [s * (R - 0.15), 0.1, 0] });
    k.rbox(0.8, 0.2, 0.8, 0.06, { c: '#ffe23a', p: [s * (R - 0.15), 3.7, 0] });
    // balloons
    const bc = ['#ff4a6a', '#3aa8ff', '#ffe23a', '#4ad86a', '#b45aff'];
    for (let i = 0; i < 5; i++) {
      const bx = s * (R + 0.35) + (i - 2) * 0.28, by = 4.5 + (i % 2) * 0.55 + Math.abs(i - 2) * -0.1;
      k.sph(0.3, 0.36, 0.3, { c: bc[i], p: [bx, by, 0.1 * (i % 3)] });
      k.cyl(0.01, by - 3.8, { c: '#ffffff', p: [(bx + s * (R - 0.15)) / 2, (by + 3.8) / 2 - 0.18, 0], r: [0, 0, Math.atan2(bx - s * (R - 0.15), by - 3.8) * -1] });
    }
    k.cyl(0.05, 1.6, { c: '#e0e0e8', p: [s * (R - 0.15), 4.6, -0.3] });
  }
  // bunting along the arch
  const bcols = ['#ff4a6a', '#ffe23a', '#3aa8ff', '#4ad86a', '#ff9a2a', '#b45aff'];
  for (let i = 0; i < 13; i++) {
    const a = Math.PI * (0.12 + 0.76 * (i / 12));
    k.cone(0.2, 0.36, { four: 1, c: bcols[i % 6], p: [Math.cos(a) * (R - 0.25), Math.sin(a) * (R - 0.25) - 0.25, 0.15], r: [Math.PI, Math.PI / 4, 0], s: [0.22, 0.36, 0.06] });
  }
  const proto = k.build();
  const g = instantiate(proto, false);
  // checkered banner + checkered line on the ground
  const tex = S.textures.checker;
  const ban = new THREE.Mesh(new THREE.BoxGeometry(5.8, 0.8, 0.12), S.mats.checkerGlow);
  ban.geometry.attributes.uv.array.forEach((v, i, a) => { a[i] = i % 2 ? v * 1 : v * 3; });
  ban.position.set(0, 3.55, 0);
  g.add(ban);
  const lineMat = S.mats.checker;
  const line = new THREE.Mesh(new THREE.PlaneGeometry(TRACK_WIDTH, 1.4), lineMat);
  line.geometry.attributes.uv.array.forEach((v, i, a) => { a[i] = i % 2 ? v * 1.4 : v * 2.4; });
  line.rotation.x = -Math.PI / 2; line.position.y = 0.025; line.receiveShadow = true;
  g.add(line);
  tex.needsUpdate = true;
  // waving flags
  const flags = [];
  for (const s of [-1, 1]) {
    const f = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 0.55, 4, 1), S.mats.checker);
    f.geometry.translate(0.45, 0, 0);
    f.geometry.attributes.uv.array.forEach((v, i, a) => { a[i] = i % 2 ? v * 0.6 : v * 0.9; });
    f.material.side = THREE.DoubleSide;
    f.position.set(s * (R - 0.15), 5.1, -0.3);
    f.rotation.y = s < 0 ? 0 : Math.PI;
    g.add(f); flags.push(f);
  }
  g.userData.flags = flags;
  return g;
}

// ------------------------------------------------------------------ the class
export class Entities {
  constructor(scene) {
    this.scene = scene;
    this.root = new THREE.Group();
    this.root.name = 'entities';
    scene.add(this.root);
    shared();
    this.time = 0;
    this.obstacles = []; this.rows = []; this.coins = []; this.fruits = []; this.stars = [];
    this.level = null; this.L = 1000; this.v0 = 10; this.v1 = 14; this.gScale = 1;
    this._pools = new Map();      // key -> free groups
    this._protoCache = new Map(); // theme|key -> proto
    this._activeObs = []; this._activeFr = []; this._activeSt = [];
    this._oHi = 0; this._fHi = 0; this._sHi = 0; this._cLo = 0; this._cHi = 0;
    this._co = 0; this._cc = 0; this._cf = 0; this._cs = 0;
    this._lastD = 0; this._lastCD = 0;
    this._events = [];
    this._evPool = []; for (let i = 0; i < 24; i++) this._evPool.push({ type: '', id: 0, kind: '', fruit: '', color: '', position: null });
    this._vecPool = []; for (let i = 0; i < 32; i++) this._vecPool.push(new THREE.Vector3());
    this._vecI = 0;
    // collectible visuals
    this._coinGeo = coinProto();
    this._coinMesh = null;
    this._fruitGeos = {};
    this._starGeo = starProto();
    this._finish = null;
    this._tmpM = new THREE.Matrix4(); this._tmpQ = new THREE.Quaternion(); this._tmpE = new THREE.Euler(); this._tmpP = new THREE.Vector3(); this._tmpS = new THREE.Vector3(1, 1, 1);
    this._built = false;
  }

  // ================================================================ public API
  get finishDistance() { return this.L; }
  get totals() { return { coins: this.coins.length, fruits: this.fruits.length }; }

  build(level, levelIndex = 0) {
    this.clear();
    this.level = level;
    this.levelIndex = levelIndex;
    this.L = level.length || 800;
    this.v0 = level.speed || 11;
    this.v1 = level.speedMax || this.v0;
    this.gScale = level.gravity || 1;
    this.air = (2 * FOX.jumpVelocity) / (FOX.gravity * this.gScale);
    this.theme = level.theme || level.id || 'default';
    this.family = FAMILY[this.theme] || 'space';
    this.palette = PALETTE[this.theme] || PALETTE.default;
    this._generate(level);
    // instanced coins
    if (this._coinMesh) { this.root.remove(this._coinMesh); this._coinMesh.dispose(); }
    this._coinMesh = new THREE.InstancedMesh(this._coinGeo, shared().mats.coin, Math.max(1, this.coins.length));
    this._coinMesh.frustumCulled = false;
    this._coinMesh.count = 0;
    this._coinMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.root.add(this._coinMesh);
    if (!this._finish) { this._finish = buildFinish(); this.root.add(this._finish); }
    this._finish.visible = false;
    this._built = true;
  }

  clear() {
    for (const o of this._activeObs) this._release(o);
    for (const f of this._activeFr) this._release(f);
    for (const s of this._activeSt) this._release(s);
    this._activeObs.length = 0; this._activeFr.length = 0; this._activeSt.length = 0;
    this.obstacles = []; this.rows = []; this.coins = []; this.fruits = []; this.stars = [];
    this._oHi = this._fHi = this._sHi = this._cLo = this._cHi = 0;
    this._co = this._cc = this._cf = this._cs = 0;
    this._lastD = 0; this._lastCD = 0; this.time = 0;
    this._events.length = 0;
    if (this._coinMesh) this._coinMesh.count = 0;
    if (this._finish) this._finish.visible = false;
    this._built = false;
  }

  smash(id) {
    const o = this._byId ? this._byId[id] : null;
    if (!o || o.smashed) return;
    o.smashed = true; o.hit = true; o.st = 0;
    const side = o.x > 0.3 ? 1 : o.x < -0.3 ? -1 : (Math.random() < 0.5 ? -1 : 1);
    o.svx = side * (3 + Math.random() * 3); o.svy = 6 + Math.random() * 3; o.svd = 7 + Math.random() * 4;
    o.srx = (Math.random() - 0.5) * 12; o.srz = (Math.random() - 0.5) * 12;
    o.ox = 0; o.oy = 0; o.od = 0;
  }

  update(dt, distance) {
    if (!this._built) return;
    this.time += dt;
    const t = this.time;
    if (distance < this._lastD - 0.5) this._rewind();
    this._lastD = distance;
    const tau = this.tauAt(distance);
    const S = shared();

    // ---- obstacles
    const obs = this.obstacles;
    while (this._oHi < obs.length && obs[this._oHi].d - distance < VIEW_AHEAD) {
      const o = obs[this._oHi++];
      if (!o.gone && o.d + o.ext - distance > -VIEW_BEHIND) this._spawn(o, this._activeObs);
    }
    const A = this._activeObs;
    for (let i = A.length - 1; i >= 0; i--) {
      const o = A[i];
      if (o.smashed) {
        o.st += dt;
        o.svy -= 22 * dt;
        o.ox += o.svx * dt; o.oy += o.svy * dt; o.od += o.svd * dt;
      }
      const z = -(o.d + (o.od || 0) - distance);
      if (z - o.ext > VIEW_BEHIND || (o.smashed && o.st > 0.9)) {
        if (o.smashed && o.st > 0.9) o.gone = true;
        this._release(o); A[i] = A[A.length - 1]; A.pop(); continue;
      }
      const g = o.obj;
      let x = o.x;
      if (o.kind === 'mover') x = this.moverX(o, tau);
      g.position.set(x + (o.ox || 0), (o.oy || 0) + bendY(z), z);
      g.rotation.set(bendAngle(z), 0, 0);
      if (o.kind === 'mover') {
        g.rotation.z = Math.cos(o.w * tau + o.ph) * -0.12;  // lean into the motion
        if (!o.tall) g.position.y += Math.abs(Math.sin((o.w * tau + o.ph) * 3)) * 0.05;
      } else if (o.kind === 'gate') {
        const c = this.gateClosed(o, tau);
        const P = g.userData.parts;
        const sx = 0.1 + 0.9 * c;
        P.doorL.scale.x = sx; P.doorR.scale.x = sx;
        const closed = c > 0.47;
        P.lightG.visible = !closed; P.lightR.visible = closed;
        const pulse = 1 + Math.sin(t * 8) * 0.08;
        P.lightG.scale.setScalar(pulse); P.lightR.scale.setScalar(pulse);
      } else if (o.kind === 'spinner') {
        g.userData.parts.rotor.rotation.y = o.w * tau + o.ph;
      }
      if (o.smashed) {
        const s = Math.max(0.01, 1 - o.st / 0.9);
        g.scale.setScalar(s);
        g.rotation.x += o.srx * o.st; g.rotation.z += o.srz * o.st;
      }
    }

    // ---- coins (instanced)
    const C = this.coins, cm = this._coinMesh;
    while (this._cLo < C.length && C[this._cLo].d - distance < -VIEW_BEHIND) this._cLo++;
    if (this._cHi < this._cLo) this._cHi = this._cLo;
    while (this._cHi < C.length && C[this._cHi].d - distance < VIEW_AHEAD) this._cHi++;
    let n = 0;
    const M = this._tmpM, Q = this._tmpQ, E = this._tmpE, P = this._tmpP, SC = this._tmpS;
    SC.set(1, 1, 1);
    for (let i = this._cLo; i < this._cHi; i++) {
      const c = C[i];
      if (c.taken) continue;
      const z = -(c.d - distance);
      P.set(c.x, c.y + bendY(z), z);
      E.set(bendAngle(z), t * 3.2 + c.d * 0.22, 0);
      Q.setFromEuler(E);
      M.compose(P, Q, SC);
      cm.setMatrixAt(n++, M);
    }
    cm.count = n;
    if (n) cm.instanceMatrix.needsUpdate = true;

    // ---- fruits & stars (pooled groups)
    this._updateItems(this.fruits, this._activeFr, '_fHi', distance, t, false);
    this._updateItems(this.stars, this._activeSt, '_sHi', distance, t, true);
    S.mats.raysY.rotation = t * 0.6; S.mats.raysR.rotation = -t * 0.8;
    const pulse = 0.85 + Math.sin(t * 5) * 0.15;
    S.mats.haloY.opacity = pulse; S.mats.haloR.opacity = pulse;

    // ---- finish arch
    const fz = -(this.L - distance);
    const fin = this._finish;
    if (fz > -VIEW_AHEAD - 40 && fz < VIEW_BEHIND + 15) {
      fin.visible = true;
      fin.position.set(0, bendY(fz), fz);
      fin.rotation.x = bendAngle(fz);
      const fl = fin.userData.flags;
      fl[0].rotation.y = Math.sin(t * 3) * 0.35; fl[1].rotation.y = Math.PI + Math.sin(t * 3 + 1) * 0.35;
    } else fin.visible = false;
  }

  collide(fox) {
    const ev = this._events;
    ev.length = 0;
    if (!this._built) return ev;
    const fd = fox.distance, fx = fox.x, fy = fox.y;
    const ftop = fy + (fox.sliding ? FOX.slideHeight : FOX.height);
    if (fd < this._lastCD - 0.5) { this._co = this._cc = this._cf = this._cs = 0; }
    this._lastCD = fd;
    const tau = this.tauAt(fd);
    let ne = 0;

    // obstacles
    const obs = this.obstacles;
    while (this._co < obs.length && obs[this._co].d + obs[this._co].ext + 2 < fd) this._co++;
    for (let i = this._co; i < obs.length; i++) {
      const o = obs[i];
      if (o.d - o.ext - 2 > fd) break;
      if (o.hit || o.smashed || o.gone) continue;
      if (this._hitTest(o, fx, fd, fy, ftop, tau)) {
        o.hit = true;
        const e = this._ev(ne++); e.type = 'hit'; e.id = o.id; e.kind = o.kind; e.position = null; e.fruit = ''; e.color = '';
        ev.push(e);
      }
    }
    // collectibles
    const yLo = fy - PICK_DY, yHi = ftop + PICK_DY;
    const C = this.coins;
    while (this._cc < C.length && C[this._cc].d + 2 < fd) this._cc++;
    for (let i = this._cc; i < C.length; i++) {
      const c = C[i];
      if (c.d - PICK_DD > fd) break;
      if (c.taken || Math.abs(c.d - fd) >= PICK_DD || Math.abs(c.x - fx) >= PICK_DX || c.y < yLo || c.y > yHi) continue;
      c.taken = true;
      const e = this._ev(ne++); e.type = 'coin'; e.id = i; e.kind = 'coin'; e.fruit = ''; e.color = '#ffc61a';
      e.position = this._pos(c.x, c.y, c.d - fd);
      ev.push(e);
    }
    ne = this._pickList(this.fruits, '_cf', fd, fx, yLo, yHi, ne, 'fruit');
    ne = this._pickList(this.stars, '_cs', fd, fx, yLo, yHi, ne, 'star');
    return ev;
  }

  // ================================================================ track clock & dynamic obstacle state
  vAt(d) { return this.v0 + (this.v1 - this.v0) * clamp(d / this.L, 0, 1); }
  tauAt(d) {
    const { v0, v1, L } = this;
    if (d <= 0) return d / v0;
    const dd = Math.min(d, L);
    let t = Math.abs(v1 - v0) < 1e-6 ? dd / v0 : (L / (v1 - v0)) * Math.log(this.vAt(dd) / v0);
    if (d > L) t += (d - L) / v1;
    return t;
  }
  gateClosed(o, tau) {
    const p = (((tau - o.phase) % GATE_P) + GATE_P) % GATE_P;
    if (p < 1.1) return 0;
    if (p < 1.5) return smooth((p - 1.1) / 0.4);
    if (p < 2.6) return 1;
    return 1 - smooth((p - 2.6) / 0.4);
  }
  moverX(o, tau) { return o.cx + o.amp * Math.sin(o.w * tau + o.ph); }

  // ================================================================ internals: collision
  _hitTest(o, fx, fd, fy, ftop, tau) {
    const hd = FOX.halfDepth, hw = FOX.halfWidth;
    switch (o.kind) {
      case 'gate':
        if (this.gateClosed(o, tau) <= 0.47) return false;
        break;
      case 'mover': {
        const x = this.moverX(o, tau);
        return Math.abs(fd - o.d) < hd + o.hd && Math.abs(fx - x) < hw + o.hw && fy < o.y1 && ftop > o.y0;
      }
      case 'spinner': {
        if (Math.abs(fd - o.d) > hd + SPIN_R + SPIN_T || Math.abs(fx - o.x) > hw + SPIN_R + SPIN_T) return false;
        if (Math.abs(fd - o.d) < hd + POST_HW && Math.abs(fx - o.x) < hw + POST_HW && fy < POST_H) return true;
        if (fy >= SPIN_Y1 || ftop <= SPIN_Y0) return false;
        const th = o.w * tau + o.ph, c = Math.cos(th), s = Math.sin(th);
        for (let k = 0; k <= 8; k++) {
          const u = -SPIN_R + (k * SPIN_R) / 4;
          // rotor.rotation.y = th maps local x -> world (cos th, -sin th) in (x, z); z = -(d - distance)
          const bx = o.x + c * u, bd = o.d + s * u;
          if (Math.abs(bx - fx) < hw + SPIN_T && Math.abs(bd - fd) < hd + SPIN_T) return true;
        }
        return false;
      }
      default: break;
    }
    return Math.abs(fd - o.d) < hd + o.hd && Math.abs(fx - o.x) < hw + o.hw && fy < o.y1 && ftop > o.y0;
  }
  _pickList(list, ptr, fd, fx, yLo, yHi, ne, type) {
    let i0 = this[ptr];
    while (i0 < list.length && list[i0].d + 2 < fd) i0++;
    this[ptr] = i0;
    for (let i = i0; i < list.length; i++) {
      const c = list[i];
      if (c.d - PICK_DD > fd) break;
      if (c.taken || Math.abs(c.d - fd) >= PICK_DD || Math.abs(c.x - fx) >= PICK_DX || c.y < yLo - 0.2 || c.y > yHi + 0.2) continue;
      c.taken = true;
      const e = this._ev(ne++);
      e.type = type; e.id = i; e.kind = type;
      if (type === 'fruit') { e.fruit = c.kind; e.color = FRUIT_COLORS[c.kind] || '#ffffff'; } else { e.fruit = ''; e.color = c.color; }
      e.position = this._pos(c.x, c.y, c.d - fd);
      this._events.push(e);
    }
    return ne;
  }
  _ev(i) { while (i >= this._evPool.length) this._evPool.push({ type: '', id: 0, kind: '', fruit: '', color: '', position: null }); return this._evPool[i]; }
  _pos(x, y, ahead) {
    const v = this._vecPool[this._vecI]; this._vecI = (this._vecI + 1) % this._vecPool.length;
    const z = -ahead;
    return v.set(x, y + bendY(z), z);
  }

  // ================================================================ internals: pooling / spawning
  _rewind() {
    for (const o of this._activeObs) this._release(o);
    for (const f of this._activeFr) this._release(f);
    for (const s of this._activeSt) this._release(s);
    this._activeObs.length = 0; this._activeFr.length = 0; this._activeSt.length = 0;
    this._oHi = this._fHi = this._sHi = this._cLo = this._cHi = 0;
  }
  _acquire(key, make) {
    let pool = this._pools.get(key);
    if (!pool) { pool = []; this._pools.set(key, pool); }
    let g = pool.pop();
    if (!g) { g = make(); g.userData.poolKey = key; this.root.add(g); }
    g.visible = true;
    return g;
  }
  _release(rec) {
    const g = rec.obj;
    if (!g) return;
    g.visible = false;
    g.scale.setScalar(1);
    this._pools.get(g.userData.poolKey).push(g);
    rec.obj = null;
  }
  _spawn(o, list) {
    const key = `${this.theme}|${o.skin}`;
    o.obj = this._acquire(key, () => instantiate(this._proto(o.skin), true));
    o.obj.scale.setScalar(1);
    list.push(o);
  }
  _proto(skin) {
    const key = `${this.theme}|${skin}`;
    let p = this._protoCache.get(key);
    if (p) return p;
    const fam = this.family, pal = this.palette;
    const [kind, a, b] = skin.split(':');
    const k = new Kit();
    const pick = (arr) => arr[(+a || 0) % arr.length];
    if (kind === 'low') pick(lowSkins(fam, pal))(k);
    else if (kind === 'log') logSkin(fam, pal, +a)(k);
    else if (kind === 'wall') pick(wallSkins(fam, pal))(k);
    else if (kind === 'high') highSkin(fam, pal, +a)(k);
    else if (kind === 'gate') gateSkin(fam, pal)(k);
    else if (kind === 'mover') moverSkin(fam, pal, a === 'tall')(k);
    else if (kind === 'spinner') spinnerSkin(fam, pal)(k);
    p = k.build();
    this._protoCache.set(key, p);
    return p;
  }
  _updateItems(list, active, hiKey, distance, t, isStar) {
    const S = shared();
    while (this[hiKey] < list.length && list[this[hiKey]].d - distance < VIEW_AHEAD) {
      const it = list[this[hiKey]++];
      if (it.taken || it.d - distance < -VIEW_BEHIND) continue;
      if (isStar) {
        const red = it.color === 'red';
        it.obj = this._acquire(red ? 'starR' : 'starY', () => {
          const g = new THREE.Group();
          const m = new THREE.Mesh(this._starGeo, red ? S.mats.starR : S.mats.starY);
          const halo = new THREE.Sprite(red ? S.mats.haloR : S.mats.haloY); halo.scale.set(2.7, 2.7, 1);
          const rays = new THREE.Sprite(red ? S.mats.raysR : S.mats.raysY); rays.scale.set(3.4, 3.4, 1);
          g.add(rays, halo, m); g.userData.spin = m;
          return g;
        });
      } else {
        it.obj = this._acquire('fruit:' + it.kind, () => {
          const g = new THREE.Group();
          const geo = this._fruitGeos[it.kind] || (this._fruitGeos[it.kind] = fruitProto(it.kind));
          const m = new THREE.Mesh(geo, S.mats.fruit); m.scale.setScalar(1.35);
          const halo = new THREE.Sprite(S.mats.fruitHalo); halo.scale.set(1.5, 1.5, 1); halo.position.z = -0.25;
          g.add(halo, m); g.userData.spin = m;
          return g;
        });
      }
      active.push(it);
    }
    for (let i = active.length - 1; i >= 0; i--) {
      const it = active[i];
      const z = -(it.d - distance);
      if (it.taken || z > VIEW_BEHIND) { this._release(it); active[i] = active[active.length - 1]; active.pop(); continue; }
      const g = it.obj;
      const bob = Math.sin(t * (isStar ? 3.2 : 2.6) + it.d * 0.7) * (isStar ? 0.14 : 0.1);
      g.position.set(it.x, it.y + bob + bendY(z), z);
      g.rotation.x = bendAngle(z);
      const sp = g.userData.spin;
      sp.rotation.y = isStar ? t * 2.4 + it.d : Math.sin(t * 1.8 + it.d) * 0.9;
      if (isStar) sp.rotation.z = Math.sin(t * 2 + it.d) * 0.12;
    }
  }

  // ================================================================ internals: layout generation
  _generate(level) {
    const rng = mulberry32(hashStr(String(level.id || 'level')));
    const R = (a, b) => a + (b - a) * rng();
    const L = this.L;
    const diff = clamp(level.difficulty ?? 0, 0, 1);
    const types = new Set(level.obstacleTypes || ['low', 'wall']);
    const gap = level.obstacleGap || [16, 24];
    const pats = PATTERNS.filter((p) => p.k.every((k) => types.has(k)) && diff >= p.min);
    const lows = lowSkins(this.family, this.palette).length, walls = wallSkins(this.family, this.palette).length;
    let id = 1;
    let d = WARMUP + R(4, 9);
    let prev = null, last = null, last2 = null;
    while (pats.length) {
      let tot = 0;
      for (const p of pats) { let w = Math.max(0, p.w(diff)); if (p === last) w *= 0.25; else if (p === last2) w *= 0.6; p._w = w; tot += w; }
      let r = rng() * tot, pat = pats[pats.length - 1];
      for (const p of pats) { r -= p._w; if (r <= 0) { pat = p; break; } }
      const row = this._makeRow(pat, rng, diff, lows, walls);
      if (prev) { const need = this._minGap(prev, row); if (d - prev.d < need) d = prev.d + need; }
      if (d + row.ext > L - FINISH_CLEAR) break;
      row.d = d; row.index = this.rows.length;
      for (const o of row.obs) {
        o.id = id++; o.d = d; o.row = row.index;
        o.hit = false; o.smashed = false; o.gone = false; o.obj = null;
        if (o.kind === 'gate') {
          const ta = this.tauAt(d);
          o.phase = o.friendly ? ta - 0.55 : ta - 2.05;
        }
        this.obstacles.push(o);
      }
      this.rows.push(row);
      prev = row; last2 = last; last = pat;
      d += R(gap[0], gap[1]);
    }
    this._byId = {};
    for (const o of this.obstacles) this._byId[o.id] = o;
    this._placeCoins(rng, level);
    this._placeFruits(rng, level);
    this._placeStars(rng, level);
    const byD = (a, b) => a.d - b.d;
    this.coins.sort(byD); this.fruits.sort(byD); this.stars.sort(byD);
  }

  _makeRow(pat, rng, diff, lows, walls) {
    let cells = pat.c.split('');
    if (pat.perm) { for (let i = 2; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [cells[i], cells[j]] = [cells[j], cells[i]]; } }
    else if (pat.mir && rng() < 0.5) cells.reverse();
    const obs = [];
    const lanes = cells.map((c) => CELL_ACT[c]);
    let ext = 0.3;
    for (let l = 0; l < 3; l++) {
      const c = cells[l];
      if (c === '.') continue;
      let run = 1;
      while (l + run < 3 && cells[l + run] === c && 'hlMTm'.includes(c)) run++;
      const xa = LANES[l], xb = LANES[l + run - 1], xc = (xa + xb) / 2;
      let o = null;
      switch (c) {
        case 'L': o = { kind: 'low', x: xa, hw: LOW_HW, hd: LOW_HD, y0: 0, y1: LOW_H, skin: `low:${Math.floor(rng() * lows)}` }; break;
        case 'l': o = { kind: 'low', x: xc, hw: (xb - xa) / 2 + 0.95, hd: LOG_HD, y0: 0, y1: LOG_H, skin: `log:${(run * LANE_WIDTH + 0.2).toFixed(1)}` }; break;
        case 'W': o = { kind: 'wall', x: xa, hw: WALL_HW, hd: WALL_HD, y0: 0, y1: 99, skin: `wall:${Math.floor(rng() * walls)}` }; break;
        case 'H': case 'h': o = { kind: 'high', x: xc, hw: (xb - xa) / 2 + 1.0, hd: HIGH_HD, y0: HIGH_Y0, y1: HIGH_Y1, skin: `high:${run}` }; break;
        case 'G': case 'g': o = { kind: 'gate', x: xa, hw: GATE_HW, hd: GATE_HD, y0: 0, y1: 99, friendly: c === 'G', skin: 'gate' }; break;
        case 'M': case 'm': case 'T': {
          const tall = c === 'T';
          const period = 3.3 - 0.9 * diff;
          o = { kind: 'mover', tall, x: xc, cx: xc, amp: (xb - xa) / 2, w: (Math.PI * 2) / period * (rng() < 0.5 ? 1 : -1), ph: rng() * Math.PI * 2,
            hw: MOVER_HW, hd: MOVER_HD, y0: 0, y1: tall ? MOVER_TALL_H : MOVER_LOW_H, skin: tall ? 'mover:tall' : 'mover:low' };
          break;
        }
        case 'S': o = { kind: 'spinner', x: xa, hw: SPIN_R, hd: SPIN_R + SPIN_T, y0: 0, y1: SPIN_Y1, w: (1.7 + diff * 0.9) * (rng() < 0.5 ? 1 : -1), ph: rng() * Math.PI * 2, skin: 'spinner' }; break;
        default: break;
      }
      if (o) { o.ext = o.hd; ext = Math.max(ext, o.hd); obs.push(o); }
      l += run - 1;
    }
    return { cells, lanes, obs, ext, d: 0, pattern: pat.c };
  }

  // minimal center-to-center distance between two rows so every usable lane of `a` can reach
  // a usable lane of `b` in time (lane change speed, jump airtime, slide), with a kid margin.
  _minGap(a, b) {
    const v = this.vAt(a.d + 30);
    const air = this.air;
    let need = 0;
    for (let la = 0; la < 3; la++) {
      const aa = a.lanes[la];
      if (aa === 'block') continue;
      let best = Infinity;
      for (let lb = 0; lb < 3; lb++) {
        const ab = b.lanes[lb];
        if (ab === 'block') continue;
        const lat = (Math.abs(la - lb) * LANE_WIDTH) / FOX.laneChangeSpeed;
        let T = (a.ext + b.ext + 2 * FOX.halfDepth + 0.6) / v + lat;
        let act = 0;
        if (aa === 'jump') act = ab === 'jump' ? air + 0.12 : ab === 'slide' ? air / 2 + 0.35 : 0;
        else if (aa === 'slide') act = ab === 'jump' ? air / 2 + 0.2 : ab === 'slide' ? 0.45 : 0;
        else act = ab === 'jump' ? air / 2 + 0.15 : ab === 'slide' ? 0.35 : 0;
        T = Math.max(T, act) * 1.15 + 0.22;
        best = Math.min(best, T * v);
      }
      need = Math.max(need, best);
    }
    return need;
  }

  // is a point (x, d, y) with radius r clear of every obstacle (using swept ranges for moving ones)?
  _clear(x, d, y, r = 0.45) {
    for (const o of this.obstacles) {
      if (Math.abs(o.d - d) > o.ext + 3) continue;
      if (o.kind === 'gate' && o.friendly) continue; // open on arrival: coins may lead through it
      let hw = o.hw, cx = o.x;
      if (o.kind === 'mover') { cx = o.cx; hw = o.amp + o.hw; }
      const y1 = o.kind === 'high' ? HIGH_Y1 : o.y1, y0 = o.y0;
      if (Math.abs(o.d - d) < o.hd + r && Math.abs(cx - x) < hw + r && y - r < y1 && y + r > y0) return false;
    }
    return true;
  }

  _jumpY(s, v) {
    // height of an optimal jump (apex over the obstacle) at offset s from the obstacle center
    const g = FOX.gravity * this.gScale;
    const t = s / v + this.air / 2;
    if (t <= 0 || t >= this.air) return 0;
    return FOX.jumpVelocity * t - 0.5 * g * t * t;
  }

  _addCoin(x, d, y) {
    if (d < 8 || d > this.L - 2) return false;
    for (let i = this.coins.length - 1; i >= 0 && i > this.coins.length - 40; i--) {
      const c = this.coins[i];
      if (Math.abs(c.d - d) < 1.1 && Math.abs(c.x - x) < 0.9) return false;
    }
    if (!this._clear(x, d, y)) return false;
    this.coins.push({ d, x, y, taken: false });
    return true;
  }

  _placeCoins(rng, level) {
    const rate = level.coinRate ?? 1;
    const pRow = clamp(0.62 * rate, 0.15, 0.95);
    const pZig = clamp(0.4 * rate, 0.1, 0.9);
    // welcome line
    for (let i = 0; i < 8; i++) this._addCoin(LANES[1], 14 + i * 2.6, COIN_Y);
    let prevLane = 1;
    const rows = this.rows;
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const v = this.vAt(row.d);
      // choose the trail lane: sometimes teach the jump/slide, otherwise a free lane near the previous
      const usable = [0, 1, 2].filter((l) => row.lanes[l] !== 'block');
      if (!usable.length) continue;
      const acts = usable.filter((l) => row.lanes[l] === 'jump' || row.lanes[l] === 'slide');
      const frees = usable.filter((l) => row.lanes[l] === 'free' || row.lanes[l] === 'gate');
      let lane;
      if (acts.length && (rng() < 0.5 || !frees.length)) lane = acts[Math.floor(rng() * acts.length)];
      else lane = frees.reduce((b, l) => (Math.abs(l - prevLane) < Math.abs(b - prevLane) ? l : b), frees[0]);
      const act = row.lanes[lane], x = LANES[lane];
      if (rng() < pRow) {
        if (act === 'jump') {
          const n = 7, span = v * this.air * 0.78;
          for (let k = 0; k < n; k++) { const s = -span / 2 + (k * span) / (n - 1); this._addCoin(x, row.d + s, this._jumpY(s, v) + 0.6); }
        } else if (act === 'slide') {
          for (let k = -2; k <= 2; k++) this._addCoin(x, row.d + k * 1.5, 0.38);
        } else {
          const n = 5 + Math.floor(rng() * 4);
          for (let k = 0; k < n; k++) this._addCoin(x, row.d + (k - (n - 1) / 2) * 1.7, COIN_Y);
        }
      }
      // zig-zag between this row and the next
      const next = rows[i + 1];
      if (next && rng() < pZig) {
        const a0 = row.d + row.ext + 2.2, a1 = next.d - next.ext - 2.2;
        const span = a1 - a0;
        if (span > 9) {
          const nUse = [0, 1, 2].filter((l) => next.lanes[l] !== 'block');
          const to = nUse.length ? nUse[Math.floor(rng() * nUse.length)] : lane;
          const minLen = (Math.abs(to - lane) * LANE_WIDTH / FOX.laneChangeSpeed) * this.vAt(next.d) * 1.8;
          const n = clamp(Math.floor(span / 1.8), 5, 8);
          for (let k = 0; k < n; k++) {
            const f = k / (n - 1), dd = a0 + f * span;
            const shift = span > minLen ? smooth(clamp((f - 0.3) / 0.4, 0, 1)) : 0;
            this._addCoin(LANES[lane] + (LANES[to] - LANES[lane]) * shift, dd, COIN_Y);
          }
          prevLane = span > minLen ? to : lane;
        } else prevLane = lane;
      } else prevLane = lane;
    }
  }

  _gapSpots() {
    // mid-points between consecutive rows (and around the warm-up), where every lane is clear
    const spots = [];
    const rows = this.rows;
    for (let i = 0; i + 1 < rows.length; i++) {
      const a = rows[i].d + rows[i].ext, b = rows[i + 1].d - rows[i + 1].ext;
      if (b - a > 5) spots.push((a + b) / 2);
    }
    if (rows.length) { const last = rows[rows.length - 1]; const a = last.d + last.ext + 4; if (a < this.L - 30) spots.push(a); }
    return spots;
  }

  _freeOfItems(x, d) {
    for (const c of this.coins) if (Math.abs(c.d - d) < 1.6 && Math.abs(c.x - x) < 1.0) return false;
    for (const f of this.fruits) if (Math.abs(f.d - d) < 2.0 && Math.abs(f.x - x) < 1.0) return false;
    for (const s of this.stars) if (Math.abs(s.d - d) < 3 && Math.abs(s.x - x) < 1.0) return false;
    return true;
  }

  _placeFruits(rng, level) {
    const kinds = level.fruits && level.fruits.length ? level.fruits : ['apple'];
    const spots = this._gapSpots();
    const n = Math.min(spots.length, 10 + Math.floor(rng() * 9));
    // spread evenly along the run
    for (let i = 0; i < n; i++) {
      const si = Math.floor(((i + 0.5 + (rng() - 0.5) * 0.6) / n) * spots.length);
      const d = spots[clamp(si, 0, spots.length - 1)];
      const order = [0, 1, 2].sort(() => rng() - 0.5);
      for (const l of order) {
        if (this._freeOfItems(LANES[l], d) && this._clear(LANES[l], d, FRUIT_Y)) {
          this.fruits.push({ d, x: LANES[l], y: FRUIT_Y, kind: kinds[Math.floor(rng() * kinds.length)], taken: false, obj: null });
          break;
        }
      }
    }
    // the happy finish: a ground line in the middle + rainbow jump-arcs in the side lanes
    const L = this.L, v = this.vAt(L - 14);
    let fi = 0;
    for (let k = 0; k < 6; k++) this.fruits.push({ d: L - 24 + k * 4, x: LANES[1], y: FRUIT_Y, kind: kinds[fi++ % kinds.length], taken: false, obj: null });
    const span = Math.min(v * this.air * 0.8, 20);
    for (const l of [0, 2]) {
      for (let k = 0; k < 5; k++) {
        const s = -span / 2 + (k * span) / 4;
        this.fruits.push({ d: L - 13 + s, x: LANES[l], y: this._jumpY(s, v) + 0.65, kind: kinds[(fi++ + l) % kinds.length], taken: false, obj: null });
      }
    }
  }

  _placeStars(rng, level) {
    const L = this.L, spots = this._gapSpots();
    if (!spots.length) return;
    const nearestSpot = (d) => { let b = spots[0]; for (const s of spots) if (Math.abs(s - d) < Math.abs(b - d)) b = s; return b; };
    const used = [];
    const put = (color, every) => {
      if (!every || every <= 0) return;
      let d = WARMUP + every * (0.45 + rng() * 0.3);
      while (d < L - 40) {
        const sd = nearestSpot(d);
        if (!used.some((u) => Math.abs(u - sd) < 12)) {
          const order = [1, 0, 2].sort(() => rng() - 0.5);
          for (const l of order) {
            if (this._freeOfItems(LANES[l], sd) && this._clear(LANES[l], sd, STAR_Y, 0.7)) {
              this.stars.push({ d: sd, x: LANES[l], y: STAR_Y, color, taken: false, obj: null });
              used.push(sd);
              break;
            }
          }
        }
        d += every * (0.75 + rng() * 0.5);
      }
    };
    put('yellow', level.starYellowEvery ?? 120);
    put('red', level.starRedEvery ?? 160);
  }
}
