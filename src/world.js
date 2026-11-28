// Asterfox — World: sky, planet below, starfield, lights, the floating stage and scenery.
// Imports only three + config (see ARCHITECTURE.md).
import * as THREE from 'three';
import { TRACK_WIDTH, LANES, LANE_WIDTH, VIEW_AHEAD, BEND_K, bendY, CAMERA } from './config.js';
import { bakePlanet, fxFor } from './planetbake.js';

// ───────────────────────────────────────────────────────────── layout constants
const DEG = Math.PI / 180;
const HALF_W = TRACK_WIDTH / 2;
const TRACK_FRONT = 14;                       // stage starts a bit behind the camera
const TRACK_BACK = -(VIEW_AHEAD + 20);        // and extends past the spawn distance
const TILE = 8;                               // stage texture repeats every 8 units
const SCN_FRONT = 16;                         // scenery wrap window (z)
const SCN_BACK = -112;
const SCN_W = SCN_FRONT - SCN_BACK;

// Planet placement in 'run' mode: a big ball ahead/below; its top limb sits ~3° above
// the horizontal, i.e. ~65% up the screen, so it fills everything beyond/below the stage.
const RUN_PLANET = { dist: 650, elev: -47.3 * DEG, radius: 500 };
const RUN_RING_TILT = 0.62;                   // rings: far side lifted so they arc behind the limb
const MENU_PLANET = { dist: 520, maxAngle: 19 * DEG };
const SPIN_RUN = 0.0032;                      // rad/s per (unit of speed × planet.spin)
const SPIN_MENU = 0.05;

const SUN_OFFSET = new THREE.Vector3(-13, 38, 17);   // sun comes from above, behind-left of the camera
const SUN_TARGET = new THREE.Vector3(0, 0, -16.5);

// ───────────────────────────────────────────────────────────── small helpers
function hashStr(s) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
function rng(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
function hexRGB(hex) { const c = new THREE.Color(hex); return [c.r * 255, c.g * 255, c.b * 255]; } // sRGB bytes
function pmod(a, n) { return ((a % n) + n) % n; }
function cssRGB(c, a = 1) { return `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`; }
function shade(c, k) { return [Math.min(255, c[0] * k), Math.min(255, c[1] * k), Math.min(255, c[2] * k)]; }
function mixc(a, b, t) { return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]; }

// Seeded 3D value noise (fast, table based).
class Noise3 {
  constructor(seed) {
    const r = rng(seed);
    const p = new Uint8Array(256);
    for (let i = 0; i < 256; i++) p[i] = i;
    for (let i = 255; i > 0; i--) { const j = (r() * (i + 1)) | 0; const t = p[i]; p[i] = p[j]; p[j] = t; }
    this.p = new Uint16Array(512);
    for (let i = 0; i < 512; i++) this.p[i] = p[i & 255];
    this.v = new Float32Array(256);
    for (let i = 0; i < 256; i++) this.v[i] = r();
  }
  n(x, y, z) {
    const p = this.p, v = this.v;
    let xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
    const xf = x - xi, yf = y - yi, zf = z - zi;
    xi &= 255; yi &= 255; zi &= 255;
    const u = xf * xf * (3 - 2 * xf), w = yf * yf * (3 - 2 * yf), s = zf * zf * (3 - 2 * zf);
    const a = p[xi] + yi, aa = p[a] + zi, ab = p[a + 1] + zi;
    const b = p[xi + 1] + yi, ba = p[b] + zi, bb = p[b + 1] + zi;
    const x1 = v[p[aa]] + (v[p[ba]] - v[p[aa]]) * u;
    const x2 = v[p[ab]] + (v[p[bb]] - v[p[ab]]) * u;
    const x3 = v[p[aa + 1]] + (v[p[ba + 1]] - v[p[aa + 1]]) * u;
    const x4 = v[p[ab + 1]] + (v[p[bb + 1]] - v[p[ab + 1]]) * u;
    const y1 = x1 + (x2 - x1) * w, y2 = x3 + (x4 - x3) * w;
    return y1 + (y2 - y1) * s;
  }
  // fbm normalised to roughly 0..1 with mean 0.5 and a usable spread
  f(x, y, z, oct) {
    let s = 0, a = 0.5, f = 1, n = 0;
    for (let o = 0; o < oct; o++) { s += a * this.n(x * f, y * f, z * f); n += a; a *= 0.5; f *= 2.03; }
    return clamp01((s / n - 0.5) * 1.9 + 0.5);
  }
}

// ───────────────────────────────────────────────────────────── planet rings
// 1D radial strip (u = 0 inner edge → 1 outer edge): many thin ringlets, a faint inner C ring,
// bright B ring, the Cassini division, the A ring with the Encke gap.
// thin=true: a few narrow separate rings (Uranus) instead of one broad sheet (Saturn).
function genRingCanvas(colors, seed, thin = false) {
  const W = 2048;
  const cv = document.createElement('canvas'); cv.width = W; cv.height = 4;
  const ctx = cv.getContext('2d');
  const C = colors.map(hexRGB);
  const N = new Noise3(seed);
  const img = ctx.createImageData(W, 1);
  const thinRings = [0.06, 0.2, 0.31, 0.42, 0.55, 0.7, 0.93];
  for (let i = 0; i < W; i++) {
    const t = i / W;
    // ringlets at three scales
    const n = N.n(t * 34, 0.5, 0.5) * 0.45 + N.n(t * 130, 1.5, 0.5) * 0.35 + N.n(t * 520, 2.5, 0.5) * 0.2;
    let a, k;
    if (thin) {
      a = 0;
      for (const r of thinRings) a = Math.max(a, Math.exp(-Math.pow((t - r) / (r > 0.9 ? 0.03 : 0.008), 2)));
      a = a * (0.6 + 0.4 * n) + 0.05 * n;
      k = 0.85 + 0.3 * n;
    } else {
      const cRing = smooth(0.0, 0.05, t) * (1 - smooth(0.2, 0.24, t));
      const bRing = smooth(0.2, 0.25, t) * (1 - smooth(0.6, 0.62, t));
      const aRing = smooth(0.665, 0.68, t) * (1 - smooth(0.97, 1.0, t));
      a = cRing * (0.22 + 0.2 * n) + bRing * (0.62 + 0.38 * n) + aRing * (0.5 + 0.35 * n);
      if (t > 0.88 && t < 0.893) a *= 0.1;                                   // Encke gap
      a += (1 - smooth(0.62, 0.64, t)) * smooth(0.6, 0.62, t) * 0.06;        // dusty Cassini division
      k = cRing * 0.75 + bRing * (1.0 + 0.12 * n) + aRing * 0.92 + 0.6;
      k = Math.min(1.15, k);
    }
    const c = mixc(C[0], C[1] || C[0], clamp01(N.n(t * 22, 3.5, 1.5) * 1.3 - 0.15 + (thin ? 0.3 : 0)));
    img.data[i * 4] = Math.min(255, c[0] * k); img.data[i * 4 + 1] = Math.min(255, c[1] * k); img.data[i * 4 + 2] = Math.min(255, c[2] * k);
    img.data[i * 4 + 3] = clamp01(a) * 255;
  }
  for (let y = 0; y < 4; y++) ctx.putImageData(img, 0, y);
  return cv;
}

// Tileable grayscale detail noise (adds texture when the planet is seen up close).
function genDetailCanvas() {
  const S = 128, cv = document.createElement('canvas'); cv.width = cv.height = S;
  const ctx = cv.getContext('2d'); const img = ctx.createImageData(S, S);
  const R = rng(99);
  const grids = [8, 16, 32].map((n) => { const g = new Float32Array(n * n); for (let i = 0; i < g.length; i++) g[i] = R(); return [n, g]; });
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    let v = 0, a = 0.5, tot = 0;
    for (const [n, g] of grids) {
      const fx = x / S * n, fy = y / S * n, ix = Math.floor(fx), iy = Math.floor(fy);
      const tx = fx - ix, ty = fy - iy, sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty);
      const at = (a1, b1) => g[(b1 % n) * n + (a1 % n)];
      const top = at(ix, iy) + (at(ix + 1, iy) - at(ix, iy)) * sx;
      const bot = at(ix, iy + 1) + (at(ix + 1, iy + 1) - at(ix, iy + 1)) * sx;
      v += a * (top + (bot - top) * sy); tot += a; a *= 0.6;
    }
    const o = (y * S + x) * 4; const c = (v / tot) * 255;
    img.data[o] = img.data[o + 1] = img.data[o + 2] = c; img.data[o + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return cv;
}

// Stage surface texture: base colour, lane dashes, cross stripes, little sparkles.
function genTrackCanvas(track) {
  const W = 512, H = 512;
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const ctx = cv.getContext('2d');
  const base = hexRGB(track.color), stripe = hexRGB(track.stripe), edge = hexRGB(track.edge);
  ctx.fillStyle = cssRGB(base); ctx.fillRect(0, 0, W, H);
  const xOf = (x) => (x + HALF_W) / TRACK_WIDTH * W;
  // gentle lane "carpets"
  for (let l = 0; l < 3; l++) {
    const cx = xOf(LANES[l]), hw = (LANE_WIDTH * 0.42) / TRACK_WIDTH * W;
    const g = ctx.createLinearGradient(cx - hw, 0, cx + hw, 0);
    g.addColorStop(0, cssRGB(shade(base, 1.12), 0)); g.addColorStop(0.5, cssRGB(shade(base, 1.12), 0.55)); g.addColorStop(1, cssRGB(shade(base, 1.12), 0));
    ctx.fillStyle = g; ctx.fillRect(cx - hw, 0, hw * 2, H);
  }
  // edge shading
  const eg = ctx.createLinearGradient(0, 0, W, 0);
  eg.addColorStop(0, cssRGB(shade(base, 0.62), 1)); eg.addColorStop(0.05, cssRGB(shade(base, 0.85), 0.6)); eg.addColorStop(0.1, cssRGB(base, 0));
  eg.addColorStop(0.9, cssRGB(base, 0)); eg.addColorStop(0.95, cssRGB(shade(base, 0.85), 0.6)); eg.addColorStop(1, cssRGB(shade(base, 0.62), 1));
  ctx.fillStyle = eg; ctx.fillRect(0, 0, W, H);
  // cross stripe (scrolls -> speed)
  ctx.fillStyle = cssRGB(stripe, 0.5); ctx.fillRect(0, 0, W, 46);
  ctx.fillStyle = cssRGB(stripe, 0.85); ctx.fillRect(0, 54, W, 8);
  ctx.fillStyle = cssRGB(shade(base, 0.85), 0.5); ctx.fillRect(0, 256, W, 5);
  // lane dividers (dashed)
  for (const lx of [(LANES[0] + LANES[1]) / 2, (LANES[1] + LANES[2]) / 2]) {
    const x = xOf(lx);
    ctx.fillStyle = cssRGB(stripe, 0.7);
    for (let y = 100; y < H; y += 128) { ctx.beginPath(); ctx.roundRect(x - 4, y, 8, 72, 4); ctx.fill(); }
  }
  // tiny sparkles / stars
  const R = rng(hashStr(track.color + track.stripe));
  for (let k = 0; k < 14; k++) {
    const x = 40 + R() * (W - 80), y = 80 + R() * (H - 100), s = 3 + R() * 5;
    ctx.fillStyle = cssRGB(k % 3 ? stripe : edge, 0.35);
    ctx.beginPath();
    for (let q = 0; q < 8; q++) { const a = q * Math.PI / 4, rr = q % 2 ? s * 0.4 : s; ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr); }
    ctx.fill();
  }
  return cv;
}

