// Asterfox — particle effects: pickup sparkles, dust, dizzy stars, debris, speed lines,
// ghost aura and the rainbow finish fireworks.
//
// API (see ARCHITECTURE.md):
//   const fx = new Effects(scene, camera)
//   fx.burst(position, color, kind)  kind: 'coin'|'fruit'|'star'|'hit'|'dust'|'smash'
//                                    position: Vector3 | {x,y,z} | [x,y,z]
//                                    color: hex number | css string ('#ff0', 'yellow', 'red') | THREE.Color | null
//   fx.setSpeedLines(on)             boost streaks (fade in/out smoothly) + warm sparks at the fox's feet
//   fx.setGhostAura(on)              golden/cyan sparkles around the fox
//   fx.fireworks(on)                 finish celebration (rainbow rockets + confetti); off = stop launching
//   fx.setFoxPosition(x, y)          OPTIONAL, call every frame: aura / dizzy stars / boost sparks follow the fox
//   fx.update(dt, speed)             speed = world scroll speed (units/s); world particles drift +z with it
//   fx.clear()                       kill everything instantly (level change / retry)
//   fx.dispose()
//
// Implementation: two pooled THREE.Points (additive "glow" pool + alpha-blended "solid" pool) with a
// custom ShaderMaterial (per-particle size / rgba / shape / rotation, world-unit sizes with perspective
// attenuation computed from the real drawing-buffer height, so it looks the same at any DPR) and a
// procedurally generated sprite atlas. Speed lines are one GPU-animated mesh. No allocations in update().

import * as THREE from 'three';
import { CAMERA } from './config.js';

// ---------------------------------------------------------------------------------------------
// Sprite atlas (4 x 2 cells), generated procedurally. Channels: R = white-hot core, G = shade, A = shape.
const SH = { GLOW: 0, STAR: 1, HEART: 2, RING: 3, SPARK: 4, CHUNK: 5, PUFF: 6, DROP: 7 };
const CELL = 128, COLS = 4, ROWS = 2;

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };

function sdStar5(x, y, r, rf) {
  const k1x = 0.809016994375, k1y = -0.587785252292, k2x = -k1x, k2y = k1y;
  x = Math.abs(x);
  let d = Math.max(k1x * x + k1y * y, 0); x -= 2 * d * k1x; y -= 2 * d * k1y;
  d = Math.max(k2x * x + k2y * y, 0); x -= 2 * d * k2x; y -= 2 * d * k2y;
  x = Math.abs(x); y -= r;
  const bax = rf * -k1y, bay = rf * k1x - 1;
  const h = Math.min(Math.max((x * bax + y * bay) / (bax * bax + bay * bay), 0), r);
  const dx = x - bax * h, dy = y - bay * h;
  return Math.hypot(dx, dy) * Math.sign(y * bax - x * bay);
}
function sdHeart(x, y) {
  x = Math.abs(x);
  if (y + x > 1) return Math.hypot(x - 0.25, y - 0.75) - Math.SQRT2 / 4;
  const m = 0.5 * Math.max(x + y, 0);
  return Math.sqrt(Math.min(x * x + (y - 1) * (y - 1), (x - m) * (x - m) + (y - m) * (y - m))) * Math.sign(x - y);
}
function sdRoundBox(x, y, bx, by, r) {
  const qx = Math.abs(x) - bx + r, qy = Math.abs(y) - by + r;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}
const AA = 0.025;
const fill = (sd) => clamp01(0.5 - sd / AA);

function shapeAt(cell, x, y, out) { // x,y in [-1,1], y up. out = [core, shade, alpha]
  const d = Math.hypot(x, y);
  let core = 0, shade = 1, a = 0;
  switch (cell) {
    case SH.GLOW: a = Math.pow(clamp01(1 - d), 2.2); core = Math.pow(clamp01(1 - d / 0.4), 2); break;
    case SH.STAR: {
      const sd = sdStar5(x, y + 0.06, 0.74, 0.46) - 0.05; const f = fill(sd);
      const g = 0.5 * Math.exp(-Math.max(sd, 0) * 8) * smooth(1, 0.8, d);
      a = f + (1 - f) * g; core = Math.pow(clamp01(1 - d / 0.3), 1.6); break;
    }
    case SH.HEART: {
      const hx = x * 0.86, hy = (y + 0.62) * 0.86; const sd = sdHeart(hx, hy) / 0.86; const f = fill(sd);
      a = f + (1 - f) * 0.3 * Math.exp(-Math.max(sd, 0) * 12) * smooth(1, 0.85, d);
      shade = 0.72 + 0.28 * clamp01((y + 0.7) / 1.3);
      core = f * smooth(0.2, 0.06, Math.hypot(x + 0.3, y - 0.3)) * 0.95; break;
    }
    case SH.RING: {
      const sd = Math.abs(d - 0.76) - 0.08; const f = fill(sd);
      a = f + (1 - f) * 0.55 * Math.exp(-Math.max(sd, 0) * 9) * smooth(1, 0.86, d); core = f * 0.6; break;
    }
    case SH.SPARK: {
      const ray = (u, v) => Math.exp(-Math.abs(u) * 20) * (1 - smooth(0, 1, Math.abs(v)));
      const r1 = Math.max(ray(x, y), ray(y, x));
      const r2 = 0.45 * Math.max(ray((x + y) * 0.7071, (x - y) * 0.7071 * 1.6), ray((x - y) * 0.7071, (x + y) * 0.7071 * 1.6));
      a = clamp01(Math.max(r1, r2) + 0.75 * Math.exp(-d * d * 9)) * smooth(1, 0.9, d);
      core = Math.exp(-d * d * 30); break;
    }
    case SH.CHUNK: {
      const sd = sdRoundBox(x, y, 0.72, 0.48, 0.14); const f = fill(sd);
      a = f; shade = 0.62 + 0.38 * clamp01((y + 0.48) / 0.96); core = f * 0.45 * smooth(0.2, 0.34, y); break;
    }
    case SH.PUFF: {
      const c = (cx, cy, r) => Math.hypot(x - cx, y - cy) - r;
      const sd = Math.min(c(0, -0.08, 0.5), c(-0.38, 0.06, 0.38), c(0.4, 0.04, 0.38), c(0.06, 0.34, 0.38));
      a = clamp01(0.5 - sd / 0.16) * smooth(1, 0.88, d);
      shade = 0.7 + 0.3 * clamp01(y * 0.8 + 0.5); core = 0.35 * smooth(0.0, 0.5, y) * a; break;
    }
    case SH.DROP: {
      const sd = d - 0.72; const f = fill(sd); a = f;
      shade = 0.7 + 0.3 * clamp01((y + 0.7) / 1.4);
      core = f * smooth(0.24, 0.08, Math.hypot(x + 0.26, y - 0.28)); break;
    }
  }
  out[0] = core; out[1] = shade; out[2] = a;
}