function genRailCanvas() {
  const cv = document.createElement('canvas'); cv.width = 8; cv.height = 64;
  const ctx = cv.getContext('2d');
  ctx.fillStyle = '#7a7a7a'; ctx.fillRect(0, 0, 8, 64);
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, 8, 26);
  return cv;
}

function genGlowCanvas() {
  const cv = document.createElement('canvas'); cv.width = 256; cv.height = 4;
  const ctx = cv.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, 256, 0);
  g.addColorStop(0, 'rgba(255,255,255,0)');
  g.addColorStop(0.3, 'rgba(255,255,255,0.55)');
  g.addColorStop(0.5, 'rgba(255,255,255,0.8)');
  g.addColorStop(0.7, 'rgba(255,255,255,0.55)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g; ctx.fillRect(0, 0, 256, 4);
  return cv;
}

function genPlumeCanvas() {
  const cv = document.createElement('canvas'); cv.width = cv.height = 128;
  const ctx = cv.getContext('2d');
  const g = ctx.createRadialGradient(64, 92, 2, 64, 70, 60);
  g.addColorStop(0, 'rgba(255,255,230,1)'); g.addColorStop(0.35, 'rgba(255,200,120,0.6)'); g.addColorStop(1, 'rgba(255,120,60,0)');
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.moveTo(60, 128); ctx.quadraticCurveTo(10, 60, 30, 34); ctx.quadraticCurveTo(64, 8, 98, 34); ctx.quadraticCurveTo(118, 60, 68, 128); ctx.fill();
  return cv;
}

// ───────────────────────────────────────────────────────────── geometry helpers
// Sweep a 2D cross-section (x,y) along z, bending with bendY. Profile must run clockwise
// (top-right -> down -> top-left) for outward normals.
function sweep(profile, z0, z1, segs, { smoothN = true, vTile = TILE } = {}) {
  const strips = smoothN ? [profile] : profile.slice(0, -1).map((p, i) => [p, profile[i + 1]]);
  const pos = [], uv = [], idx = [];
  let total = 0;
  for (let i = 1; i < profile.length; i++) total += Math.hypot(profile[i][0] - profile[i - 1][0], profile[i][1] - profile[i - 1][1]);
  let uAcc = 0;
  for (const strip of strips) {
    const base = pos.length / 3;
    const us = [uAcc];
    for (let i = 1; i < strip.length; i++) us.push(us[i - 1] + Math.hypot(strip[i][0] - strip[i - 1][0], strip[i][1] - strip[i - 1][1]));
    uAcc = us[us.length - 1];
    for (let s = 0; s <= segs; s++) {
      const z = z0 + (z1 - z0) * (s / segs);
      const by = bendY(z);
      for (let i = 0; i < strip.length; i++) {
        pos.push(strip[i][0], strip[i][1] + by, z);
        uv.push(total ? us[i] / total : 0, -z / vTile);
      }
    }
    const n = strip.length;
    for (let s = 0; s < segs; s++) for (let i = 0; i < n - 1; i++) {
      const a = base + s * n + i, b = a + 1, c = a + n, e = c + 1;
      idx.push(a, b, c, b, e, c);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function mergeColored(parts) {
  const pos = [], nor = [], col = [];
  const c = new THREE.Color();
  for (const { geo, color } of parts) {
    const g = geo.index ? geo.toNonIndexed() : geo;
    g.computeVertexNormals();
    c.set(color);
    const p = g.attributes.position.array, n = g.attributes.normal.array;
    for (let i = 0; i < p.length; i += 3) { pos.push(p[i], p[i + 1], p[i + 2]); nor.push(n[i], n[i + 1], n[i + 2]); col.push(c.r, c.g, c.b); }
    if (g !== geo) g.dispose();
    geo.dispose();
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return g;
}

function displace(geo, seed, amp, freq) {
  const N = new Noise3(seed);
  const p = geo.attributes.position;
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const k = 1 + (N.f(v.x * freq + 9, v.y * freq, v.z * freq, 3) - 0.5) * 2 * amp;
    p.setXYZ(i, v.x * k, v.y * k, v.z * k);
  }
  geo.computeVertexNormals();
  return geo;
}

// ───────────────────────────────────────────────────────────── shaders
// "At infinity": rotate by the view matrix only and pin depth to the far end, so the sky
// never depends on camera.far and always sits behind the planet / scene.
const SKY_VS = /* glsl */`
varying vec3 vDir;
void main() {
  vDir = position;
  vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
  gl_Position = p.xyww;
}`;
const SKY_FS = /* glsl */`
uniform vec3 uTop; uniform vec3 uBottom; uniform vec3 uHorizon; uniform float uNebula; uniform vec3 uNebA; uniform vec3 uNebB;
varying vec3 vDir;
float h3(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
float vn(vec3 p) {
  vec3 i = floor(p); vec3 f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(h3(i), h3(i + vec3(1,0,0)), f.x), mix(h3(i + vec3(0,1,0)), h3(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(h3(i + vec3(0,0,1)), h3(i + vec3(1,0,1)), f.x), mix(h3(i + vec3(0,1,1)), h3(i + vec3(1,1,1)), f.x), f.y), f.z);
}
void main() {
  vec3 d = normalize(vDir);
  float t = smoothstep(-0.12, 0.62, d.y);
  vec3 col = mix(uBottom, uTop, t);
  col = mix(col, uHorizon, (1.0 - smoothstep(0.0, 0.22, abs(d.y - 0.02))) * 0.35);
  if (uNebula > 0.5) {
    float n = vn(d * 3.0) * 0.6 + vn(d * 7.0) * 0.3 + vn(d * 15.0) * 0.1;
    float m = vn(d * 2.0 + 7.0);
    col += mix(uNebA, uNebB, m) * smoothstep(0.45, 0.85, n) * 0.35;
  }
  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
}`;

const STAR_VS = /* glsl */`
attribute float aSize; attribute float aPhase;
uniform float uTime; uniform float uPR;
varying vec3 vColor;
void main() {
  vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
  p.z = p.w * 0.999999;
  gl_Position = p;
  float tw = 0.65 + 0.35 * sin(uTime * (1.2 + aPhase * 2.5) + aPhase * 50.0);
  gl_PointSize = aSize * uPR * (0.8 + 0.4 * tw);
  vColor = color * tw;
}`;
const STAR_FS = /* glsl */`
varying vec3 vColor;
void main() {
  float r = length(gl_PointCoord - 0.5);
  float a = smoothstep(0.5, 0.0, r);
  a = a * a;
  gl_FragColor = vec4(vColor * a, a);
  #include <colorspace_fragment>
}`;

// The big planet.  Height lives in the baked texture's alpha; the bump is the height gradient
// (measured at the current mip footprint, in radians, so it reads the same at any zoom) applied
// along the sphere's own east / north directions.
const PLANET_VS = /* glsl */`
varying vec2 vUv; varying vec3 vNw; varying vec3 vTw; varying vec3 vBw;
void main() {
  vUv = uv;
  float phi = uv.x * 6.28318530718, theta = (1.0 - uv.y) * 3.14159265359;
  vec3 T = vec3(sin(phi), 0.0, cos(phi));                                        // east
  vec3 B = vec3(cos(phi) * cos(theta), sin(theta), -sin(phi) * cos(theta));      // north
  mat3 m = mat3(modelMatrix);
  vNw = normalize(m * normal); vTw = m * T; vBw = m * B;
  gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0);
}`;
const PLANET_FS = /* glsl */`
uniform sampler2D map; uniform vec3 uLightDir; uniform vec3 uLightCol; uniform vec3 uAmbCol; uniform float uEmis;
#ifndef SHELL
uniform sampler2D uDetail; uniform float uDetailK; uniform float uBump;
uniform sampler2D uCloudMap; uniform float uCloudOff; uniform float uCloudShadow;
#endif
varying vec2 vUv; varying vec3 vNw; varying vec3 vTw; varying vec3 vBw;
void main() {
  vec4 tx = texture2D(map, vUv);
  vec3 alb = tx.rgb;
  vec3 N = normalize(vNw);
#ifndef SHELL
  float dn = texture2D(uDetail, vUv * vec2(56.0, 28.0)).r * 0.55 + texture2D(uDetail, vUv * vec2(14.0, 7.0)).r * 0.45;
  alb *= 1.0 + uDetailK * (dn - 0.5) * 1.4;
  if (uCloudShadow > 0.0) alb *= 1.0 - uCloudShadow * texture2D(uCloudMap, vUv + vec2(uCloudOff + 0.002, -0.002)).a;
  if (uBump > 0.0) {
    vec2 fw = clamp(fwidth(vUv), vec2(0.5 / 4096.0, 0.5 / 2048.0), vec2(0.01));
    float hL = texture2D(map, vUv - vec2(fw.x, 0.0)).a, hR = texture2D(map, vUv + vec2(fw.x, 0.0)).a;
    float hD = texture2D(map, vUv - vec2(0.0, fw.y)).a, hU = texture2D(map, vUv + vec2(0.0, fw.y)).a;
    float st = max(sin((1.0 - vUv.y) * 3.14159265), 0.1);
    vec2 g = vec2((hR - hL) / (2.0 * fw.x * 6.2831853 * st), (hU - hD) / (2.0 * fw.y * 3.14159265));
    N = normalize(N - uBump * (g.x * normalize(vTw) + g.y * normalize(vBw)));
  }
#endif
  float nl = dot(N, uLightDir);
  float dif = clamp((nl + 0.25) / 1.25, 0.0, 1.0);
  dif = dif * dif * (3.0 - 2.0 * dif);
  vec3 col = alb * (uLightCol * dif + uAmbCol + uEmis);
#ifdef SHELL
  gl_FragColor = vec4(col, tx.a);
#else
  gl_FragColor = vec4(col, 1.0);
#endif
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

// lit sphere/ring at infinity (sky bodies). uCenter = camera-relative position.
const BODY_VS = /* glsl */`
uniform vec3 uCenter; uniform float uScale;
varying vec3 vN; varying vec2 vUv; varying vec3 vRel; varying vec3 vLocal;
void main() {
  vec3 local = mat3(modelMatrix) * position;
  vec3 rel = uCenter + local * uScale;
  vN = normalize(mat3(modelMatrix) * normal);
  vUv = uv; vRel = rel; vLocal = position;
  vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * rel, 1.0);
  p.z = p.w * (0.99997 + 1e-7 * (length(rel) - 100.0));   // far away, but keeps sphere/ring order
  gl_Position = p;
}`;
const BODY_FS = /* glsl */`
uniform sampler2D map; uniform vec3 uSun; uniform vec3 uRim; uniform float uRimK; uniform float uAmb; uniform float uLimb;
varying vec3 vN; varying vec2 vUv; varying vec3 vRel;
void main() {
  vec3 col = texture2D(map, vUv).rgb;
  vec3 N = normalize(vN);
  vec3 V = normalize(-vRel);
  float nl = dot(N, uSun);
  float mu = max(dot(N, V), 0.0);
  float l = uAmb + (1.0 - uAmb) * smoothstep(-0.2, 0.75, nl);     // soft day/night line
  col *= mix(1.0, 0.5 + 0.5 * mu, uLimb);                           // gas giants darken toward the edge
  float rim = pow(1.0 - mu, 2.5) * uRimK * (0.3 + 0.7 * smoothstep(-0.3, 0.5, nl));
  gl_FragColor = vec4(col * l + uRim * rim, 1.0);
  #include <colorspace_fragment>
}`;
const GLOW_FS = /* glsl */`
uniform vec3 uColor; uniform float uK;
varying vec2 vUv;
void main() {
  float r = length(vUv * 2.0 - 1.0);
  float e = 1.0 / 1.55;                       // the body's edge (quad is 1.55x the body radius)
  float a = r < e ? 1.0 : pow(clamp(1.0 - (r - e) / (1.0 - e), 0.0, 1.0), 2.2);
  a *= uK;
  gl_FragColor = vec4(uColor * a, a);
  #include <colorspace_fragment>
}`;
const RINGB_FS = /* glsl */`
uniform sampler2D map; uniform float uInner; uniform float uOuter; uniform vec3 uCenter; uniform float uScale; uniform vec3 uSun;
varying vec3 vLocal; varying vec3 vRel;
void main() {
  float r = length(vLocal.xy);
  float t = (r - uInner) / (uOuter - uInner);
  if (t < 0.0 || t > 1.0) discard;
  vec4 c = texture2D(map, vec2(t, 0.5));
  vec3 oc = vRel - uCenter; float b = dot(oc, uSun); float disc = b * b - (dot(oc, oc) - uScale * uScale);
  float sh = step(b, 0.0) * smoothstep(0.0, uScale * uScale * 0.04, disc);   // the planet's shadow
  gl_FragColor = vec4(c.rgb * 0.95 * (1.0 - 0.8 * sh), c.a * 0.9);
  #include <colorspace_fragment>
}`;

const BILL_VS = /* glsl */`
uniform vec3 uCenter; uniform float uScale;
varying vec2 vUv;
void main() {
  vUv = uv;
  vec3 c = mat3(viewMatrix) * uCenter;
  vec4 p = projectionMatrix * vec4(c + vec3(position.xy * uScale, 0.0), 1.0);
  p.z = p.w * 0.99998;
  gl_Position = p;
}`;
const SUN_FS = /* glsl */`
uniform vec3 uColor;
varying vec2 vUv;
void main() {
  vec2 q = vUv * 2.0 - 1.0;
  float r = length(q);
  float core = smoothstep(0.24, 0.2, r);
  float glow = exp(-r * r * 9.0) * 0.9 + exp(-r * 3.5) * 0.25;
  float ang = atan(q.y, q.x);
  float rays = pow(abs(sin(ang * 6.0)), 18.0) * smoothstep(1.0, 0.25, r) * 0.25;
  vec3 col = mix(uColor, vec3(1.0, 1.0, 0.94), core) * (core + glow + rays);
  float a = clamp(core + glow + rays, 0.0, 1.0) * smoothstep(1.0, 0.85, r);
  gl_FragColor = vec4(col * a, a);
  #include <colorspace_fragment>
}`;
const RAINBOW_FS = /* glsl */`
uniform float uAlpha;
varying vec2 vUv;
vec3 hue(float h) { return clamp(abs(mod(h * 6.0 + vec3(0.0, 4.0, 2.0), 6.0) - 3.0) - 1.0, 0.0, 1.0); }
void main() {
  vec2 q = vec2(vUv.x * 2.0 - 1.0, vUv.y * 2.0 - 1.0);
  float r = length(q);
  float t = (r - 0.72) / 0.22;
  if (t < 0.0 || t > 1.0 || q.y < -0.05) discard;
  vec3 col = hue(0.82 * (1.0 - t) - 0.02);
  float a = sin(t * 3.14159) * uAlpha * smoothstep(-0.05, 0.35, q.y);
  gl_FragColor = vec4(col, a);
  #include <colorspace_fragment>
}`;

const ATMO_VS = /* glsl */`
varying vec3 vN; varying vec3 vP;
void main() {
  vN = normalize(mat3(modelMatrix) * normal);
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vP = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;
const HALO_FS = /* glsl */`
uniform vec3 uColor; uniform float uK; uniform float uPow; uniform float uStrength;
varying vec3 vN; varying vec3 vP;
void main() {
  vec3 V = normalize(cameraPosition - vP);
  float d = -dot(normalize(vN), V);
  float a = pow(clamp(d / uK, 0.0, 1.0), uPow) * uStrength;
  gl_FragColor = vec4(uColor * a, a);
  #include <colorspace_fragment>
}`;
const RIM_FS = /* glsl */`
uniform vec3 uColor; uniform float uStrength;
varying vec3 vN; varying vec3 vP;
void main() {
  vec3 V = normalize(cameraPosition - vP);
  float f = 1.0 - max(dot(normalize(vN), V), 0.0);
  float a = pow(f, 2.6) * uStrength;
  gl_FragColor = vec4(uColor * a, a);
  #include <colorspace_fragment>
}`;

// Scrolling scenery dust/particles in "track space" (x, y0, d) — moved entirely on the GPU.
const DUST_VS = /* glsl */`
attribute vec3 aTrack; attribute float aSize; attribute vec3 aColor;
uniform float uDist; uniform float uTime; uniform float uPR;
varying vec3 vColor; varying float vFade;
void main() {
  float z = ${SCN_FRONT.toFixed(1)} - mod(aTrack.z - uDist, ${SCN_W.toFixed(1)});
  float by = z < 0.0 ? -${BEND_K} * z * z : 0.0;
  vec3 p = vec3(aTrack.x + sin(uTime * 0.3 + aTrack.z) * 0.4, aTrack.y + by, z);
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = clamp(aSize * uPR * 160.0 / -mv.z, 1.0, 40.0);
  vColor = aColor;
  vFade = smoothstep(${SCN_BACK.toFixed(1)}, ${(SCN_BACK + 30).toFixed(1)}, z) * smoothstep(${SCN_FRONT.toFixed(1)}, ${(SCN_FRONT - 8).toFixed(1)}, z);
}`;
const DUST_FS = /* glsl */`
varying vec3 vColor; varying float vFade;
void main() {
  float r = length(gl_PointCoord - 0.5);
  float a = smoothstep(0.5, 0.1, r) * vFade;
  gl_FragColor = vec4(vColor * a, a);
  #include <colorspace_fragment>
}`;

// ───────────────────────────────────────────────────────────── look-up for sky bodies
const BODY_LOOKS = {
  earth: { style: 'earth', colors: ['#2f8cff', '#1e5fd0', '#3fbf5a', '#f2d98a', '#ffffff'], atmo: '#7ec8ff' },
  moon: { style: 'cratered', colors: ['#d9d9e0', '#b4b4c0', '#8d8d9c', '#f2f2f6'] },
  mercury: { style: 'cratered', colors: ['#bfae9c', '#9a8676', '#d9cbbb', '#6f5f52'] },
  venus: { style: 'venus', colors: ['#ffe39a', '#f7c25a', '#e8963a', '#fff2c8'], atmo: '#ffd27a' },
  mars: { style: 'rocky', colors: ['#e0623a', '#b8402a', '#f29a5e', '#7e2a1e', '#fff0e6'], atmo: '#ffb08a' },
  jupiter: { style: 'gas', colors: ['#f6dcb0', '#d9955a', '#fff3dc', '#b8603a', '#e8b27a'], atmo: '#ffd8a8' },
  saturn: { style: 'gas', colors: ['#f8e2a8', '#e6c27a', '#fff4d6', '#d0a060', '#f0d090'], atmo: '#ffe8b0', rings: { inner: 1.3, outer: 2.3, colors: ['#f4e2b8', '#c8a878'] } },
  uranus: { style: 'gas', colors: ['#a8f0ec', '#7adce0', '#c8fff8', '#5ac4d0'], atmo: '#b0fff4', rings: { inner: 1.5, outer: 1.8, colors: ['#d0e8f0', '#90b0c0'] } },
  neptune: { style: 'gas', colors: ['#3a6cff', '#2a4ad8', '#6a9cff', '#1a30a0', '#c8dcff'], atmo: '#7aa8ff' },
  io: { style: 'lava', colors: ['#ffe84a', '#ffb02e', '#ff6a1e', '#d82a1a', '#fff8b0'] },
  europa: { style: 'ice', colors: ['#f6f0e6', '#e2d2c0', '#c08a6a', '#ffffff'] },
  titan: { style: 'venus', colors: ['#f0b060', '#d88a3a', '#ffd690', '#b86a2a'], atmo: '#ffb860' },
};
const DEFAULT_LOOK = { style: 'cratered', colors: ['#c8c4d0', '#a8a2b4', '#7c768a', '#e6e2ee'] };

const SCENERY = {
  earth: { clouds: 16, islands: 9, rocks: 0, dust: 0, rainbow: 0.55, cloudBridge: false },
  sky: { clouds: 50, islands: 0, rocks: 0, dust: 0, rainbow: 0.7, cloudBridge: true },
};

// ───────────────────────────────────────────────────────────── World
export class World {
  constructor(scene, renderer) {
    this.scene = scene;
    this.renderer = renderer;
    this.root = new THREE.Group();
    this.root.name = 'world';
    scene.add(this.root);
    this.time = 0;
    this.mode = 'run';
    this.level = null;
    this._texCache = new Map();     // planet textures by key (LRU)
    this._bodyTex = new Map();
    this._ringTex = new Map();
    this._tmpM = new THREE.Matrix4();
    this._tmpQ = new THREE.Quaternion();
    this._tmpV = new THREE.Vector3();
    this._tmpS = new THREE.Vector3();
    this._tmpE = new THREE.Euler();
    this._size = new THREE.Vector2();
    this._aspect = 0;
    this._maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy ? renderer.capabilities.getMaxAnisotropy() : 1);
    this._disposables = [];         // persistent GPU resources
    this._levelRes = [];            // per-level resources (disposed on switch)

    this._buildSky();
    this._buildLights();
    this._buildPlanet();
    this._buildStage();
    this._buildScenery();
    this._fog = new THREE.Fog(0xffffff, 60, 175);
    scene.fog = this._fog;
  }

  get sunLight() { return this.sun; }

  // ───────────────────────── building (persistent)
  _keep(...r) { this._disposables.push(...r); return r[0]; }

  _buildSky() {
    const geo = this._keep(new THREE.SphereGeometry(1, 32, 16));
    this.skyMat = this._keep(new THREE.ShaderMaterial({
      vertexShader: SKY_VS, fragmentShader: SKY_FS, side: THREE.BackSide, depthWrite: false, fog: false, toneMapped: false,
      uniforms: {
        uTop: { value: new THREE.Color() }, uBottom: { value: new THREE.Color() }, uHorizon: { value: new THREE.Color() },
        uNebula: { value: 0 }, uNebA: { value: new THREE.Color() }, uNebB: { value: new THREE.Color() },
      },
    }));
    this.skyDome = new THREE.Mesh(geo, this.skyMat);
    this.skyDome.frustumCulled = false;
    this.skyDome.renderOrder = -1000;
    this.root.add(this.skyDome);

    // starfield
    const n = 2600, R = rng(1234);
    const pos = new Float32Array(n * 3), col = new Float32Array(n * 3), size = new Float32Array(n), ph = new Float32Array(n);
    const tints = [[1, 1, 1], [0.8, 0.88, 1], [1, 0.92, 0.75], [1, 0.8, 0.95], [0.75, 1, 0.95]];
    for (let i = 0; i < n; i++) {
      const u = R() * 2 - 1, a = R() * Math.PI * 2, s = Math.sqrt(1 - u * u);
      pos[i * 3] = s * Math.cos(a); pos[i * 3 + 1] = u; pos[i * 3 + 2] = s * Math.sin(a);
      const t = tints[(R() * tints.length) | 0];
      const b = 0.55 + R() * 0.6;
      col[i * 3] = t[0] * b; col[i * 3 + 1] = t[1] * b; col[i * 3 + 2] = t[2] * b;
      size[i] = R() < 0.06 ? 5 + R() * 4 : 1.6 + R() * 2.4;
      ph[i] = R();
    }
    const sg = this._keep(new THREE.BufferGeometry());
    sg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    sg.setAttribute('color', new THREE.BufferAttribute(col, 3));
    sg.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
    sg.setAttribute('aPhase', new THREE.BufferAttribute(ph, 1));
    this.starMat = this._keep(new THREE.ShaderMaterial({
      vertexShader: STAR_VS, fragmentShader: STAR_FS, vertexColors: true, transparent: true, depthWrite: false,
      blending: THREE.AdditiveBlending, fog: false, toneMapped: false,
      uniforms: { uTime: { value: 0 }, uPR: { value: 1 } },
    }));
    this.stars = new THREE.Points(sg, this.starMat);
    this.stars.frustumCulled = false;
    this.stars.renderOrder = -900;
    this.root.add(this.stars);

    // sky bodies container + shared geometry
    this.bodies = new THREE.Group();
    this.root.add(this.bodies);
    this._bodyGeo = this._keep(new THREE.SphereGeometry(1, 48, 24));
    this._quadGeo = this._keep(new THREE.PlaneGeometry(2, 2));
    this._bodyRingGeo = this._keep(new THREE.RingGeometry(1, 2.4, 96, 1));
    this._bodyList = [];

    // rainbow (sky/earth)
    this.rainbowMat = this._keep(new THREE.ShaderMaterial({
      vertexShader: BILL_VS, fragmentShader: RAINBOW_FS, transparent: true, depthWrite: false, fog: false, toneMapped: false,
      uniforms: { uCenter: { value: new THREE.Vector3() }, uScale: { value: 1 }, uAlpha: { value: 0.6 } },
    }));
    this.rainbow = new THREE.Mesh(this._quadGeo, this.rainbowMat);
    this.rainbow.frustumCulled = false;
    this.rainbow.renderOrder = -850;
    this.root.add(this.rainbow);
  }

  _buildLights() {
    this.hemi = new THREE.HemisphereLight(0xffffff, 0x444466, 1);
    this.root.add(this.hemi);
    const sun = new THREE.DirectionalLight(0xffffff, 2);
    sun.position.copy(SUN_TARGET).add(SUN_OFFSET);
    sun.target.position.copy(SUN_TARGET);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.025;
    // fit the ortho shadow camera to x∈[-8,8], z∈[-45,12] (y covers the bent stage + jumps)
    const cam = new THREE.OrthographicCamera();
    cam.position.copy(sun.position); cam.lookAt(sun.target.position); cam.updateMatrixWorld();
    const inv = cam.matrixWorldInverse;
    const mn = new THREE.Vector3(Infinity, Infinity, Infinity), mx = new THREE.Vector3(-Infinity, -Infinity, -Infinity);
    for (const x of [-8, 8]) for (const y of [-3.6, 5]) for (const z of [-45, 12]) {
      const v = new THREE.Vector3(x, y, z).applyMatrix4(inv);
      mn.min(v); mx.max(v);
    }
    const sc = sun.shadow.camera;
    sc.left = mn.x - 0.5; sc.right = mx.x + 0.5; sc.bottom = mn.y - 0.5; sc.top = mx.y + 0.5;
    sc.near = Math.max(0.5, -mx.z - 2); sc.far = -mn.z + 4;
    sc.updateProjectionMatrix();
    this.sun = sun;
    this.root.add(sun, sun.target);
    this._sunDir = SUN_OFFSET.clone().normalize();
  }

  _buildPlanet() {
    this.planetRoot = new THREE.Group();
    this.planetTilt = new THREE.Group();
    this.planetRoot.add(this.planetTilt);
    this.root.add(this.planetRoot);
    this._sphereGeo = this._keep(new THREE.SphereGeometry(1, 128, 64));
    this._detailTex = this._keep(new THREE.CanvasTexture(genDetailCanvas()));
    this._detailTex.wrapS = this._detailTex.wrapT = THREE.RepeatWrapping;
    // The planet has its own light (a low, side-on "planet sun") so craters, mountains and storms
    // get real shading instead of the flat top-down light the stage needs.
    const lightU = { uLightDir: { value: new THREE.Vector3(-0.6, 0.45, 0.65).normalize() }, uLightCol: { value: new THREE.Color(1, 1, 1) }, uAmbCol: { value: new THREE.Color(0.3, 0.3, 0.35) } };
    this._lightU = lightU;
    this._pu = {
      ...lightU,
      map: { value: null }, uDetail: { value: this._detailTex }, uDetailK: { value: 0.3 }, uBump: { value: 0 }, uEmis: { value: 0.12 },
      uCloudMap: { value: null }, uCloudOff: { value: 0 }, uCloudShadow: { value: 0 },
    };
    this.planetMat = this._keep(new THREE.ShaderMaterial({ vertexShader: PLANET_VS, fragmentShader: PLANET_FS, uniforms: this._pu, fog: false }));
    this.planetMesh = new THREE.Mesh(this._sphereGeo, this.planetMat);
    this.planetTilt.add(this.planetMesh);

    // Earth's cloud shell: its own sphere, drifting a little faster than the ground
    this._su = { ...lightU, map: { value: null }, uEmis: { value: 0.2 } };
    this.shellMat = this._keep(new THREE.ShaderMaterial({
      vertexShader: PLANET_VS, fragmentShader: PLANET_FS, uniforms: this._su, defines: { SHELL: 1 },
      transparent: true, depthWrite: false, fog: false,
    }));
    this.cloudShell = new THREE.Mesh(this._sphereGeo, this.shellMat);
    this.cloudShell.renderOrder = 1;
    this.cloudShell.visible = false;
    this.planetTilt.add(this.cloudShell);

    this.rimMat = this._keep(new THREE.ShaderMaterial({
      vertexShader: ATMO_VS, fragmentShader: RIM_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      fog: false, toneMapped: false, uniforms: { uColor: { value: new THREE.Color() }, uStrength: { value: 0.9 } },
    }));
    this.rim = new THREE.Mesh(this._sphereGeo, this.rimMat);
    this.rim.scale.setScalar(1.003);
    this.planetRoot.add(this.rim);
    this.haloMat = this._keep(new THREE.ShaderMaterial({
      vertexShader: ATMO_VS, fragmentShader: HALO_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      side: THREE.BackSide, fog: false, toneMapped: false,
      uniforms: { uColor: { value: new THREE.Color() }, uK: { value: 0.45 }, uPow: { value: 2.2 }, uStrength: { value: 1 } },
    }));
    this.halo = new THREE.Mesh(this._sphereGeo, this.haloMat);
    this.halo.scale.setScalar(1.1);
    this.planetRoot.add(this.halo);

    this.ringMat = this._keep(new THREE.MeshStandardMaterial({
      transparent: true, side: THREE.DoubleSide, depthWrite: false, fog: false, roughness: 1,
      emissive: 0xffffff, emissiveIntensity: 0.25,
    }));
    // rings: the planet throws its shadow across them
    this._ringU = { uPC: { value: new THREE.Vector3() }, uPR: { value: 1 }, uSunW: { value: SUN_OFFSET.clone().normalize() } };
    const ru = this._ringU;
    this.ringMat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, ru);
      sh.vertexShader = sh.vertexShader
        .replace('void main() {', 'varying vec3 vRingW;\nvoid main() {')
        .replace('#include <project_vertex>', '#include <project_vertex>\n  vRingW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
      sh.fragmentShader = sh.fragmentShader
        .replace('void main() {', 'varying vec3 vRingW; uniform vec3 uPC; uniform float uPR; uniform vec3 uSunW;\nvoid main() {')
        .replace('#include <map_fragment>', `#include <map_fragment>
          vec3 oc = vRingW - uPC; float rb = dot(oc, uSunW); float rdisc = rb * rb - (dot(oc, oc) - uPR * uPR);
          diffuseColor.rgb *= 1.0 - 0.82 * step(rb, 0.0) * smoothstep(0.0, uPR * uPR * 0.03, rdisc);`)
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        totalEmissiveRadiance *= diffuseColor.rgb;`);
    };
    this.ring = new THREE.Mesh(undefined, this.ringMat);
    this.ring.renderOrder = 1;
    this.planetRoot.add(this.ring);

    // Io-style volcano plumes
    this._plumeTex = this._keep(new THREE.CanvasTexture(genPlumeCanvas()));
    this._plumeTex.colorSpace = THREE.SRGBColorSpace;
    this.plumeMat = this._keep(new THREE.SpriteMaterial({ map: this._plumeTex, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, transparent: true }));
    this.plumes = [];
    for (let i = 0; i < 4; i++) {
      const s = new THREE.Sprite(this.plumeMat);
      s.visible = false;
      this.planetRoot.add(s);
      this.plumes.push(s);
    }
  }

  _buildStage() {
    this.stage = new THREE.Group();
    this.root.add(this.stage);
    const segs = 150;
    // top surface
    const topGeo = this._keep(sweep([[-HALF_W, 0], [HALF_W, 0]], TRACK_FRONT, TRACK_BACK, segs));
    this.trackMat = this._keep(new THREE.MeshStandardMaterial({ roughness: 0.55, metalness: 0.0 }));
    this.trackTop = new THREE.Mesh(topGeo, this.trackMat);
    this.trackTop.receiveShadow = true;
    this.stage.add(this.trackTop);

    // body: bevelled skirt + underside (thin slab floating in the air)
    const prof = [[HALF_W, 0], [HALF_W + 0.42, -0.36], [HALF_W + 0.28, -0.78], [HALF_W - 0.35, -1.05],
      [-HALF_W + 0.35, -1.05], [-HALF_W - 0.28, -0.78], [-HALF_W - 0.42, -0.36], [-HALF_W, 0]];
    const bodyGeo = this._keep(sweep(prof, TRACK_FRONT, TRACK_BACK, segs, { smoothN: false }));
    // vertex colours: lighter near the top, darker underneath
    const p = bodyGeo.attributes.position, cols = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) {
      const yRel = p.getY(i) - bendY(p.getZ(i));
      const k = 0.5 + 0.5 * clamp01(1 + yRel / 1.05);
      cols[i * 3] = cols[i * 3 + 1] = cols[i * 3 + 2] = k;
    }
    bodyGeo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    this.bodyMat = this._keep(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, emissive: 0x000000 }));
    this.trackBody = new THREE.Mesh(bodyGeo, this.bodyMat);
    this.stage.add(this.trackBody);

    // glowing rounded rails
    this._railTex = this._keep(new THREE.CanvasTexture(genRailCanvas()));
    this._railTex.wrapS = this._railTex.wrapT = THREE.RepeatWrapping;
    this._railTex.repeat.set(1, 2);
    this.railMat = this._keep(new THREE.MeshStandardMaterial({ roughness: 0.35, metalness: 0.0, emissiveMap: this._railTex, emissiveIntensity: 1.0 }));
    for (const sx of [-1, 1]) {
      const circ = [];
      const r = 0.2, cx = sx * (HALF_W + 0.04), cy = 0.06;
      for (let k = 0; k <= 12; k++) { const a = -k / 12 * Math.PI * 2; circ.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]); }
      const g = this._keep(sweep(circ, TRACK_FRONT, TRACK_BACK, segs, { vTile: 8 }));
      const m = new THREE.Mesh(g, this.railMat);
      this.stage.add(m);
    }
    // bulbs riding the rails (scroll -> speed)
    this._bulbSpacing = 4;
    this._bulbWrap = 52 * this._bulbSpacing;
    this._bulbGeo = this._keep(new THREE.SphereGeometry(0.13, 10, 6));
    this.bulbMat = this._keep(new THREE.MeshBasicMaterial({ color: 0xffffff }));
    this.bulbs = new THREE.InstancedMesh(this._bulbGeo, this.bulbMat, 104);
    this.bulbs.frustumCulled = false;
    this.stage.add(this.bulbs);

    // soft under-glow beside the stage edges (reads as "hovering")
    this._glowTex = this._keep(new THREE.CanvasTexture(genGlowCanvas()));
    const glowGeo = this._keep(sweep([[-11, -1.3], [11, -1.3]], TRACK_FRONT, -95, 60));
    this.glowMat = this._keep(new THREE.MeshBasicMaterial({ map: this._glowTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.55 }));
    this.underGlow = new THREE.Mesh(glowGeo, this.glowMat);
    this.underGlow.renderOrder = 2;
    this.stage.add(this.underGlow);
  }

  _buildScenery() {
    this.scenery = new THREE.Group();
    this.root.add(this.scenery);

    // clouds: puffs as instanced smooth low-poly spheres
    this._cloudGeo = this._keep(new THREE.SphereGeometry(1, 12, 8));
    this.cloudMat = this._keep(new THREE.MeshLambertMaterial({ color: 0xffffff, emissive: 0x8899bb, emissiveIntensity: 0.35 }));
    this.maxPuffs = 50 * 6;
    this.clouds = new THREE.InstancedMesh(this._cloudGeo, this.cloudMat, this.maxPuffs);
    this.clouds.frustumCulled = false;
    this.clouds.count = 0;
    this.scenery.add(this.clouds);

    // floating rocks / asteroids
    this._rockGeo = this._keep(displace(new THREE.IcosahedronGeometry(1, 1), 77, 0.28, 1.4));
    this.rockMat = this._keep(new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true }));
    this.maxRocks = 70;
    this.rocks = new THREE.InstancedMesh(this._rockGeo, this.rockMat, this.maxRocks);
    this.rocks.frustumCulled = false;
    this.rocks.count = 0;
    this.scenery.add(this.rocks);

    // little floating islands (earth): rock cone + grass + tree, merged with vertex colours
    const rock = displace(new THREE.ConeGeometry(1, 1.8, 8, 2).rotateX(Math.PI).translate(0, -0.9, 0), 5, 0.15, 1.2);
    const grass = new THREE.CylinderGeometry(1.08, 1.0, 0.3, 8).translate(0, 0.05, 0);
    const tree = new THREE.ConeGeometry(0.36, 1.0, 6).translate(0.3, 0.75, 0.15);
    const tree2 = new THREE.ConeGeometry(0.26, 0.7, 6).translate(-0.35, 0.55, -0.2);
    const trunk = new THREE.CylinderGeometry(0.07, 0.07, 0.3, 5).translate(0.3, 0.3, 0.15);
    this._islandGeo = this._keep(mergeColored([
      { geo: rock, color: '#a0785a' }, { geo: grass, color: '#57c75a' }, { geo: tree, color: '#2f9e48' },
      { geo: tree2, color: '#3fb456' }, { geo: trunk, color: '#7a5236' },
    ]));
    this.islandMat = this._keep(new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }));
    this.islands = new THREE.InstancedMesh(this._islandGeo, this.islandMat, 12);
    this.islands.frustumCulled = false;
    this.islands.count = 0;
    this.scenery.add(this.islands);

    // dust / ring particles (GPU scrolled)
    const nd = 2400, R = rng(4242);
    const tr = new Float32Array(nd * 3), sz = new Float32Array(nd);
    for (let i = 0; i < nd; i++) {
      const side = R() < 0.5 ? -1 : 1;
      tr[i * 3] = side * (5 + Math.pow(R(), 0.7) * 55);
      tr[i * 3 + 1] = -14 + R() * 20;
      tr[i * 3 + 2] = R() * SCN_W;
      sz[i] = 0.08 + R() * 0.22;
    }
    const dg = this._keep(new THREE.BufferGeometry());
    dg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(nd * 3), 3));
    dg.setAttribute('aTrack', new THREE.BufferAttribute(tr, 3));
    dg.setAttribute('aSize', new THREE.BufferAttribute(sz, 1));
    dg.setAttribute('aColor', new THREE.BufferAttribute(new Float32Array(nd * 3), 3));
    this._dustGeo = dg;
    this.dustMat = this._keep(new THREE.ShaderMaterial({
      vertexShader: DUST_VS, fragmentShader: DUST_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      fog: false, toneMapped: false, uniforms: { uDist: { value: 0 }, uTime: { value: 0 }, uPR: { value: 1 } },
    }));
    this.dust = new THREE.Points(dg, this.dustMat);
    this.dust.frustumCulled = false;
    this.scenery.add(this.dust);

    this._cloudData = [];
    this._rockData = [];
    this._islandData = [];
  }

  // ───────────────────────── per level
  // Baked on the GPU (planetbake.js), cached LRU with a pixel budget (a 4096² run planet is big).
  // opts: { meridian, layer: 'surface'|'clouds', clouds: 0..1 (paint Earth's clouds into the surface) }
  _planetTexture(key, style, colors, size = 1024, opts = {}) {
    const { meridian = false, layer = 'surface', clouds = 0 } = opts;
    const ck = `${key}|${size}|${meridian ? 'm' : ''}|${layer}|${clouds}`;
    let ent = this._texCache.get(ck);
    if (ent) { this._texCache.delete(ck); this._texCache.set(ck, ent); return ent.texture; }
    const id = key.replace(/^body:/, '');
    ent = bakePlanet(this.renderer, { style, colors, seed: hashStr(key), width: size, meridian, layer, clouds, fx: fxFor(id, style), anisotropy: this._maxAniso });
    this._texCache.set(ck, ent);
    // LRU: drop the oldest textures nothing is using until we're under budget
    const px = () => { let s = 0; for (const e of this._texCache.values()) s += e.width * e.height; return s; };
    const BUDGET = 4096 * 2048 * 1.75;
    if (px() > BUDGET) {
      const used = new Set([this._pu.map.value, this._su.map.value, ent.texture]);
      for (const b of this._bodyList) if (b.mat.uniforms.map) used.add(b.mat.uniforms.map.value);
      for (const [k0, e0] of this._texCache) {
        if (used.has(e0.texture)) continue;
        this._texCache.delete(k0); e0.dispose();
        if (px() <= BUDGET) break;
      }
    }
    return ent.texture;
  }

  _ringTexture(key, colors, thin = false) {
    let tex = this._ringTex.get(key);
    if (!tex) {
      tex = new THREE.CanvasTexture(genRingCanvas(colors, hashStr(key), thin));
      tex.anisotropy = this._maxAniso;
      tex.colorSpace = THREE.SRGBColorSpace;
      this._ringTex.set(key, tex);
    }
    return tex;
  }

  _disposeLevelRes() {
    for (const r of this._levelRes) r.dispose();
    this._levelRes.length = 0;
  }

  setLevel(level, mode = 'run') {
    const sameLevel = this.level && this.level.id === level.id;
    this.level = level;
    this.mode = mode === 'menu' ? 'menu' : 'run';
    const P = level.planet || {}, S = level.sky || {}, T = level.track || {};
    const theme = level.theme || level.id;
    this.theme = theme;

    // ---- sky
    const top = new THREE.Color(S.top || '#6ec6ff'), bottom = new THREE.Color(S.bottom || '#d8f1ff');
    this.skyMat.uniforms.uTop.value.copy(top);
    this.skyMat.uniforms.uBottom.value.copy(bottom);
    this.skyMat.uniforms.uHorizon.value.copy(bottom).lerp(new THREE.Color(P.atmosphere || S.fog || S.bottom || '#ffffff'), 0.5);
    this.skyMat.uniforms.uNebula.value = S.stars ? 1 : 0;
    this.skyMat.uniforms.uNebA.value.set(P.atmosphere || (P.colors && P.colors[0]) || '#8060ff');
    this.skyMat.uniforms.uNebB.value.set('#6a4cff');
    this.stars.visible = !!S.stars;
    this.scene.background = bottom.clone();
    this._fog.color.set(S.fog || S.bottom || '#cbeaff');
    this._fog.near = S.fogNear ?? 60;
    this._fog.far = S.fogFar ?? 175;

    // ---- lights
    this.sun.color.set(S.sunColor || '#ffffff');
    this.sun.intensity = S.sunIntensity ?? 2.2;
    this.hemi.color.set(S.ambient || '#ffffff');
    this.hemi.groundColor.set(S.ambient || '#ffffff').lerp(new THREE.Color((P.colors && P.colors[0]) || '#556'), 0.5).multiplyScalar(0.55);
    this.hemi.intensity = S.ambientIntensity ?? 0.9;

    // ---- planet
    const pColors = P.colors && P.colors.length ? P.colors : ['#888888', '#666666', '#aaaaaa'];
    const pStyle = P.style || 'rocky';
    const meridian = this.mode === 'run' && (pStyle === 'gas' || pStyle === 'venus');
    const fx = fxFor(level.id, pStyle);
    const run = this.mode === 'run';
    const ptex = this._planetTexture(level.id, pStyle, pColors, run ? 4096 : 2048, { meridian });
    this._pu.map.value = ptex;
    this._pu.uBump.value = fx.bump * 0.035;
    this._pu.uDetailK.value = run ? fx.detail : fx.detail * 0.5;
    this._pu.uEmis.value = pStyle === 'lava' ? 0.22 : pStyle === 'clouds' ? 0.18 : 0.07;
    // the planet's sun: low and from the side the sky's sun is on (menu: front-left, shows a terminator)
    const sunDef = (S.bodies || []).find((b) => b.ref === 'sun');
    const side = sunDef && sunDef.x > 0 ? 1 : -1;
    this._lightU.uLightDir.value.set(run ? 0.8 * side : -0.78, run ? 0.4 : 0.36, run ? 0.45 : 0.52).normalize();
    const sk = new THREE.Color(S.sunColor || '#fff4e0');
    this._lightU.uLightCol.value.copy(sk).multiplyScalar(1.05 * (S.sunIntensity ?? 2.2) / 2.2);
    this._lightU.uAmbCol.value.set(S.ambient || '#b8b0ff').multiplyScalar(0.17 * (S.ambientIntensity ?? 0.9));
    // Earth: a separate cloud shell (+ soft cloud shadows on the ground)
    const shell = pStyle === 'earth';
    this.cloudShell.visible = shell;
    this._pu.uCloudShadow.value = shell ? 0.3 : 0;
    if (shell) {
      const ctex = this._planetTexture(level.id, pStyle, pColors, 2048, { layer: 'clouds', meridian: run });
      this._su.map.value = ctex;
      this._pu.uCloudMap.value = ctex;
      this.cloudShell.scale.setScalar(run ? 1.006 : 1.012);
    }
    if (!sameLevel) {
      this._disposeLevelRes();
      const style = pStyle;
      // geometry: potato moons get a lumpy one
      if (style === 'potato') {
        const g = displace(new THREE.SphereGeometry(1, 128, 64), hashStr(level.id), 0.16, 1.1);
        g.scale(1.0, 0.86, 1.12);
        this.planetMesh.geometry = g;
        this._levelRes.push(g);
      } else {
        this.planetMesh.geometry = this._sphereGeo;
      }
      // atmosphere
      const atmo = P.atmosphere;
      this.rim.visible = this.halo.visible = !!atmo;
      if (atmo) { this.rimMat.uniforms.uColor.value.set(atmo); this.haloMat.uniforms.uColor.value.set(atmo); }
      // rings
      if (P.rings) {
        const inner = P.rings.inner || 1.3, outer = P.rings.outer || 2.2;
        const rg = new THREE.RingGeometry(inner, outer, 160, 1);
        const pa = rg.attributes.position, ua = rg.attributes.uv;
        for (let i = 0; i < pa.count; i++) {
          const r = Math.hypot(pa.getX(i), pa.getY(i));
          ua.setXY(i, (r - inner) / (outer - inner), 0.5);
        }
        this.ring.geometry = rg;
        this._levelRes.push(rg);
        this.ringMat.map = this._ringTexture(level.id, P.rings.colors || ['#f4e2b8', '#c8a878'], outer - inner < 0.5);
        this.ringMat.needsUpdate = true;
        this.ring.visible = true;
      } else {
        this.ring.visible = false;
      }
      this._rings = P.rings || null;
      this._buildBodies(S.bodies || [], S);
    }
    this._spin = P.spin ?? 1;
    this._layoutPlanet(true);

    // plumes (io / lava worlds)
    const plumes = P.style === 'lava';
    for (const s of this.plumes) s.visible = plumes;
    if (plumes) this._placePlumes();

    // rainbow
    const sc = SCENERY[theme];
    this.rainbow.visible = !!(sc && sc.rainbow);
    if (sc && sc.rainbow) this.rainbowMat.uniforms.uAlpha.value = sc.rainbow;

    // ---- stage
    if (!sameLevel || !this.trackMat.map) {
      if (this.trackMat.map) this.trackMat.map.dispose();
      const tt = new THREE.CanvasTexture(genTrackCanvas({ color: T.color || '#8e5bd6', edge: T.edge || '#c39bff', stripe: T.stripe || '#ffffff' }));
      tt.colorSpace = THREE.SRGBColorSpace;
      tt.wrapS = THREE.ClampToEdgeWrapping; tt.wrapT = THREE.RepeatWrapping;
      tt.anisotropy = this._maxAniso;
      this.trackMat.map = tt;
      this.trackMat.needsUpdate = true;
    }
    const tc = new THREE.Color(T.color || '#8e5bd6');
    this.bodyMat.color.copy(tc).multiplyScalar(0.85);
    this.bodyMat.emissive.copy(tc).multiplyScalar(0.12);
    const ec = new THREE.Color(T.edge || '#c39bff');
    this.railMat.color.copy(ec);
    this.railMat.emissive.copy(ec).multiplyScalar(0.7);
    this.bulbMat.color.copy(ec).lerp(new THREE.Color('#ffffff'), 0.6);
    this.glowMat.color.copy(ec);
    this.stage.visible = this.mode === 'run';

    // ---- scenery
    this._setupScenery(level, theme);
    this.scenery.visible = this.mode === 'run';
    this.update(0, 0, this._lastDist || 0);
  }

  _buildBodies(list, S) {
    for (const b of this._bodyList) {
      this.bodies.remove(b.mesh); if (b.ring) this.bodies.remove(b.ring); if (b.glow) this.bodies.remove(b.glow);
      b.mat.dispose(); if (b.ringMat) b.ringMat.dispose(); if (b.glowMat) b.glowMat.dispose();
    }
    this._bodyList = [];
    for (const def of list) {
      const ref = def.ref || 'moon';
      const size = def.size ?? 0.2;
      const entry = { def, mesh: null, mat: null };
      if (ref === 'sun') {
        entry.mat = new THREE.ShaderMaterial({
          vertexShader: BILL_VS, fragmentShader: SUN_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
          fog: false, toneMapped: false,
          uniforms: { uCenter: { value: new THREE.Vector3() }, uScale: { value: 1 }, uColor: { value: new THREE.Color(S.sunColor || '#fff4e0').lerp(new THREE.Color('#ffc860'), 0.45) } },
        });
        entry.mesh = new THREE.Mesh(this._quadGeo, entry.mat);
        entry.sun = true;
        entry.mesh.renderOrder = -800;
      } else {
        const look = BODY_LOOKS[ref] || DEFAULT_LOOK;
        const tex = this._planetTexture('body:' + ref, look.style, look.colors, 1024, { clouds: look.style === 'earth' ? 0.9 : 0 });
        entry.mat = new THREE.ShaderMaterial({
          vertexShader: BODY_VS, fragmentShader: BODY_FS, fog: false, toneMapped: false,
          uniforms: {
            map: { value: tex }, uCenter: { value: new THREE.Vector3() }, uScale: { value: 1 },
            uSun: { value: this._sunDir.clone() }, uRim: { value: new THREE.Color(look.atmo || '#ffffff') },
            uRimK: { value: look.atmo ? 0.9 : 0.25 }, uAmb: { value: 0.32 },
            uLimb: { value: look.style === 'gas' ? 1 : look.style === 'venus' ? 0.6 : 0.15 },
          },
        });
        if (look.atmo) {   // soft glow around bodies with an atmosphere
          entry.glowMat = new THREE.ShaderMaterial({
            vertexShader: BILL_VS, fragmentShader: GLOW_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
            fog: false, toneMapped: false,
            uniforms: { uCenter: entry.mat.uniforms.uCenter, uScale: { value: 1 }, uColor: { value: new THREE.Color(look.atmo) }, uK: { value: 0.55 } },
          });
          entry.glow = new THREE.Mesh(this._quadGeo, entry.glowMat);
          entry.glow.frustumCulled = false;
          entry.glow.renderOrder = -860;
          this.bodies.add(entry.glow);
        }
        entry.mesh = new THREE.Mesh(this._bodyGeo, entry.mat);
        entry.mesh.rotation.set(0.25, 0, 0.15);
        entry.mesh.renderOrder = -850;
        if (look.rings) {
          entry.ringMat = new THREE.ShaderMaterial({
            vertexShader: BODY_VS, fragmentShader: RINGB_FS, transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false, toneMapped: false,
            uniforms: {
              map: { value: this._ringTexture('body:' + ref, look.rings.colors, look.rings.outer - look.rings.inner < 0.5) }, uCenter: entry.mat.uniforms.uCenter, uScale: entry.mat.uniforms.uScale,
              uInner: { value: look.rings.inner }, uOuter: { value: look.rings.outer },
              uSun: { value: this._sunDir }, uRim: { value: new THREE.Color() }, uRimK: { value: 0 }, uAmb: { value: 1 },
            },
          });
          entry.ring = new THREE.Mesh(this._bodyRingGeo, entry.ringMat);
          entry.ring.rotation.set(-Math.PI / 2 + 0.42, 0, 0.3);
          entry.ring.renderOrder = -840;
          entry.ring.frustumCulled = false;
          this.bodies.add(entry.ring);
        }
      }
      entry.mesh.frustumCulled = false;
      entry.size = size;
      this.bodies.add(entry.mesh);
      this._bodyList.push(entry);
    }
  }

  // camera-like reference for placing things: game uses CAMERA with fov widened in portrait
  _viewInfo() {
    this.renderer.getSize(this._size);
    const aspect = this._size.y > 0 ? this._size.x / this._size.y : 1.6;
    const fov = aspect < 1 ? CAMERA.fov + (1 - aspect) * 34 : CAMERA.fov;
    const tanV = Math.tan(fov * DEG / 2);
    return { aspect, tanV, tanH: tanV * aspect };
  }

  _layoutPlanet(force) {
    const vi = this._viewInfo();
    if (!force && Math.abs(vi.aspect - this._aspect) < 1e-3) return;
    this._aspect = vi.aspect;
    const cam = CAMERA.pos;
    const pitch0 = Math.atan2(CAMERA.lookAt[1] - cam[1], cam[2] - CAMERA.lookAt[2]);
    let dist, elev, radius;
    if (this.mode === 'run') {
      ({ dist, elev, radius } = RUN_PLANET);
      this.planetTilt.rotation.set(0, 0, -Math.PI / 2);       // spin axis along +x: surface scrolls toward us
      this.planetMesh.rotation.x = 0;
      if (this._rings) this.ring.rotation.set(-Math.PI / 2 + RUN_RING_TILT, 0, 0.0);
    } else {
      const H = Math.atan(vi.tanH);
      const outer = this._rings ? (this._rings.outer || 2.2) : 1.12;
      const ang = Math.min(MENU_PLANET.maxAngle * (vi.aspect < 1 ? 1.05 : 1), (0.9 * H) / outer, (this._rings ? 1.6 : 1) * Math.atan(vi.tanV) * 0.6);
      dist = MENU_PLANET.dist;
      radius = dist * Math.sin(ang);
      elev = pitch0 - Math.atan(0.27 * vi.tanV);
      this.planetTilt.rotation.set(0.32, 0, 0.14);
      if (this._rings) this.ring.rotation.set(-Math.PI / 2 + 0.32 + 0.12, 0, 0.14);
    }
    this.planetRoot.position.set(cam[0], cam[1] + Math.sin(elev) * dist, cam[2] - Math.cos(elev) * dist);
    this.planetRoot.scale.setScalar(radius);
    this._ringU.uPC.value.copy(this.planetRoot.position);
    this._ringU.uPR.value = radius;
    // atmosphere halo thickness reads better a bit thinner on the huge run planet
    this.halo.scale.setScalar(this.mode === 'run' ? 1.06 : 1.1);
    this.haloMat.uniforms.uK.value = this.mode === 'run' ? 0.3 : 0.42;
    this.haloMat.uniforms.uStrength.value = this.mode === 'run' ? 0.85 : 1.0;
    this.rimMat.uniforms.uStrength.value = this.mode === 'run' ? 0.4 : 0.9;
    this._layoutBodies(vi, pitch0);
    if (this.plumes[0].visible) this._placePlumes();
  }

  _layoutBodies(vi, pitch0) {
    const D = 100;
    for (const b of this._bodyList) {
      const d = b.def;
      const az = Math.atan((d.x ?? 0) * Math.min(vi.tanH, 1.2) * 0.85);
      // y: 0 = just above the planet's limb (run) / screen middle (menu); 1 = top of screen
      const base = this.mode === 'run' ? 2.5 * DEG : pitch0 + 4 * DEG;
      const topE = pitch0 + Math.atan(vi.tanV) - 3 * DEG;
      const el = base + (topE - base) * Math.min(1, Math.max(0, (d.y ?? 0.35) * 1.15));
      const dir = this._tmpV.set(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el));
      const angR = b.sun ? (0.6 + b.size * 12) * DEG / 0.22 : b.size * 16 * DEG;
      const u = b.mat.uniforms;
      u.uCenter.value.copy(dir).multiplyScalar(D);
      u.uScale.value = D * Math.tan(Math.min(angR, 40 * DEG));
      if (b.glowMat) b.glowMat.uniforms.uScale.value = u.uScale.value * 1.55;
    }
  }

  _placePlumes() {
    // put plumes on the visible limb (as seen from the camera), they don't spin
    const c = this.planetRoot.position;
    const toCam = this._tmpV.set(CAMERA.pos[0] - c.x, CAMERA.pos[1] - c.y, CAMERA.pos[2] - c.z).normalize();
    const up = new THREE.Vector3(0, 1, 0);
    const limbUp = up.clone().sub(toCam.clone().multiplyScalar(up.dot(toCam))).normalize();
    const side = new THREE.Vector3().crossVectors(limbUp, toCam).normalize();
    const angles = this.mode === 'run' ? [-0.5, -0.18, 0.28, 0.62] : [-1.1, -0.45, 0.35, 1.0];
    this.plumes.forEach((s, i) => {
      const a = angles[i];
      const n = limbUp.clone().multiplyScalar(Math.cos(a)).add(side.clone().multiplyScalar(Math.sin(a))).normalize();
      // pull slightly toward camera so they are in front of the limb
      n.add(toCam.clone().multiplyScalar(0.06)).normalize();
      const h = (this.mode === 'run' ? 0.05 : 0.14) * (0.8 + (i % 2) * 0.4);
      s.position.copy(n).multiplyScalar(1 + h * 0.35);
      s.scale.set(h * 1.1, h, 1);
      s.material.rotation = 0;
    });
  }

  _setupScenery(level, theme) {
    const R = rng(hashStr(level.id + ':scenery'));
    const sc = SCENERY[theme];
    const space = !sc;
    const P = level.planet || {};
    const pal = (P.colors || ['#888888']).map((c) => new THREE.Color(c));

    // clouds
    this._cloudData.length = 0;
    const nClouds = sc ? sc.clouds : 0;
    for (let c = 0; c < nClouds; c++) {
      const bridge = sc.cloudBridge && c < 32;
      const side = c % 2 ? 1 : -1;
      const cd = {
        x: bridge ? side * (HALF_W + 1.2 + R() * 3.5) : side * (9 + R() * 40),
        y: bridge ? -1.5 - R() * 1.2 : (sc.cloudBridge ? -16 + R() * 18 : -15 + R() * 9),
        d: R() * SCN_W,
        s: bridge ? 0.95 + R() * 0.75 : 1.8 + R() * 3.2,
        drift: (R() - 0.5) * 0.6,
        puffs: [],
      };
      const np = 4 + ((R() * 3) | 0);
      for (let k = 0; k < np; k++) {
        const t = np === 1 ? 0 : k / (np - 1) - 0.5;
        cd.puffs.push([t * 2.6 + (R() - 0.5) * 0.6, (R() - 0.3) * 0.5 + (0.5 - Math.abs(t)) * 0.9, (R() - 0.5) * 1.6, 0.6 + R() * 0.55 + (0.5 - Math.abs(t)) * 0.5]);
      }
      this._cloudData.push(cd);
    }
    let pi = 0;
    const white = new THREE.Color('#ffffff'), pink = new THREE.Color('#ffe0f0'), blue = new THREE.Color('#e6f2ff');
    for (const cd of this._cloudData) for (let k = 0; k < cd.puffs.length && pi < this.maxPuffs; k++) {
      const tint = theme === 'sky' ? (R() < 0.3 ? pink : R() < 0.5 ? blue : white) : white;
      this.clouds.setColorAt(pi++, tint);
    }
    this.clouds.count = pi;
    if (this.clouds.instanceColor) this.clouds.instanceColor.needsUpdate = true;
    this.cloudMat.emissive.set(level.sky && level.sky.bottom || '#8899bb');
    this.cloudMat.emissiveIntensity = theme === 'sky' ? 0.45 : 0.35;

    // islands (earth)
    this._islandData.length = 0;
    const nIsl = sc ? sc.islands : 0;
    for (let k = 0; k < nIsl; k++) {
      const side = k % 2 ? 1 : -1;
      this._islandData.push({ x: side * (8 + R() * 26), y: -5 - R() * 7, d: (k + R() * 0.6) / nIsl * SCN_W, s: 0.9 + R() * 1.4, ry: R() * 6, bob: R() * 6 });
    }
    this.islands.count = nIsl;

    // rocks (space)
    this._rockData.length = 0;
    const nRocks = space ? (theme === 'saturn' ? 64 : 36) : 0;
    const icy = theme === 'saturn' || P.style === 'ice' || P.style === 'gas';
    for (let k = 0; k < nRocks; k++) {
      const side = k % 2 ? 1 : -1;
      const near = R() < 0.35;
      const rd = {
        x: side * (near ? 5.8 + R() * 5 : 11 + R() * 34),
        y: near ? -3 - R() * 4 : -13 + R() * 16,
        d: R() * SCN_W,
        s: near ? 0.3 + R() * 0.5 : 0.6 + R() * 1.9,
        rx: R() * 6, ry: R() * 6, sp: (R() - 0.5) * 1.2,
      };
      this._rockData.push(rd);
      const base = pal[1 + ((R() * (pal.length - 1)) | 0)] || pal[0];
      const col = base.clone();
      if (icy) col.lerp(new THREE.Color('#e8f0ff'), 0.45);
      col.multiplyScalar(0.75 + R() * 0.35);
      this.rocks.setColorAt(k, col);
    }
    this.rocks.count = nRocks;
    if (this.rocks.instanceColor) this.rocks.instanceColor.needsUpdate = true;

    // dust / ring particles
    const dustOn = space;
    this.dust.visible = dustOn;
    if (dustOn) {
      const ca = this._dustGeo.attributes.aColor, tr = this._dustGeo.attributes.aTrack;
      const ring = theme === 'saturn' || (P.rings && P.rings.colors);
      const rc = ring ? (P.rings ? P.rings.colors : ['#f4e2b8', '#c8a878']).map((c) => new THREE.Color(c)) : null;
      const count = ring ? 2400 : 700;
      const tmp = new THREE.Color();
      for (let i = 0; i < 2400; i++) {
        if (ring) tmp.copy(rc[i % rc.length]).multiplyScalar(0.55 + R() * 0.4);
        else tmp.copy(pal[i % pal.length]).lerp(white, 0.5).multiplyScalar(0.35 + R() * 0.3);
        ca.setXYZ(i, tmp.r, tmp.g, tmp.b);
        // ring particles: flatten into a sheet slightly below the stage
        const side = R() < 0.5 ? -1 : 1;
        if (ring) tr.setXYZ(i, side * (4.6 + Math.pow(R(), 0.8) * 60), -3.2 - R() * 2.2 - Math.pow(R(), 3) * 4, tr.getZ(i));
        else tr.setXYZ(i, side * (5 + Math.pow(R(), 0.7) * 55), -14 + R() * 20, tr.getZ(i));
      }
      ca.needsUpdate = true; tr.needsUpdate = true;
      this._dustGeo.setDrawRange(0, count);
    }
  }

  // ───────────────────────── per frame
  update(dt, speed, distance) {
    this.time += dt;
    this._lastDist = distance;
    const t = this.time;
    this._layoutPlanet(false);

    // planet spin
    const w = this.mode === 'run' ? Math.max(0, speed) * SPIN_RUN * this._spin : (SPIN_MENU + 0.004 * speed) * this._spin;
    this.planetMesh.rotation.y += dt * w;
    if (this.cloudShell.visible) {
      this.cloudShell.rotation.y += dt * (w * 1.18 + 0.006);
      this._pu.uCloudOff.value = pmod(this.planetMesh.rotation.y - this.cloudShell.rotation.y, Math.PI * 2) / (Math.PI * 2);
    }
    if (this.ring.visible) this.ring.rotation.z += dt * 0.004;

    const pr = this.renderer.getPixelRatio();
    this.starMat.uniforms.uTime.value = t;
    this.starMat.uniforms.uPR.value = pr;
    for (const b of this._bodyList) if (!b.sun) b.mesh.rotation.y += dt * 0.05;
    if (this.plumes[0].visible) for (let i = 0; i < this.plumes.length; i++) this.plumes[i].material.opacity = 0.75 + 0.25 * Math.sin(t * 2.3 + i * 1.7);

    if (this.rainbow.visible) {
      const vi = this._viewInfo();
      const az = Math.atan(-0.45 * Math.min(vi.tanH, 1.2));
      const el = this.mode === 'run' ? -2 * DEG : -12 * DEG;
      this.rainbowMat.uniforms.uCenter.value.set(Math.sin(az) * 100, Math.sin(el) * 100, -Math.cos(az) * 100);
      this.rainbowMat.uniforms.uScale.value = 100 * Math.tan(22 * DEG);
    }

    if (this.mode !== 'run') return;

    // stage scroll
    if (this.trackMat.map) this.trackMat.map.offset.y = pmod(distance / TILE, 1);
    this._railTex.offset.y = pmod(distance / 4, 1);

    const M = this._tmpM, Q = this._tmpQ, V = this._tmpV, Sc = this._tmpS, E = this._tmpE;
    // bulbs
    const bw = this._bulbWrap, sp = this._bulbSpacing;
    for (let k = 0; k < 52; k++) {
      const z = TRACK_FRONT - pmod(k * sp - distance, bw);
      const y = 0.25 + bendY(z);
      Q.identity(); Sc.set(1, 1, 1);
      V.set(-HALF_W - 0.04, y, z); M.compose(V, Q, Sc); this.bulbs.setMatrixAt(k * 2, M);
      V.set(HALF_W + 0.04, y, z); M.compose(V, Q, Sc); this.bulbs.setMatrixAt(k * 2 + 1, M);
    }
    this.bulbs.instanceMatrix.needsUpdate = true;

    // clouds
    let pi = 0;
    for (let c = 0; c < this._cloudData.length; c++) {
      const cd = this._cloudData[c];
      const zc = SCN_FRONT - pmod(cd.d - distance, SCN_W);
      const grow = smooth(SCN_BACK, SCN_BACK + 26, zc) * smooth(SCN_FRONT, SCN_FRONT - 4, zc);
      const xo = Math.sin(t * 0.15 + c) * 0.8 + cd.drift * t * 0.0;
      for (let k = 0; k < cd.puffs.length; k++) {
        const p = cd.puffs[k];
        const z = zc + p[2] * cd.s;
        V.set(cd.x + xo + p[0] * cd.s, cd.y + p[1] * cd.s + bendY(z) + Math.sin(t * 0.6 + c + k) * 0.08, z);
        const s = p[3] * cd.s * grow;
        Sc.set(s, s * 0.78, s);
        Q.identity();
        M.compose(V, Q, Sc);
        this.clouds.setMatrixAt(pi++, M);
      }
    }
    if (pi) this.clouds.instanceMatrix.needsUpdate = true;

    // islands
    for (let k = 0; k < this._islandData.length; k++) {
      const d = this._islandData[k];
      const z = SCN_FRONT - pmod(d.d - distance, SCN_W);
      const grow = smooth(SCN_BACK, SCN_BACK + 26, z) * smooth(SCN_FRONT, SCN_FRONT - 4, z);
      V.set(d.x, d.y + bendY(z) + Math.sin(t * 0.8 + d.bob) * 0.25, z);
      E.set(0, d.ry + t * 0.05, 0); Q.setFromEuler(E);
      Sc.setScalar(d.s * grow);
      M.compose(V, Q, Sc);
      this.islands.setMatrixAt(k, M);
    }
    if (this._islandData.length) this.islands.instanceMatrix.needsUpdate = true;

    // rocks
    for (let k = 0; k < this._rockData.length; k++) {
      const d = this._rockData[k];
      const z = SCN_FRONT - pmod(d.d - distance, SCN_W);
      const grow = smooth(SCN_BACK, SCN_BACK + 26, z) * smooth(SCN_FRONT, SCN_FRONT - 4, z);
      V.set(d.x, d.y + bendY(z) + Math.sin(t * 0.7 + d.rx) * 0.2, z);
      E.set(d.rx + t * d.sp, d.ry + t * d.sp * 0.7, 0); Q.setFromEuler(E);
      Sc.set(d.s * grow, d.s * grow * 0.8, d.s * grow);
      M.compose(V, Q, Sc);
      this.rocks.setMatrixAt(k, M);
    }
    if (this._rockData.length) this.rocks.instanceMatrix.needsUpdate = true;

    if (this.dust.visible) {
      this.dustMat.uniforms.uDist.value = distance % 100000;
      this.dustMat.uniforms.uTime.value = t;
      this.dustMat.uniforms.uPR.value = pr;
    }
  }

  dispose() {
    this._disposeLevelRes();
    for (const b of this._bodyList) { b.mat.dispose(); if (b.ringMat) b.ringMat.dispose(); if (b.glowMat) b.glowMat.dispose(); }
    this._bodyList = [];
    if (this.trackMat.map) this.trackMat.map.dispose();
    for (const t of this._texCache.values()) t.dispose();
    for (const t of this._ringTex.values()) t.dispose();
    this._texCache.clear(); this._ringTex.clear();
    for (const r of this._disposables) if (r && r.dispose) r.dispose();
    this.clouds.dispose(); this.rocks.dispose(); this.islands.dispose(); this.bulbs.dispose();
    this.scene.remove(this.root);
    if (this.scene.fog === this._fog) this.scene.fog = null;
  }
}