function makeAtlas() {
  const W = CELL * COLS, H = CELL * ROWS;
  const data = new Uint8Array(W * H * 4);
  const o = [0, 0, 0];
  for (let cell = 0; cell < COLS * ROWS; cell++) {
    const cx = (cell % COLS) * CELL, cy = Math.floor(cell / COLS) * CELL;
    for (let j = 0; j < CELL; j++) {
      for (let i = 0; i < CELL; i++) {
        const x = ((i + 0.5) / CELL) * 2 - 1, y = ((j + 0.5) / CELL) * 2 - 1;
        shapeAt(cell, x, y, o);
        const k = ((cy + j) * W + cx + i) * 4; // row 0 = bottom (DataTexture, flipY false)
        data[k] = Math.round(clamp01(o[0]) * 255);
        data[k + 1] = Math.round(clamp01(o[1]) * 255);
        data[k + 2] = 255;
        data[k + 3] = Math.round(clamp01(o[2]) * 255);
      }
    }
  }
  const tex = new THREE.DataTexture(data, W, H, THREE.RGBAFormat);
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

// ---------------------------------------------------------------------------------------------
const POINT_VS = /* glsl */`
uniform float uScale;
uniform float uMaxSize;
attribute float aSize;
attribute vec4 aColor;
attribute vec2 aShape;
varying vec4 vColor;
varying float vShape;
varying vec2 vRot;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  float d = -mv.z;
  gl_PointSize = d < 0.15 ? 0.0 : min(aSize * uScale / d, uMaxSize);
  vColor = aColor;
  vShape = aShape.x;
  vRot = vec2(cos(aShape.y), sin(aShape.y));
}`;
const POINT_FS = /* glsl */`
uniform sampler2D uMap;
uniform float uHot;
uniform float uOcc;
varying vec4 vColor;
varying float vShape;
varying vec2 vRot;
void main() {
  vec2 p = gl_PointCoord - 0.5;
  p.y = -p.y;
  p = vec2(vRot.x * p.x - vRot.y * p.y, vRot.y * p.x + vRot.x * p.y);
  if (abs(p.x) > 0.5 || abs(p.y) > 0.5) discard;
  float s = floor(vShape + 0.5);
  vec2 cell = vec2(mod(s, ${COLS}.0), floor(s / ${COLS}.0));
  vec4 t = texture2D(uMap, (cell + p + 0.5) / vec2(${COLS}.0, ${ROWS}.0));
  float a = t.a * vColor.a;
  if (a < 0.004) discard;
  vec3 c = vColor.rgb * (0.3 + 0.7 * t.g);
  c = mix(c, vec3(1.0), clamp(t.r * uHot, 0.0, 1.0));
  gl_FragColor = vec4(c, 1.0);
  #include <colorspace_fragment>
  // premultiplied: uOcc = 1 -> normal "over", uOcc < 1 -> partly additive glow that still reads on bright skies
  gl_FragColor = vec4(gl_FragColor.rgb * a, a * uOcc);
}`;

const K_NORMAL = 0, K_ROCKET = 1, K_WILLOW = 2, K_ORBIT = 3;

class Pool {
  constructor(max, additive, atlas, hot, occ) {
    this.max = max;
    const F = () => new Float32Array(max);
    this.px = F(); this.py = F(); this.pz = F(); this.vx = F(); this.vy = F(); this.vz = F();
    this.age = F(); this.life = F(); this.s0 = F(); this.s1 = F();
    this.r1 = F(); this.g1 = F(); this.b1 = F(); this.r2 = F(); this.g2 = F(); this.b2 = F();
    this.a0 = F(); this.grav = F(); this.drag = F(); this.drift = F(); this.follow = F();
    this.rot = F(); this.rotV = F(); this.flick = F(); this.flut = F(); this.fadePow = F(); this.grow = F();
    this.acc = F(); this.e1 = F(); this.e2 = F(); this.e3 = F(); this.seed = F();
    this.kind = new Uint8Array(max); this.shape = new Uint8Array(max); this.alive = new Uint8Array(max);
    this.free = new Int32Array(max); this.nFree = max;
    for (let i = 0; i < max; i++) this.free[i] = max - 1 - i;
    this.steal = 0;
    this.count = 0;

    this.aPos = new Float32Array(max * 3);
    this.aSize = new Float32Array(max);
    this.aColor = new Float32Array(max * 4);
    this.aShape = new Float32Array(max * 2);
    const geo = new THREE.BufferGeometry();
    const mk = (arr, n) => { const b = new THREE.BufferAttribute(arr, n); b.setUsage(THREE.DynamicDrawUsage); return b; };
    geo.setAttribute('position', mk(this.aPos, 3));
    geo.setAttribute('aSize', mk(this.aSize, 1));
    geo.setAttribute('aColor', mk(this.aColor, 4));
    geo.setAttribute('aShape', mk(this.aShape, 2));
    geo.setDrawRange(0, 0);
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e4);
    this.geo = geo;
    this.mat = new THREE.ShaderMaterial({
      uniforms: { uMap: { value: atlas }, uScale: { value: 600 }, uMaxSize: { value: 400 }, uHot: { value: hot }, uOcc: { value: occ } },
      vertexShader: POINT_VS, fragmentShader: POINT_FS,
      transparent: true, depthWrite: false, depthTest: true,
      blending: THREE.CustomBlending, blendEquation: THREE.AddEquation,
      blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    });
    this.points = new THREE.Points(geo, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = additive ? 11 : 10;
  }

  // Spawn one particle; returns its index. Extra fields keep sane defaults and can be set after.
  spawn(x, y, z, vx, vy, vz, life, s0, s1, c, a0, shape) {
    let i;
    if (this.nFree > 0) i = this.free[--this.nFree];
    else { // pool full: recycle a slot round-robin, never a rising rocket
      do { i = this.steal; this.steal = (this.steal + 1) % this.max; } while (this.kind[i] === K_ROCKET && Math.random() < 0.98);
    }
    this.alive[i] = 1; this.kind[i] = K_NORMAL; this.shape[i] = shape;
    this.px[i] = x; this.py[i] = y; this.pz[i] = z; this.vx[i] = vx; this.vy[i] = vy; this.vz[i] = vz;
    this.age[i] = 0; this.life[i] = life; this.s0[i] = s0; this.s1[i] = s1;
    this.r1[i] = this.r2[i] = c.r; this.g1[i] = this.g2[i] = c.g; this.b1[i] = this.b2[i] = c.b;
    this.a0[i] = a0; this.grav[i] = 0; this.drag[i] = 0; this.drift[i] = 0; this.follow[i] = 0;
    this.rot[i] = Math.random() * 6.283; this.rotV[i] = 0; this.flick[i] = 0; this.flut[i] = 0;
    this.fadePow[i] = 1; this.grow[i] = 0.05; this.acc[i] = 0; this.seed[i] = Math.random() * 100;
    return i;
  }
  endColor(i, c) { this.r2[i] = c.r; this.g2[i] = c.g; this.b2[i] = c.b; }
  kill(i) { if (this.alive[i]) { this.alive[i] = 0; this.free[this.nFree++] = i; } }
  clear() {
    this.alive.fill(0); this.nFree = this.max;
    for (let i = 0; i < this.max; i++) this.free[i] = this.max - 1 - i;
    this.geo.setDrawRange(0, 0); this.count = 0;
  }
}

// ---------------------------------------------------------------------------------------------
// Speed lines: N quads animated entirely on the GPU.
const SL_N = 110, SL_RANGE = 52, SL_FAR = -44;
const SPEED_VS = /* glsl */`
uniform float uScroll;
uniform vec2 uCenter;
attribute vec4 aP;   // x, y, phase, length
attribute vec4 aE;   // width, speedMul, colorMix, tangentAngle
varying vec2 vUV;
varying float vA;
varying vec3 vC;
void main() {
  float z = ${SL_FAR.toFixed(1)} + mod(aP.z * ${SL_RANGE.toFixed(1)} + uScroll * aE.y, ${SL_RANGE.toFixed(1)});
  vec2 tng = vec2(cos(aE.w), sin(aE.w));
  float u = position.x, v = position.y;
  vec3 pos = vec3(uCenter + aP.xy + tng * v * aE.x, z - u * aP.w);
  float zn = (z - ${SL_FAR.toFixed(1)}) / ${SL_RANGE.toFixed(1)};
  vA = smoothstep(0.05, 0.45, zn) * (1.0 - smoothstep(0.86, 1.0, zn));
  vUV = vec2(u, v);
  vC = mix(vec3(1.0, 0.05, 0.01), vec3(1.0, 0.36, 0.0), aE.z);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
}`;
const SPEED_FS = /* glsl */`
uniform float uOpacity;
varying vec2 vUV;
varying float vA;
varying vec3 vC;
void main() {
  float head = 1.0 - vUV.x;
  float across = 1.0 - vUV.y * vUV.y;
  float a = min(1.0, 1.25 * pow(head, 1.4) * across) * vA * uOpacity;
  if (a < 0.003) discard;
  vec3 c = mix(vC, vec3(1.0, 0.9, 0.7), pow(head, 8.0) * across * across);
  gl_FragColor = vec4(c, 1.0);
  #include <colorspace_fragment>
  gl_FragColor = vec4(gl_FragColor.rgb * a, a);
}`;

function makeSpeedLines() {
  const pos = new Float32Array(SL_N * 4 * 3), aP = new Float32Array(SL_N * 4 * 4), aE = new Float32Array(SL_N * 4 * 4);
  const idx = [];
  for (let n = 0; n < SL_N; n++) {
    const th = Math.random() * Math.PI * 2, r = 1.9 + Math.pow(Math.random(), 0.7) * 5.5;
    let x = Math.cos(th) * r * 1.35, y = 1.5 + Math.sin(th) * r * 0.85, ta = th + Math.PI / 2;
    if (y < 0.15) { y = 0.12 + Math.random() * 0.25; if (Math.abs(x) < 1.6) x = Math.sign(x || 1) * (1.6 + Math.random() * 2); ta = 0; }
    if (Math.abs(x) < 1.1 && y < 2.3) y = 2.3 + Math.random();
    const P = [x, y, Math.random(), 2.5 + Math.random() * 4.5];
    const E = [0.06 + Math.random() * 0.07, [0.75, 1, 1.25, 1.5][n % 4], Math.random(), ta];
    const corners = [[0, -1], [0, 1], [1, 1], [1, -1]];
    for (let c = 0; c < 4; c++) {
      const v = n * 4 + c;
      pos[v * 3] = corners[c][0]; pos[v * 3 + 1] = corners[c][1]; pos[v * 3 + 2] = 0;
      for (let k = 0; k < 4; k++) { aP[v * 4 + k] = P[k]; aE[v * 4 + k] = E[k]; }
    }
    const b = n * 4; idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aP', new THREE.BufferAttribute(aP, 4));
  geo.setAttribute('aE', new THREE.BufferAttribute(aE, 4));
  geo.setIndex(idx);
  const mat = new THREE.ShaderMaterial({
    uniforms: { uScroll: { value: 0 }, uOpacity: { value: 0 }, uCenter: { value: new THREE.Vector2() } },
    vertexShader: SPEED_VS, fragmentShader: SPEED_FS,
    transparent: true, depthWrite: false, depthTest: true, side: THREE.DoubleSide,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 12;
  mesh.visible = false;
  return mesh;
}

// ---------------------------------------------------------------------------------------------
const hex = (h) => new THREE.Color(h);
const RAINBOW = ['#ff3b4a', '#ff8a1f', '#ffe03a', '#4fe85a', '#30d0ff', '#4f6bff', '#b85aff', '#ff5ad2'].map(hex);
const DEFAULTS = {
  coin: hex('#ffd23f'), fruit: hex('#ff4f7a'), star: hex('#ffe14d'),
  hit: hex('#ffe14d'), dust: hex('#fff6ea'), smash: hex('#ffb35c'),
};
const NAMED = { yellow: hex('#ffd83a'), red: hex('#ff4436'), gold: hex('#ffd23f') };
const WHITE = hex('#ffffff'), WARM = hex('#ffb347'), GOLD = hex('#ffd54a'), CYAN = hex('#6ff3ff'),
  PINK = hex('#ff4d8d'), PINK2 = hex('#ff86b4'), EMBER = hex('#ff7a2a'), HOTW = hex('#fff2c8');

const rnd = (a, b) => a + Math.random() * (b - a);

export class Effects {
  constructor(scene, camera) {
    this.scene = scene;
    this.camera = camera;
    this.atlas = makeAtlas();
    this.glow = new Pool(2400, true, this.atlas, 0.55, 0.68);   // additive sparkles / fireworks
    this.solid = new Pool(600, false, this.atlas, 0.55, 1.0);  // dust, debris, confetti, hearts, drops
    this.speed = makeSpeedLines();
    this.group = new THREE.Group();
    this.group.name = 'effects';
    this.group.add(this.solid.points, this.glow.points, this.speed);
    scene.add(this.group);

    // World-unit point sizes: pixels = size * uScale / depth, uScale = bufferHeight / (2 tan(fov/2)).
    const setScale = (renderer, sc, cam) => {
      const h = renderer.getContext().drawingBufferHeight || 800;
      const fov = cam && cam.isPerspectiveCamera ? cam.fov : CAMERA.fov;
      const s = h / (2 * Math.tan(THREE.MathUtils.degToRad(fov) * 0.5));
      this.glow.mat.uniforms.uScale.value = s; this.solid.mat.uniforms.uScale.value = s;
      const mx = Math.min(h * 0.45, 480);
      this.glow.mat.uniforms.uMaxSize.value = mx; this.solid.mat.uniforms.uMaxSize.value = mx;
    };
    this.glow.points.onBeforeRender = setScale;
    this.solid.points.onBeforeRender = setScale;

    this._c = new THREE.Color(); this._c2 = new THREE.Color(); this._p = new THREE.Vector3();
    this.foxX = 0; this.foxY = 0; this._lastFoxX = 0; this._lastFoxY = 0;
    this.speedOn = false; this.speedOpacity = 0; this.speedScroll = 0; this.sparkAcc = 0;
    this.ghostOn = false; this.ghostAcc = 0; this.ghostHaloAcc = 0;
    this.fwOn = false; this.fwTimer = 0; this.confettiAcc = 0;
  }

  /** Optional: call every frame with the fox's x (lane position) and y (jump height). */
  setFoxPosition(x, y) { this.foxX = x || 0; this.foxY = y || 0; }

  _color(color, kind) {
    const c = this._c;
    if (color == null || color === '') return c.copy(DEFAULTS[kind] || WHITE);
    if (color.isColor) return c.copy(color);
    if (typeof color === 'string' && NAMED[color.toLowerCase()]) return c.copy(NAMED[color.toLowerCase()]);
    try { c.set(color); } catch (e) { c.copy(DEFAULTS[kind] || WHITE); }
    return c;
  }
  _pos(p) {
    const v = this._p;
    if (!p) return v.set(this.foxX, this.foxY + 0.7, 0);
    if (Array.isArray(p)) return v.set(p[0] || 0, p[1] || 0, p[2] || 0);
    return v.set(p.x || 0, p.y || 0, p.z || 0);
  }

  burst(position, color, kind = 'coin') {
    const c = this._color(color, kind);
    const p = this._pos(position);
    switch (kind) {
      case 'coin': return this._coin(p.x, p.y, p.z, c);
      case 'fruit': return this._fruit(p.x, p.y, p.z, c);
      case 'star': return this._star(p.x, p.y, p.z, c);
      case 'hit': return this._hit(p.x, p.y, p.z, c);
      case 'dust': return this._dust(p.x, p.y, p.z, c, color != null);
      case 'smash': return this._smash(p.x, p.y, p.z, c);
      default: return this._coin(p.x, p.y, p.z, c);
    }
  }

  // Pickup bursts are nudged toward the camera so they pop in front of the fox, not inside it.
  _coin(x, y, z, c) {
    const G = this.glow; z += 0.6; y += 0.1;
    let i = G.spawn(x, y, z, 0, 0, 0, 0.2, 1.3, 0.4, this._c2.copy(c).lerp(WHITE, 0.3), 0.9, SH.GLOW);
    G.fadePow[i] = 2; G.drift[i] = 0.1; G.follow[i] = 0.6;
    i = G.spawn(x, y, z, 0, 0, 0, 0.32, 0.4, 2.0, c, 0.95, SH.RING); G.fadePow[i] = 1.5; G.follow[i] = 0.6; G.grow[i] = 0.001;
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * Math.PI * 2 + rnd(-0.15, 0.15), sp = rnd(2.5, 4.8);
      i = G.spawn(x, y, z, Math.cos(a) * sp, Math.sin(a) * sp + 0.8, rnd(-0.6, 0.6), rnd(0.45, 0.75),
        rnd(0.42, 0.62), 0.04, k % 4 ? c : WHITE, 1, k % 2 ? SH.SPARK : SH.STAR);
      G.drag[i] = 4; G.grav[i] = -1.2; G.drift[i] = 0.2; G.follow[i] = 0.6; G.rotV[i] = rnd(-5, 5); G.flick[i] = 0.3; G.fadePow[i] = 0.7;
    }
  }

  _fruit(x, y, z, c) {
    const G = this.glow, S = this.solid; z += 0.6; y += 0.1;
    let i = G.spawn(x, y, z, 0, 0, 0, 0.34, 0.4, 2.2, c, 0.9, SH.RING); G.fadePow[i] = 1.5; G.follow[i] = 0.6; G.grow[i] = 0.001;
    i = G.spawn(x, y, z, 0, 0, 0, 0.2, 1.4, 0.5, this._c2.copy(c).lerp(WHITE, 0.4), 0.8, SH.GLOW); G.fadePow[i] = 2; G.follow[i] = 0.6;
    for (let k = 0; k < 8; k++) {
      const a = Math.random() * Math.PI * 2, sp = rnd(2, 4);
      i = G.spawn(x, y, z, Math.cos(a) * sp, Math.sin(a) * sp + 1, rnd(-0.5, 0.5), rnd(0.4, 0.6), rnd(0.3, 0.45), 0.02, WHITE, 1, SH.SPARK);
      G.drag[i] = 4; G.follow[i] = 0.6; G.drift[i] = 0.2;
    }
    for (let k = 0; k < 18; k++) { // confetti
      const a = Math.random() * Math.PI * 2, sp = rnd(1.8, 3.6);
      const col = k % 3 === 0 ? c : RAINBOW[(Math.random() * 8) | 0];
      i = S.spawn(x, y, z, Math.cos(a) * sp, rnd(3, 5.5), Math.sin(a) * sp * 0.6, rnd(0.8, 1.2), rnd(0.16, 0.22), 0.14, col, 1, SH.CHUNK);
      S.grav[i] = 9; S.drag[i] = 1.6; S.rotV[i] = rnd(-9, 9); S.flut[i] = rnd(8, 14); S.drift[i] = 0.35; S.follow[i] = 0.4; S.fadePow[i] = 0.6;
    }
    for (let k = 0; k < 12; k++) { // juice drops
      const a = Math.random() * Math.PI * 2, sp = rnd(3, 5.5);
      i = S.spawn(x, y, z, Math.cos(a) * sp, Math.sin(a) * sp + 2, rnd(-1, 1), rnd(0.45, 0.65), rnd(0.15, 0.22), 0.06, c, 1, SH.DROP);
      S.grav[i] = 12; S.drag[i] = 1.2; S.drift[i] = 0.35; S.follow[i] = 0.4; S.rot[i] = 0;
    }
    for (let k = 0; k < 4; k++) { // floating hearts
      i = S.spawn(x + rnd(-0.6, 0.6), y + rnd(0, 0.3), z + 0.1, rnd(-0.5, 0.5), rnd(1.6, 2.4), 0, rnd(1.0, 1.3), 0.3, 0.42,
        k % 2 ? PINK : PINK2, 1, SH.HEART);
      S.grav[i] = -0.4; S.drag[i] = 1.5; S.rot[i] = rnd(-0.3, 0.3); S.rotV[i] = rnd(-0.6, 0.6); S.fadePow[i] = 2.2; S.follow[i] = 0.7; S.grow[i] = 0.12;
    }
  }

  _star(x, y, z, c) {
    const G = this.glow; z += 0.7; y += 0.1;
    let i = G.spawn(x, y, z, 0, 0, 0, 0.3, 3.4, 1.0, this._c2.copy(c).lerp(WHITE, 0.5), 1, SH.GLOW); G.fadePow[i] = 2; G.follow[i] = 0.7;
    i = G.spawn(x, y, z, 0, 0, 0, 0.42, 0.5, 3.6, c, 1, SH.RING); G.fadePow[i] = 1.4; G.follow[i] = 0.7; G.grow[i] = 0.001;
    i = G.spawn(x, y, z, 0, 0, 0, 0.6, 0.3, 2.6, WHITE, 0.7, SH.RING); G.fadePow[i] = 1.6; G.follow[i] = 0.7; G.grow[i] = 0.001;
    for (let k = 0; k < 14; k++) { // big radiating stars
      const a = (k / 14) * Math.PI * 2, sp = rnd(6, 8.5);
      i = G.spawn(x, y, z, Math.cos(a) * sp, Math.sin(a) * sp, rnd(-1, 1), rnd(0.7, 0.95), rnd(0.75, 0.95), 0.15, c, 1, SH.STAR);
      G.drag[i] = 3.2; G.rot[i] = rnd(-0.4, 0.4); G.rotV[i] = rnd(-3, 3); G.follow[i] = 0.5; G.drift[i] = 0.15; G.fadePow[i] = 1.3;
      this._c2.copy(c).lerp(WARM, 0.5); G.endColor(i, this._c2);
    }
    for (let k = 0; k < 30; k++) {
      const a = Math.random() * Math.PI * 2, sp = rnd(2, 7);
      i = G.spawn(x, y, z, Math.cos(a) * sp, Math.sin(a) * sp + 1, rnd(-2, 2), rnd(0.5, 1.0), rnd(0.25, 0.45), 0.02,
        k % 2 ? WHITE : c, 1, k % 3 ? SH.SPARK : SH.GLOW);
      G.drag[i] = 3; G.grav[i] = 2; G.flick[i] = 0.7; G.follow[i] = 0.5; G.drift[i] = 0.2;
    }
  }

  _puffs(x, y, z, c, n, spread, up, sizeA, sizeB, life, alpha) {
    const S = this.solid;
    for (let k = 0; k < n; k++) {
      const a = (k / n) * Math.PI * 2 + rnd(-0.3, 0.3), sp = rnd(0.6, 1) * spread;
      const i = S.spawn(x + Math.cos(a) * 0.15, y + rnd(0, 0.1), z + Math.sin(a) * 0.15, Math.cos(a) * sp, rnd(0.3, 1) * up, Math.sin(a) * sp * 0.7,
        rnd(0.8, 1.2) * life, rnd(0.8, 1) * sizeA, rnd(0.9, 1.1) * sizeB, c, alpha, SH.PUFF);
      S.drag[i] = 3.5; S.grav[i] = -0.4; S.drift[i] = 1; S.rotV[i] = rnd(-1.5, 1.5); S.fadePow[i] = 1.4; S.grow[i] = 0.08;
    }
  }

  _hit(x, y, z, c) {
    const G = this.glow;
    this._puffs(x, Math.max(0.1, y - 0.3), z, this._c2.set('#f4ead9'), 12, 3.2, 1.6, 0.45, 1.1, 0.75, 0.9);
    let i = G.spawn(x, y + 0.3, z + 0.5, 0, 0, 0, 0.22, 2.2, 0.8, WHITE, 0.8, SH.GLOW); G.fadePow[i] = 2; G.drift[i] = 1;
    for (let k = 0; k < 8; k++) { // stars popping out
      const a = Math.PI * (0.15 + 0.7 * (k / 7)), sp = rnd(3.5, 5);
      i = G.spawn(x, y + 0.4, z + 0.4, Math.cos(a) * sp, Math.sin(a) * sp, rnd(-0.5, 0.5), rnd(0.5, 0.7), 0.42, 0.1, c, 1, SH.STAR);
      G.drag[i] = 3; G.grav[i] = 4; G.rotV[i] = rnd(-6, 6); G.drift[i] = 0.6;
    }
    for (let k = 0; k < 5; k++) { // dizzy stars circling the fox's head
      i = G.spawn(0, 0, 0, 0, 0, 0, 1.25, 0.38, 0.32, k % 2 ? c : WHITE, 1, SH.STAR);
      G.kind[i] = K_ORBIT; G.e1[i] = (k / 5) * Math.PI * 2; G.e2[i] = 7.5; G.e3[i] = 0.55; G.rotV[i] = 4; G.fadePow[i] = 0.7; G.grow[i] = 0.15;
    }
  }

  _dust(x, y, z, c, custom) {
    if (!custom) c = this._c2.copy(DEFAULTS.dust);
    this._puffs(x, y + 0.1, z + 0.15, c, 12, 3.0, 0.8, 0.42, 1.0, 0.6, 0.9);
  }

  _smash(x, y, z, c) {
    const G = this.glow, S = this.solid;
    let i = G.spawn(x, y, z + 0.4, 0, 0, 0, 0.25, 2.8, 1.0, WHITE, 0.9, SH.GLOW); G.fadePow[i] = 2; G.drift[i] = 1;
    i = G.spawn(x, y, z + 0.4, 0, 0, 0, 0.35, 0.6, 3.4, HOTW, 0.9, SH.RING); G.fadePow[i] = 1.5; G.drift[i] = 1; G.grow[i] = 0.001;
    for (let k = 0; k < 18; k++) { // debris chunks
      const a = Math.random() * Math.PI * 2, sp = rnd(2.5, 6);
      this._c2.copy(c).multiplyScalar(rnd(0.75, 1.15));
      i = S.spawn(x + rnd(-0.3, 0.3), y + rnd(-0.2, 0.3), z, Math.cos(a) * sp, rnd(3, 8), Math.sin(a) * sp * 0.5 - rnd(1, 4), rnd(0.8, 1.1),
        rnd(0.22, 0.42), 0.18, this._c2, 1, SH.CHUNK);
      S.grav[i] = 20; S.drag[i] = 0.6; S.rotV[i] = rnd(-12, 12); S.drift[i] = 1; S.fadePow[i] = 0.5;
    }
    this._puffs(x, y - 0.2, z, this._c2.set('#f1e8ff'), 7, 2.8, 1.2, 0.5, 1.2, 0.6, 0.7);
    for (let k = 0; k < 16; k++) {
      const a = Math.random() * Math.PI * 2, sp = rnd(3, 7);
      i = G.spawn(x, y, z + 0.3, Math.cos(a) * sp, Math.sin(a) * sp + 1.5, rnd(-1, 1), rnd(0.35, 0.6), rnd(0.3, 0.5), 0.02,
        k % 2 ? WHITE : GOLD, 1, k % 2 ? SH.SPARK : SH.STAR);
      G.drag[i] = 3.5; G.grav[i] = 3; G.drift[i] = 0.9; G.rotV[i] = rnd(-5, 5);
    }
  }

  setSpeedLines(on) { this.speedOn = !!on; }
  setGhostAura(on) { this.ghostOn = !!on; }
  fireworks(on) {
    on = !!on;
    if (on && !this.fwOn) this.fwTimer = 0.05;
    this.fwOn = on;
  }

  // --- fireworks -------------------------------------------------------------------------------
  _launch() {
    const G = this.glow;
    const z = -15 - 35 * Math.pow(Math.random(), 1.4), x = rnd(-12, 12) * (0.75 + 0.25 * (-z / 50));
    const yMax = Math.min(18, 5 + 0.3 * -z);
    const yb = rnd(Math.min(8, yMax - 1), yMax);
    const y0 = -0.0016 * z * z - 1.5;          // rise from just below the bending stage horizon
    const g = 9, vy = Math.sqrt(2 * g * (yb - y0));
    const i = G.spawn(x, y0, z, rnd(-0.6, 0.6), vy, rnd(-0.3, 0.3), vy / g, 0.9, 0.6, HOTW, 1, SH.GLOW);
    G.kind[i] = K_ROCKET; G.grav[i] = g; G.grow[i] = 0.001;
    const r = Math.random();
    G.e1[i] = r < 0.3 ? 0 : r < 0.5 ? 1 : r < 0.66 ? 2 : r < 0.83 ? 3 : 4; // 0 rainbow willow,1 rainbow ball,2 sphere,3 ring,4 heart
    G.e2[i] = (Math.random() * 8) | 0;
  }

  _explode(x, y, z, type, hue) {
    const G = this.glow, c = this._c, c2 = this._c2;
    c.copy(RAINBOW[hue]);
    let i = G.spawn(x, y, z, 0, 0, 0, 0.2, 6, 2.5, c2.copy(c).lerp(WHITE, 0.5), 0.6, SH.GLOW); G.fadePow[i] = 2; G.grow[i] = 0.001;
    const sp0 = rnd(14, 18);
    if (type === 0 || type === 1 || type === 2) {
      const n = type === 0 ? 46 : 84;
      for (let k = 0; k < n; k++) {
        const u = Math.random() * 2 - 1, ph = Math.random() * Math.PI * 2, s = Math.sqrt(1 - u * u);
        const dx = s * Math.cos(ph), dy = u, dz = s * Math.sin(ph);
        const sp = sp0 * (type === 0 ? rnd(0.75, 1) : rnd(0.9, 1));
        if (type === 2) c.copy(RAINBOW[k % 3 ? hue : (hue + 4) % 8]);
        else c.setHSL(ph / (Math.PI * 2), 1, 0.58);
        i = G.spawn(x, y, z, dx * sp, dy * sp, dz * sp, type === 0 ? rnd(2.2, 2.8) : rnd(1.5, 2.1),
          type === 0 ? 1.4 : 1.8, 0.4, c, 1, k % 4 === 0 ? SH.SPARK : SH.GLOW);
        G.drag[i] = type === 0 ? 2.0 : 1.7; G.grav[i] = type === 0 ? 3.2 : 3.6; G.flick[i] = k % 3 === 0 ? 0.6 : 0; G.fadePow[i] = 1.2;
        if (type === 0) { G.kind[i] = K_WILLOW; G.e1[i] = c.r; G.e2[i] = c.g; G.e3[i] = c.b; }
        c2.copy(c).lerp(EMBER, 0.45); G.endColor(i, c2);
      }
    } else if (type === 3) { // ring + inner sparkle sphere
      const nx = rnd(-0.5, 0.5), ny = rnd(0.2, 0.9), nz = 1, nl = Math.hypot(nx, ny, nz);
      const Nx = nx / nl, Ny = ny / nl, Nz = nz / nl;
      let ux = Ny * 0 - Nz * 1, uy = 0, uz = Nx * 1; // cross(N, up=(0,1,0)) = (-Nz, 0, Nx)
      const ul = Math.hypot(ux, uy, uz); ux /= ul; uz /= ul;
      const wx = Ny * uz - Nz * uy, wy = Nz * ux - Nx * uz, wz = Nx * uy - Ny * ux;
      const c3 = RAINBOW[(hue + 3) % 8];
      for (let k = 0; k < 64; k++) {
        const a = (k / 64) * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a), sp = sp0 * 1.05;
        i = G.spawn(x, y, z, (ux * ca + wx * sa) * sp, (uy * ca + wy * sa) * sp, (uz * ca + wz * sa) * sp, rnd(1.6, 2.0), 1.7, 0.4,
          RAINBOW[hue], 1, SH.GLOW);
        G.drag[i] = 1.7; G.grav[i] = 2.5; G.fadePow[i] = 1.2; c2.copy(RAINBOW[hue]).lerp(EMBER, 0.4); G.endColor(i, c2);
      }
      for (let k = 0; k < 30; k++) {
        const u = Math.random() * 2 - 1, ph = Math.random() * Math.PI * 2, s = Math.sqrt(1 - u * u), sp = sp0 * rnd(0.25, 0.45);
        i = G.spawn(x, y, z, s * Math.cos(ph) * sp, u * sp, s * Math.sin(ph) * sp, rnd(1.2, 1.6), 1.1, 0.15, c3, 1, SH.SPARK);
        G.drag[i] = 1.8; G.grav[i] = 2.5; G.flick[i] = 0.8;
      }
    } else { // heart
      const sc = sp0 / 15.5;
      for (let k = 0; k < 80; k++) {
        const t = (k / 80) * Math.PI * 2, s = Math.sin(t);
        const hx = 16 * s * s * s, hy = 13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t);
        i = G.spawn(x, y, z, hx * sc, hy * sc + 1, rnd(-0.3, 0.3), rnd(1.6, 2.0), 1.7, 0.4, k % 2 ? PINK : RAINBOW[0], 1, SH.GLOW);
        G.drag[i] = 1.6; G.grav[i] = 1.4; G.fadePow[i] = 1.1; G.flick[i] = k % 4 === 0 ? 0.6 : 0;
      }
      for (let k = 0; k < 6; k++) {
        i = this.solid.spawn(x + rnd(-1, 1), y + rnd(-0.5, 0.5), z + 1, rnd(-2, 2), rnd(-1, 2), 0, rnd(1.6, 2.2), 0.9, 1.1, PINK2, 0.9, SH.HEART);
        this.solid.drag[i] = 1.5; this.solid.grav[i] = 0.6; this.solid.rot[i] = rnd(-0.3, 0.3); this.solid.fadePow[i] = 1.6;
      }
    }
  }

  // --- per-frame -------------------------------------------------------------------------------
  update(dt, speed = 0) {
    if (!(dt > 0)) return;
    if (dt > 0.1) dt = 0.1;
    speed = speed || 0;
    const fdx = this.foxX - this._lastFoxX, fdy = this.foxY - this._lastFoxY;
    this._lastFoxX = this.foxX; this._lastFoxY = this.foxY;
    const G = this.glow, S = this.solid;

    // speed lines
    const k = 1 - Math.exp(-dt * (this.speedOn ? 6 : 3.5));
    this.speedOpacity += ((this.speedOn ? 1 : 0) - this.speedOpacity) * k;
    if (!this.speedOn && this.speedOpacity < 0.004) this.speedOpacity = 0;
    const su = this.speed.material.uniforms;
    su.uOpacity.value = this.speedOpacity;
    this.speed.visible = this.speedOpacity > 0;
    if (this.speed.visible) {
      this.speedScroll = (this.speedScroll + dt * (45 + speed * 1.5)) % (SL_RANGE * 4);
      su.uScroll.value = this.speedScroll;
      su.uCenter.value.set(this.foxX * 0.7, this.foxY * 0.5);
    }
    if (this.speedOn) { // warm sparks kicked up behind the fox
      this.sparkAcc += dt * 34;
      while (this.sparkAcc >= 1) {
        this.sparkAcc -= 1;
        const i = G.spawn(this.foxX + rnd(-0.35, 0.35), this.foxY + rnd(0.05, 0.3), rnd(0.1, 0.5), rnd(-1.2, 1.2), rnd(1, 3), rnd(1, 3),
          rnd(0.3, 0.5), rnd(0.28, 0.42), 0.04, Math.random() < 0.5 ? WARM : GOLD, 1, SH.SPARK);
        G.grav[i] = 6; G.drag[i] = 1; G.drift[i] = 1;
      }
    } else this.sparkAcc = 0;

    // ghost aura
    if (this.ghostOn) {
      this.ghostAcc += dt * 55;
      while (this.ghostAcc >= 1) {
        this.ghostAcc -= 1;
        const u = Math.random() * 2 - 1, ph = Math.random() * Math.PI * 2, s = Math.sqrt(1 - u * u), r = 0.9 * Math.cbrt(rnd(0.25, 1));
        const ox = s * Math.cos(ph) * r, oy = u * r, oz = s * Math.sin(ph) * r;
        const m = Math.random();
        const i = G.spawn(this.foxX + ox, this.foxY + 0.7 + oy, oz, -oz * 0.8, rnd(0.3, 0.9), ox * 0.8, rnd(0.7, 1.1),
          rnd(0.26, 0.44), 0.03, m < 0.45 ? GOLD : m < 0.9 ? CYAN : WHITE, 1, m < 0.6 ? SH.SPARK : SH.STAR);
        G.follow[i] = 1; G.flick[i] = 0.7; G.rotV[i] = rnd(-2, 2); G.grow[i] = 0.2;
      }
      this.ghostHaloAcc += dt * 7;
      while (this.ghostHaloAcc >= 1) {
        this.ghostHaloAcc -= 1;
        const i = G.spawn(this.foxX + rnd(-0.2, 0.2), this.foxY + 0.7 + rnd(-0.2, 0.2), rnd(-0.1, 0.3), 0, 0.2, 0, 0.9, 1.8, 2.6,
          Math.random() < 0.5 ? CYAN : GOLD, 0.22, SH.GLOW);
        G.follow[i] = 1; G.grow[i] = 0.3; G.fadePow[i] = 1.5;
      }
    } else { this.ghostAcc = 0; this.ghostHaloAcc = 0; }

    // fireworks
    if (this.fwOn) {
      this.fwTimer -= dt;
      while (this.fwTimer <= 0) { this._launch(); this.fwTimer += Math.random() < 0.25 ? 0.15 : rnd(0.35, 0.65); }
      this.confettiAcc += dt * 34;
      while (this.confettiAcc >= 1) {
        this.confettiAcc -= 1;
        const i = S.spawn(this.foxX * 0.5 + rnd(-5, 5), rnd(6.2, 7), rnd(0, 4), rnd(-0.5, 0.5), rnd(-1.6, -0.8), 0, 4.2, 0.12, 0.12,
          RAINBOW[(Math.random() * 8) | 0], 1, SH.CHUNK);
        S.grav[i] = 1; S.drag[i] = 1.2; S.rotV[i] = rnd(-6, 6); S.flut[i] = rnd(6, 11); S.fadePow[i] = 0.25;
      }
    } else this.confettiAcc = 0;

    this._step(G, dt, speed, fdx, fdy);
    this._step(S, dt, speed, fdx, fdy);
  }

  _step(P, dt, speed, fdx, fdy) {
    const max = P.max, aPos = P.aPos, aSize = P.aSize, aCol = P.aColor, aSh = P.aShape;
    const fx = this.foxX, fy = this.foxY;
    let n = 0;
    for (let i = 0; i < max; i++) {
      if (!P.alive[i]) continue;
      const age = (P.age[i] += dt), life = P.life[i];
      const kind = P.kind[i];
      if (age >= life) {
        if (kind === K_ROCKET) this._explode(P.px[i], P.py[i], P.pz[i], P.e1[i], P.e2[i]);
        P.kill(i);
        continue;
      }
      if (kind === K_ORBIT) {
        const a = (P.e1[i] += P.e2[i] * dt);
        P.px[i] = fx + Math.cos(a) * P.e3[i];
        P.py[i] = fy + 1.55 + Math.sin(a * 2) * 0.06;
        P.pz[i] = Math.sin(a) * P.e3[i] * 0.6;
      } else {
        const dr = P.drag[i];
        if (dr > 0) { const f = Math.exp(-dr * dt); P.vx[i] *= f; P.vy[i] *= f; P.vz[i] *= f; }
        P.vy[i] -= P.grav[i] * dt;
        P.px[i] += P.vx[i] * dt + fdx * P.follow[i];
        P.py[i] += P.vy[i] * dt + fdy * P.follow[i];
        P.pz[i] += (P.vz[i] + speed * P.drift[i]) * dt;
        if (kind === K_ROCKET) {
          P.acc[i] += dt * 70;
          while (P.acc[i] >= 1) {
            P.acc[i] -= 1;
            const j = P.spawn(P.px[i] + rnd(-0.05, 0.05), P.py[i] - rnd(0, 0.3), P.pz[i], rnd(-0.4, 0.4), rnd(-1, 0.5), rnd(-0.4, 0.4),
              rnd(0.35, 0.6), 0.55, 0.06, GOLD, 1, SH.GLOW);
            P.grav[j] = 1.5; P.endColor(j, EMBER); P.flick[j] = 0.4;
          }
        } else if (kind === K_WILLOW && age > 0.12 && age < life * 0.8) {
          P.acc[i] += dt * 10;
          while (P.acc[i] >= 1) {
            P.acc[i] -= 1;
            this._c2.setRGB(P.e1[i], P.e2[i], P.e3[i]);
            const j = P.spawn(P.px[i], P.py[i], P.pz[i], 0, -0.3, 0, rnd(0.45, 0.7), 0.75, 0.12, this._c2, 0.9, SH.GLOW);
            P.grav[j] = 0.6; P.endColor(j, EMBER);
          }
        }
      }
      const t = age / life;
      const fin = age < 0.04 ? age / 0.04 : 1;
      let a = P.a0[i] * fin * Math.pow(1 - t, P.fadePow[i]);
      if (P.flick[i] > 0) a *= 1 - P.flick[i] * 0.5 * (1 + Math.sin(age * 34 + P.seed[i]));
      let s = P.s0[i] + (P.s1[i] - P.s0[i]) * t;
      const gr = P.grow[i];
      if (age < gr) { const q = age / gr; s *= 0.3 + 0.7 * q * (2 - q); }
      if (P.flut[i] > 0) s *= 0.45 + 0.55 * Math.abs(Math.sin(age * P.flut[i] + P.seed[i]));
      const rot = (P.rot[i] += P.rotV[i] * dt);
      const n3 = n * 3, n4 = n * 4;
      aPos[n3] = P.px[i]; aPos[n3 + 1] = P.py[i]; aPos[n3 + 2] = P.pz[i];
      aSize[n] = s;
      aCol[n4] = P.r1[i] + (P.r2[i] - P.r1[i]) * t;
      aCol[n4 + 1] = P.g1[i] + (P.g2[i] - P.g1[i]) * t;
      aCol[n4 + 2] = P.b1[i] + (P.b2[i] - P.b1[i]) * t;
      aCol[n4 + 3] = a;
      aSh[n * 2] = P.shape[i]; aSh[n * 2 + 1] = rot;
      n++;
    }
    P.count = n;
    const geo = P.geo;
    geo.setDrawRange(0, n);
    if (n > 0) {
      const at = geo.attributes;
      at.position.clearUpdateRanges(); at.position.addUpdateRange(0, n * 3); at.position.needsUpdate = true;
      at.aSize.clearUpdateRanges(); at.aSize.addUpdateRange(0, n); at.aSize.needsUpdate = true;
      at.aColor.clearUpdateRanges(); at.aColor.addUpdateRange(0, n * 4); at.aColor.needsUpdate = true;
      at.aShape.clearUpdateRanges(); at.aShape.addUpdateRange(0, n * 2); at.aShape.needsUpdate = true;
    }
  }

  /** Number of live particles (debug). */
  get count() { return this.glow.count + this.solid.count; }

  clear() {
    this.glow.clear(); this.solid.clear();
    this.speedOn = false; this.speedOpacity = 0; this.speed.visible = false; this.speed.material.uniforms.uOpacity.value = 0;
    this.ghostOn = false; this.fwOn = false;
    this.sparkAcc = this.ghostAcc = this.ghostHaloAcc = this.confettiAcc = 0;
  }

  dispose() {
    this.scene.remove(this.group);
    this.glow.geo.dispose(); this.glow.mat.dispose(); this.solid.geo.dispose(); this.solid.mat.dispose();
    this.speed.geometry.dispose(); this.speed.material.dispose(); this.atlas.dispose();
  }
}
