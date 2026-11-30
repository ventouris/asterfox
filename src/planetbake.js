// Asterfox — planet surface "baker".
// Paints a planet's equirectangular surface on the GPU, once per level, into a mipmapped render
// target: RGB = colour, A = height (used as a bump map, so craters / mountains catch the light).
// Every texel is computed from the 3D point it lands on (no seams, no polar pinch), with real
// landmarks for the famous bodies (Olympus Mons, the Great Red Spot, Europa's cracks, ...).
//
//   const rt = bakePlanet(renderer, { style, colors, seed, width, meridian, fx, layer });
//   material.map = rt.texture;   // dispose with rt.dispose()
//
// Imported only by world.js.
import * as THREE from 'three';

export const STYLE_ID = { earth: 0, clouds: 1, rocky: 2, cratered: 3, potato: 3, lava: 4, gas: 5, venus: 6, ice: 7, ocean: 7, cloudLayer: 9 };

// Per-body character.  Keys are level ids / sky-body refs.  Angles in radians.
export const PLANET_FX = {
  earth: { bump: 0.5, detail: 0.22 },
  sky: { bump: 0.7, detail: 0.08 },
  moon: { maria: 1, rays: 0.55, craters: 1.3, bump: 1.6 },
  mercury: { craters: 1.8, rays: 0.7, maria: 0.25, bump: 1.7 },
  venus: { bandFreq: 1.7, contrast: 0.55, turb: 1.4, detail: 0.08, bump: 0 },
  mars: { craters: 0.55, canyon: 1, volcano: 1, cap: 1, capCol: '#fff4ec', bump: 1.1 },
  phobos: { craters: 1.5, big: 1, bump: 1.5 },
  deimos: { craters: 0.8, bump: 1.2 },
  jupiter: { bandFreq: 4.2, contrast: 1.0, turb: 1, storm: [-0.38, 1.1, 0.11, 1], stormCol: '#d0562e', spots: 1, detail: 0.06, bump: 0 },
  io: { bump: 0.9 },
  europa: { lines: 1, craters: 0.15, bump: 0.8 },
  ganymede: { craters: 1, grooves: 1, rays: 0.4, bump: 1.1 },
  callisto: { craters: 2.2, rays: 1.3, bump: 1.6 },
  saturn: { bandFreq: 3.2, contrast: 0.45, turb: 0.45, detail: 0.05, bump: 0 },
  titan: { bandFreq: 1.4, contrast: 0.3, turb: 1.1, cap: 0.7, capCol: '#a8662a', detail: 0.06, bump: 0 },
  enceladus: { stripes: 1, craters: 0.5, lines: 0.25, bump: 0.9 },
  uranus: { bandFreq: 2.2, contrast: 0.16, turb: 0.2, detail: 0.04, bump: 0 },
  titania: { craters: 1.2, canyon: 1, lines: 0, bump: 1.2 },
  neptune: { bandFreq: 2.6, contrast: 0.55, turb: 0.7, storm: [-0.35, 0.6, 0.085, 1], stormCol: '#14248a', spots: 0.8, detail: 0.05, bump: 0 },
  triton: { cells: 1, cap: 1, capCol: '#ffc9d8', lines: 0.25, craters: 0.2, bump: 1.0 },
};
const FX_DEFAULT = {
  craters: 0, maria: 0, rays: 0, grooves: 0, stripes: 0, cap: 0, capCol: '#ffffff', canyon: 0, volcano: 0, lines: 0, cells: 0, big: 0,
  bandFreq: 3, contrast: 0.5, turb: 0.5, storm: [0, 0, 0, 0], stormCol: '#ffffff', spots: 0, bump: 1, detail: 0.3,
};
export function fxFor(id, style) {
  const base = { ...FX_DEFAULT };
  if (style === 'cratered' || style === 'potato') base.craters = 1;
  return { ...base, ...(PLANET_FX[id] || {}) };
}

// ------------------------------------------------------------------ GLSL
const NOISE = /* glsl */`
vec3 mod289(vec3 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 mod289(vec4 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 permute(vec4 x) { return mod289(((x * 34.0) + 1.0) * x); }
vec4 taylorInvSqrt(vec4 r) { return 1.79284291400159 - 0.85373472095314 * r; }
// Simplex 3D noise (Ashima Arts / Stefan Gustavson, MIT)
float snoise(vec3 v) {
  const vec2 C = vec2(1.0 / 6.0, 1.0 / 3.0);
  const vec4 D = vec4(0.0, 0.5, 1.0, 2.0);
  vec3 i = floor(v + dot(v, C.yyy));
  vec3 x0 = v - i + dot(i, C.xxx);
  vec3 g = step(x0.yzx, x0.xyz);
  vec3 l = 1.0 - g;
  vec3 i1 = min(g.xyz, l.zxy);
  vec3 i2 = max(g.xyz, l.zxy);
  vec3 x1 = x0 - i1 + C.xxx;
  vec3 x2 = x0 - i2 + C.yyy;
  vec3 x3 = x0 - D.yyy;
  i = mod289(i);
  vec4 p = permute(permute(permute(i.z + vec4(0.0, i1.z, i2.z, 1.0)) + i.y + vec4(0.0, i1.y, i2.y, 1.0)) + i.x + vec4(0.0, i1.x, i2.x, 1.0));
  float n_ = 0.142857142857;
  vec3 ns = n_ * D.wyz - D.xzx;
  vec4 j = p - 49.0 * floor(p * ns.z * ns.z);
  vec4 x_ = floor(j * ns.z);
  vec4 y_ = floor(j - 7.0 * x_);
  vec4 x = x_ * ns.x + ns.yyyy;
  vec4 y = y_ * ns.x + ns.yyyy;
  vec4 h = 1.0 - abs(x) - abs(y);
  vec4 b0 = vec4(x.xy, y.xy);
  vec4 b1 = vec4(x.zw, y.zw);
  vec4 s0 = floor(b0) * 2.0 + 1.0;
  vec4 s1 = floor(b1) * 2.0 + 1.0;
  vec4 sh = -step(h, vec4(0.0));
  vec4 a0 = b0.xzyw + s0.xzyw * sh.xxyy;
  vec4 a1 = b1.xzyw + s1.xzyw * sh.zzww;
  vec3 p0 = vec3(a0.xy, h.x);
  vec3 p1 = vec3(a0.zw, h.y);
  vec3 p2 = vec3(a1.xy, h.z);
  vec3 p3 = vec3(a1.zw, h.w);
  vec4 norm = taylorInvSqrt(vec4(dot(p0, p0), dot(p1, p1), dot(p2, p2), dot(p3, p3)));
  p0 *= norm.x; p1 *= norm.y; p2 *= norm.z; p3 *= norm.w;
  vec4 m = max(0.6 - vec4(dot(x0, x0), dot(x1, x1), dot(x2, x2), dot(x3, x3)), 0.0);
  m = m * m;
  return 42.0 * dot(m * m, vec4(dot(p0, x0), dot(p1, x1), dot(p2, x2), dot(p3, x3)));
}
vec3 hash33(vec3 p) {
  p = fract(p * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.xxy + p.yxx) * p.zyx);
}`;

const BAKE_VS = /* glsl */`
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

const BAKE_FS = /* glsl */`
precision highp float;
#define PI 3.14159265359
varying vec2 vUv;
uniform vec3 uC0; uniform vec3 uC1; uniform vec3 uC2; uniform vec3 uC3; uniform vec3 uC4;
uniform vec3 uSeed;
uniform float uMer;
uniform float uCraters; uniform float uMaria; uniform float uRays; uniform float uGrooves; uniform float uStripes;
uniform float uCap; uniform vec3 uCapCol; uniform float uCanyon; uniform float uVolcano; uniform float uLines;
uniform float uCells; uniform float uBig; uniform float uCloudMix;
uniform float uBandFreq; uniform float uContrast; uniform float uTurb; uniform float uSpots;
uniform vec4 uStorm; uniform vec3 uStormCol;
${NOISE}

float fbm(vec3 p, int oct) {
  float s = 0.0, a = 0.5, n = 0.0;
  for (int i = 0; i < 8; i++) {
    if (i >= oct) break;
    s += a * snoise(p); n += a;
    p = p * 2.02 + vec3(19.1, 7.3, 3.7);
    a *= 0.5;
  }
  return s / n;
}
float ridged(vec3 p, int oct) {
  float s = 0.0, a = 0.5, n = 0.0;
  for (int i = 0; i < 8; i++) {
    if (i >= oct) break;
    float r = 1.0 - abs(snoise(p));
    s += a * r * r; n += a;
    p = p * 2.03 + vec3(3.1, 17.7, 5.3);
    a *= 0.5;
  }
  return s / n;
}
vec3 warp(vec3 p, float f, float amt) {
  return p + amt * vec3(fbm(p * f + uSeed, 4), fbm(p * f + uSeed + vec3(5.2, 1.3, 7.7), 4), fbm(p * f + uSeed + vec3(9.1, 4.7, 2.3), 4));
}
vec3 ramp5(float t) {
  t = clamp(t, 0.0, 1.0) * 4.0;
  vec3 c = mix(uC0, uC1, clamp(t, 0.0, 1.0));
  c = mix(c, uC2, clamp(t - 1.0, 0.0, 1.0));
  c = mix(c, uC3, clamp(t - 2.0, 0.0, 1.0));
  return mix(c, uC4, clamp(t - 3.0, 0.0, 1.0));
}
float angDist(vec3 a, vec3 b) { return acos(clamp(dot(a, b), -1.0, 1.0)); }
vec3 dirLL(float lat, float lon) { return vec3(-cos(lon) * cos(lat), sin(lat), sin(lon) * cos(lat)); }
float lineN(vec3 q, float w) { return 1.0 - smoothstep(w * 0.3, w, abs(snoise(q))); }

#if STYLE == 2 || STYLE == 3 || STYLE == 7
// Impact craters from a jittered 3D grid. Adds relief to h, returns "fresh crater" brightness (rays).
// Every crater's influence stays < 1 cell, so the 3x3x3 search never clips one (no seams).
float craters(vec3 p, float scale, float density, float amp, inout float h) {
  vec3 q = p * scale;
  vec3 ip = floor(q);
  float rays = 0.0;
  for (int i = -1; i <= 1; i++)
  for (int j = -1; j <= 1; j++)
  for (int k = -1; k <= 1; k++) {
    vec3 c = ip + vec3(float(i), float(j), float(k));
    vec3 r = hash33(c + uSeed);
    if (r.z > density) continue;
    vec3 fp = c + 0.15 + 0.7 * hash33(c.zxy * 1.31 + uSeed.yzx + 17.0);
    float rad = 0.16 + 0.29 * r.x * r.x;
    vec3 dv = q - fp;
    float x = length(dv) / rad;
    if (x > 2.2) continue;
    float bowl = x < 1.0 ? (x * x - 1.0) : 0.0;
    float rim = exp(-(x - 1.0) * (x - 1.0) * 18.0);
    float ej = x > 1.0 ? exp(-(x - 1.0) * 3.5) * 0.15 : 0.0;
    float peak = rad > 0.3 ? exp(-x * x * 45.0) * 0.5 : 0.0;
    h += (bowl * 0.9 + rim * 0.45 + ej + peak) * amp;
    if (r.y > 0.84) {
      vec3 nrm = normalize(fp);
      vec3 t = normalize(cross(nrm, vec3(0.31, 0.95, 0.17)));
      vec3 b = cross(nrm, t);
      float ang = atan(dot(dv, b), dot(dv, t));
      float ray = pow(0.5 + 0.5 * sin(ang * 5.0 + r.x * 40.0), 3.0) * (0.55 + 0.45 * sin(ang * 13.0 + r.y * 30.0));
      rays = max(rays, max(ray * smoothstep(2.2, 0.9, x) * 0.7, smoothstep(1.2, 0.8, x) * 0.45));
    }
  }
  return rays;
}
#endif

// ---------------------------------------------------------------- earth
#if STYLE == 0 || STYLE == 9
float cyclone(vec3 p, vec3 c, float R, float sgn) {
  float d = angDist(p, c);
  if (d > R) return 0.0;
  vec3 t = normalize(cross(c, vec3(0.0, 1.0, 0.0)));
  vec3 b = cross(c, t);
  float ang = atan(dot(p, b), dot(p, t));
  float s = sin(2.0 * ang * sgn + log(d / R + 0.03) * 6.0);
  return smoothstep(-0.1, 0.8, s) * smoothstep(R, R * 0.35, d) * smoothstep(0.0, R * 0.1, d);
}
float earthCloud(vec3 p) {
  vec3 w = p + 0.22 * vec3(fbm(p * 2.0 + uSeed + 3.0, 3), fbm(p * 2.0 + uSeed + 9.0, 3), fbm(p * 2.0 + uSeed + 17.0, 3));
  float c = fbm(w * (uMer > 0.5 ? vec3(3.0) : vec3(2.2, 3.4, 2.2)) + uSeed * 1.7, 6) - 0.06;   // run view: round puffs, not streaks
  float lat = abs(p.y);
  float belt = 0.1 * smoothstep(0.22, 0.0, lat) - 0.08 * smoothstep(0.15, 0.0, abs(lat - 0.45)) + 0.07 * smoothstep(0.55, 0.8, lat);
  float cov = smoothstep(0.06, 0.2, c + belt);
  cov *= 0.75 + 0.25 * smoothstep(-0.3, 0.3, fbm(w * 14.0 + 4.0, 3));
  cov = max(cov, cyclone(p, normalize(vec3(0.62, 0.45, 0.64)), 0.32, 1.0));
  cov = max(cov, cyclone(p, normalize(vec3(-0.7, -0.5, 0.5)), 0.28, -1.0));
  cov = max(cov, cyclone(p, normalize(vec3(-0.2, 0.5, -0.84)), 0.26, 1.0));
  return clamp(cov, 0.0, 1.0) * 0.95;
}
#endif
#if STYLE == 0
vec4 sEarth(vec3 p) {
  vec3 w = warp(p, 1.1, 0.28);
  float e = fbm(w * 1.15 + uSeed, 7) + 0.03;
  const float sea = 0.04;
  float lat = abs(p.y);
  vec3 col; float h;
  if (e < sea) {
    float depth = smoothstep(sea, sea - 0.3, e);
    col = mix(uC0 * 1.1, uC1 * 0.8, depth);
    col = mix(col, vec3(0.2, 0.72, 0.82), smoothstep(sea - 0.06, sea, e) * 0.55);   // shallow shelf
    h = 0.4;
  } else {
    float moist = 0.5 + fbm(p * 2.6 + uSeed + 5.0, 4);
    float desert = smoothstep(0.2, 0.05, abs(lat - 0.4)) * smoothstep(0.55, 0.3, moist);
    col = mix(uC2, uC2 * vec3(0.5, 0.72, 0.48), smoothstep(0.45, 0.75, moist));      // forests
    col = mix(col, uC3 * vec3(1.0, 0.88, 0.68), clamp(desert * 1.6, 0.0, 1.0));       // deserts
    col = mix(col, uC3, smoothstep(sea + 0.025, sea, e) * 0.85);                      // beaches
    col = mix(col, vec3(0.5, 0.42, 0.36), smoothstep(0.2, 0.38, e));                  // mountains
    col = mix(col, vec3(1.0), smoothstep(0.36, 0.46, e + lat * 0.22));                // snowy peaks
    h = 0.5 + smoothstep(sea, 0.45, e) * 0.5 + ridged(w * 8.0, 3) * 0.06 * smoothstep(0.1, 0.3, e);
  }
  float ice = smoothstep(0.86, 0.9, lat + fbm(p * 5.0 + 2.0, 3) * 0.06);
  col = mix(col, vec3(0.94, 0.98, 1.0), ice);
  h = mix(h, 0.6, ice);
  return vec4(col, h);
}
#endif

// ---------------------------------------------------------------- the sky level (a ball of clouds)
#if STYLE == 1
float puffs(vec3 q) {
  vec3 ip = floor(q);
  float best = 0.0;
  for (int i = -1; i <= 1; i++)
  for (int j = -1; j <= 1; j++)
  for (int k = -1; k <= 1; k++) {
    vec3 c = ip + vec3(float(i), float(j), float(k));
    vec3 r = hash33(c + uSeed);
    vec3 fp = c + 0.2 + 0.6 * hash33(c.yzx * 1.7 + 5.0 + uSeed);
    float rad = 0.5 + 0.45 * r.x;
    float d = length(q - fp) / rad;
    if (d < 1.0) best = max(best, sqrt(1.0 - d * d) * (0.55 + 0.45 * r.y));
  }
  return best;
}
vec4 sClouds(vec3 p) {
  vec3 w = warp(p, 1.5, 0.15);
  float big = puffs(w * 5.0);
  float small = puffs(w * 13.0 + 3.0);
  float n = fbm(w * 3.0 + uSeed, 5);
  float h = max(big * 0.85, small * 0.55 * smoothstep(-0.15, 0.2, n) + big * 0.45);
  vec3 col = mix(uC2, uC1, smoothstep(0.05, 0.45, h));
  col = mix(col, uC0, smoothstep(0.4, 0.8, h));
  float pink = smoothstep(0.0, 0.35, fbm(p * 1.3 + 40.0, 3));
  col = mix(col, uC3, pink * 0.6 * smoothstep(0.95, 0.35, h));
  return vec4(col, h);
}
#endif

// ---------------------------------------------------------------- mars & friends
#if STYLE == 2
float volcano(vec3 p, vec3 c, float R, inout vec3 col) {
  float x = angDist(p, c) / R;
  if (x > 1.5) return 0.0;
  float cone = smoothstep(1.0, 0.0, x);
  float cald = smoothstep(0.17, 0.1, x);
  col = mix(col, mix(col, uC2, 0.6), cone * 0.55);
  col *= 1.0 - 0.3 * exp(-(x - 1.0) * (x - 1.0) * 60.0);     // dark scarp ring at the foot
  col = mix(col, uC3 * 0.8, cald);
  return cone * cone * 0.3 - cald * 0.12;
}
vec4 sRocky(vec3 p) {
  vec3 w = warp(p, 1.4, 0.3);
  float n = 0.5 + fbm(w * 2.2 + uSeed, 7);
  vec3 col = mix(uC1, uC0, smoothstep(0.25, 0.6, n));
  col = mix(col, uC2, smoothstep(0.6, 0.9, n) * 0.8);
  float dk = 0.5 + fbm(w * 1.3 + uSeed + 31.0, 5);
  col = mix(col, uC3, smoothstep(0.56, 0.74, dk) * smoothstep(0.85, 0.35, abs(p.y)) * 0.7);
  float h = 0.5 + (n - 0.5) * 0.35 + (ridged(w * 6.0 + uSeed, 4) - 0.5) * 0.1;
  float ch = 0.0;
#ifdef F_CRATERS
  craters(p, 6.0, 0.25 * uCraters, 0.06, ch);
  craters(p, 14.0, 0.35 * uCraters, 0.03, ch);
  craters(p, 32.0, 0.4 * uCraters, 0.015, ch);
#endif
  h += ch; col *= 1.0 + ch * 3.5;
#ifdef F_CANYON
  {   // Valles Marineris: a long canyon just south of the equator
    vec3 a = dirLL(-0.15, -1.3), b = dirLL(-0.08, -0.25);
    vec3 nc = normalize(cross(a, b));
    float off = dot(p, nc) + fbm(p * 9.0 + 5.0, 3) * 0.012;
    float along = smoothstep(0.0, 0.06, dot(cross(a, p), nc)) * smoothstep(0.0, 0.06, dot(cross(p, b), nc)) * step(0.0, dot(p, a + b));
    float wd = 0.016 + 0.012 * (0.5 + fbm(p * 5.0, 2));
    float cv = (1.0 - smoothstep(wd * 0.35, wd, abs(off))) * along * uCanyon;
    float wall = (1.0 - smoothstep(wd, wd * 1.8, abs(off))) * along * uCanyon;
    col = mix(col, uC2, (wall - cv) * 0.4);
    col = mix(col, uC3 * 0.75, cv * 0.85);
    h -= cv * 0.22;
  }
#endif
#ifdef F_VOLCANO
  {  // Olympus Mons + the three Tharsis volcanoes
    h += volcano(p, dirLL(0.32, -2.2), 0.17, col) * uVolcano;
    h += volcano(p, dirLL(0.2, -1.75), 0.07, col) * uVolcano;
    h += volcano(p, dirLL(0.03, -1.65), 0.07, col) * uVolcano;
    h += volcano(p, dirLL(-0.15, -1.55), 0.07, col) * uVolcano;
  }
#endif
#ifdef F_CAP
  float capN = smoothstep(0.88, 0.92, p.y + fbm(p * 6.0 + 11.0, 3) * 0.05);
  float capS = smoothstep(0.92, 0.95, -p.y + fbm(p * 6.0 + 21.0, 3) * 0.05);
  col = mix(col, uCapCol, max(capN, capS) * uCap);
#endif
  return vec4(col, h);
}
#endif

// ---------------------------------------------------------------- moons with craters
#if STYLE == 3
vec4 sCratered(vec3 p) {
  vec3 w = warp(p, 1.6, 0.25);
  float n = 0.5 + fbm(w * 2.6 + uSeed, 6);
  vec3 col = mix(uC1, uC0, smoothstep(0.3, 0.7, n));
  float h = 0.5 + (n - 0.5) * 0.25;
  float m = 0.5 + fbm(w * 1.15 + uSeed + 41.0, 5);
  float maria = smoothstep(0.55, 0.68, m) * uMaria;
  col = mix(col, uC2 * (0.85 + 0.3 * n), maria);
  h -= maria * 0.05;
  float ch = 0.0, rays = 0.0;
  rays = max(rays, craters(p, 3.5, 0.22 * uCraters, 0.12, ch));
  rays = max(rays, craters(p, 8.0, 0.3 * uCraters, 0.06, ch));
  rays = max(rays, craters(p, 18.0, 0.4 * uCraters, 0.03, ch) * 0.6);
  craters(p, 40.0, 0.45 * uCraters, 0.015, ch);
  float cm = mix(1.0, 0.45, maria);
  h += ch * cm;
  col *= 1.0 + ch * cm * 4.5;
  col = mix(col, uC3, clamp(rays * uRays, 0.0, 1.0) * 0.65);
#ifdef F_GROOVES
  {   // Ganymede: light grooved lanes between dark old terrain
    float g = fbm(w * 1.4 + uSeed + 77.0, 4);
    float light = smoothstep(-0.03, 0.06, g) * uGrooves;
    float gr = 0.5 + 0.5 * sin(dot(w, normalize(vec3(0.3, 0.8, 0.5))) * 90.0 + fbm(w * 4.0, 3) * 20.0);
    col = mix(col, uC3 * (0.8 + 0.2 * gr), light * 0.65);
    h += light * (gr - 0.5) * 0.03;
  }
#endif
#ifdef F_BIG
  {       // Phobos: the huge Stickney crater + its grooves
    float x = angDist(p, normalize(vec3(-0.6, 0.15, 0.78))) / 0.5;
    if (x < 1.8) {
      float bowl = x < 1.0 ? x * x - 1.0 : 0.0;
      float rim = exp(-(x - 1.0) * (x - 1.0) * 12.0);
      h += (bowl * 0.25 + rim * 0.1) * uBig;
      col *= 1.0 + (bowl * 0.25 + rim * 0.15) * uBig;
    }
    float gl = abs(sin(dot(p, normalize(vec3(0.2, 1.0, -0.3))) * 70.0 + fbm(p * 3.0, 2) * 4.0));
    float gm = (1.0 - smoothstep(0.0, 0.14, gl)) * smoothstep(1.4, 2.4, x) * uBig;
    col *= 1.0 - gm * 0.25;
    h -= gm * 0.04;
  }
#endif
  return vec4(col, h);
}
#endif

// ---------------------------------------------------------------- Io
#if STYLE == 4
vec4 sLava(vec3 p) {
  vec3 w = warp(p, 1.8, 0.3);
  float n = 0.5 + fbm(w * 2.4 + uSeed, 6);
  vec3 col = mix(uC0, uC1, smoothstep(0.45, 0.8, n));
  col = mix(col, uC4, smoothstep(0.4, 0.15, n) * 0.8);
  float n2 = 0.5 + fbm(w * 6.0 + uSeed + 9.0, 4);
  col = mix(col, uC2, smoothstep(0.62, 0.85, n2) * 0.45);
  col = mix(col, col * vec3(0.78, 0.66, 0.55), smoothstep(0.55, 0.95, abs(p.y)));
  float h = 0.5 + (n - 0.5) * 0.15;
  // volcanoes: a fixed set of spots placed right on the surface (angular distances -> no seams)
  for (int i = 0; i < 26; i++) {
    vec3 r = hash33(vec3(float(i) * 5.31, 2.7, 4.4) + uSeed);
    vec3 c = normalize(hash33(r * 9.7 + 1.3) - 0.5);
    float d = angDist(p, c);
    float R = 0.12 + 0.12 * r.x;                     // halo radius (rad)
    if (d > R * 1.6) continue;
    float x = d / R;
    vec3 t = normalize(cross(c, vec3(0.2, 0.97, 0.1)));
    float ang = atan(dot(p, cross(c, t)), dot(p, t));
    float flow = pow(0.5 + 0.5 * sin(ang * 3.0 + r.y * 30.0 + fbm(p * 14.0 + c * 5.0, 2) * 3.0), 6.0) * smoothstep(0.75, 0.15, x);
    col = mix(col, uC3 * 0.4, flow * 0.75);
    col = mix(col, mix(uC2, uC3, 0.35), smoothstep(1.0, 0.2, x) * (0.25 + 0.35 * r.y));
    if (r.y > 0.75) col = mix(col, uC3, exp(-(x - 1.15) * (x - 1.15) * 30.0) * 0.45 * (0.6 + 0.4 * fbm(p * 8.0 + c, 2)));
    float k = x / (0.16 + 0.08 * r.z);                // the caldera itself
    float cal = 1.0 - smoothstep(0.8, 1.0, k);
    float glow = exp(-(k - 1.0) * (k - 1.0) * 10.0);
    col = mix(col, vec3(0.1, 0.05, 0.035), cal);
    col = mix(col, vec3(1.0, 0.42, 0.06) * 1.2, glow * 0.95);
    h += glow * 0.08 - cal * 0.06;
  }
  return vec4(col, h);
}
#endif

// ---------------------------------------------------------------- gas giants & hazy worlds
// Bands are latitudinal on the menu planet; in the 'run' view (uMer=1) they run along meridians so
// they lie across the screen and roll toward the fox.  a = across-band angle, b = along-band angle.
#if STYLE == 5 || STYLE == 6
float bandNoise(float a, float f, float off) {
  if (uMer > 0.5) { f *= 2.6; return snoise(vec3(cos(a) * f, sin(a) * f, off + uSeed.x)); }   // run view: more, narrower bands in sight
  return snoise(vec3(a * f, off + uSeed.x, uSeed.y));
}
vec2 ellipseD(float a, float b, float a0, float b0, float cl) {
  float da = a - a0;
  float db = mod(b - b0 + PI, 2.0 * PI) - PI;
  if (uMer > 0.5) { da = mod(da + PI, 2.0 * PI) - PI; return vec2(db, da * cl); }
  return vec2(db * cl, da);
}
vec4 sGas(vec3 p, bool haze) {
  float lat = asin(clamp(p.y, -1.0, 1.0));
  float lon = atan(p.z, -p.x);
  float cl = cos(lat);
  float a = uMer > 0.5 ? lon : lat;
  float b = uMer > 0.5 ? lat : lon;
  float sa = haze ? 3.0 : 7.0, sb = haze ? 1.6 : 2.2;
  vec3 tq = uMer > 0.5 ? vec3(cos(lon) * sa, sin(lon) * sa, lat * sb) : vec3(p.x * sb, p.y * sa, p.z * sb);
  float t1 = fbm(tq + uSeed, 5);
  float t2 = fbm(tq * 2.3 + uSeed + 13.0 + t1 * 1.6, 5);
  float aw = a + (haze ? (t1 * 0.25 + t2 * 0.15) : (t1 * 0.05 + t2 * 0.035)) * uTurb * (uMer > 0.5 ? 0.5 : 1.0);
  float sd = 9.0;
#ifdef F_STORM
  {
    float a0 = uMer > 0.5 ? uStorm.y : uStorm.x;
    float b0 = uMer > 0.5 ? uStorm.x : uStorm.y;
    vec2 e = ellipseD(a, b, a0, b0, cl);
    sd = length(vec2(e.x / (uStorm.z * 1.9), e.y / uStorm.z));
    aw += exp(-sd * sd * 0.8) * uStorm.z * 0.5 * sin(atan(e.y, e.x) * 2.0 + sd * 3.0);   // bands swirl round it
  }
#endif
  float v = 0.5 + 0.5 * (0.65 * bandNoise(aw, uBandFreq, 0.0) + 0.35 * bandNoise(aw, uBandFreq * 2.7, 5.0));
  v = clamp(0.5 + (v - 0.5) * (0.35 + uContrast * (uMer > 0.5 ? 2.4 : 1.9)) + (haze ? t2 * 0.3 : 0.0), 0.0, 1.0);
  vec3 col = ramp5(v);
  col *= 1.0 + bandNoise(aw, uBandFreq * 9.0, 9.0) * 0.06 * (0.3 + uContrast);
#ifdef F_STORM
  {
    col = mix(col, uStormCol, smoothstep(1.0, 0.55, sd) * uStorm.w);
    col = mix(col, uStormCol * 1.3 + 0.06, smoothstep(0.5, 0.0, sd) * 0.35 * uStorm.w);
    col = mix(col, ramp5(0.98), exp(-(sd - 1.05) * (sd - 1.05) * 30.0) * 0.5 * uStorm.w);
  }
#endif
#ifdef F_SPOTS
  {
    for (int i = 0; i < 10; i++) {
      vec3 r = hash33(vec3(float(i) * 7.13, 3.1, 1.7) + uSeed);
      float a0 = uMer > 0.5 ? r.x * 2.0 * PI - PI : (r.x - 0.5) * 1.9;
      float b0 = uMer > 0.5 ? (r.y - 0.5) * 1.6 : r.y * 2.0 * PI - PI;
      float sz = 0.02 + 0.03 * r.z;
      vec2 e = ellipseD(a, b, a0, b0, cl);
      float d = length(vec2(e.x / (sz * 2.4), e.y / sz));
      col = mix(col, vec3(1.0, 0.98, 0.95), smoothstep(1.0, 0.45, d) * 0.8 * uSpots);
    }
  }
#endif
  if (uMer < 0.5) col *= mix(1.0, 0.82, smoothstep(0.75, 1.0, abs(p.y)));
#ifdef F_CAP
  col = mix(col, uCapCol, smoothstep(0.72, 0.95, p.y) * uCap);
#endif
  return vec4(col, 0.5);
}
#endif

// ---------------------------------------------------------------- icy moons
#if STYLE == 7
vec2 voronoi(vec3 q) {
  vec3 ip = floor(q);
  float f1 = 8.0, f2 = 8.0;
  for (int i = -1; i <= 1; i++)
  for (int j = -1; j <= 1; j++)
  for (int k = -1; k <= 1; k++) {
    vec3 c = ip + vec3(float(i), float(j), float(k));
    float d = length(q - c - hash33(c + uSeed));
    if (d < f1) { f2 = f1; f1 = d; } else if (d < f2) f2 = d;
  }
  return vec2(f1, f2);
}
// Long arcs (pieces of great / small circles) criss-crossing a moon: Europa's lineae, Titania's faults.
float arcs(vec3 p, float w0, float w1, float salt) {
  float ln = 0.0;
  for (int i = 0; i < 16; i++) {
    vec3 r = hash33(vec3(float(i) * 3.7, 1.3, 9.1 * salt) + uSeed);
    vec3 d = normalize(r - 0.5);
    float off = (hash33(r * 7.1 + 2.0).x - 0.5) * 0.7;
    float v = dot(p, d) - off + fbm(p * 3.0 + r * 10.0, 2) * 0.02;
    float wdt = w0 + w1 * r.z;
    vec3 e = normalize(cross(d, vec3(0.3, 0.9, 0.1)));
    float seg = smoothstep(-0.25, 0.25, dot(p, e) * (r.x > 0.5 ? 1.0 : -1.0) + (r.y - 0.3) * 0.9);
    ln = max(ln, (1.0 - smoothstep(wdt * 0.35, wdt, abs(v))) * seg * (0.55 + 0.45 * r.y));
  }
  return ln;
}
vec4 sIce(vec3 p) {
  vec3 w = warp(p, 1.6, 0.25);
  float n = 0.5 + fbm(w * 2.4 + uSeed, 6);
  vec3 col = mix(uC1, uC0, smoothstep(0.3, 0.75, n));
  float h = 0.5 + (n - 0.5) * 0.15;
#ifdef F_LINES
  {   // Europa-style cracks (lineae) and mottled chaos terrain
    float chaos = 0.5 + fbm(w * 3.5 + uSeed + 23.0, 4);
    col = mix(col, mix(uC1, uC2, 0.45), smoothstep(0.62, 0.8, chaos) * 0.6 * uLines);
    float ln = arcs(p, 0.006, 0.012, 1.0);
    ln = max(ln, lineN(w * 3.0 + uSeed + 23.0, 0.02) * 0.4);
    col = mix(col, uC2, ln * uLines * 0.85);
    h += ln * 0.06 * uLines;
  }
#endif
#ifdef F_CRATERS
  {
    float ch = 0.0;
    craters(p, 7.0, 0.25 * uCraters, 0.06, ch);
    craters(p, 16.0, 0.35 * uCraters, 0.03, ch);
    craters(p, 36.0, 0.4 * uCraters, 0.015, ch);
    h += ch; col *= 1.0 + ch * 3.5;
  }
#endif
#ifdef F_CANYON
  {  // Titania: long fault canyons
    float cy = arcs(p, 0.01, 0.014, 2.3) * step(0.5, hash33(floor(p * 2.0) + uSeed).x + 0.3);
    col = mix(col, uC3, cy * 0.8 * uCanyon);
    h -= cy * 0.12 * uCanyon;
  }
#endif
#ifdef F_STRIPES
  { // Enceladus: blue "tiger stripes" round the south pole
    float s = smoothstep(-0.5, -0.72, p.y);
    float st = abs(sin(p.x * 16.0 + fbm(p * 3.0 + 5.0, 3) * 3.0));
    float stripe = (1.0 - smoothstep(0.0, 0.18, st)) * s;
    col = mix(col, uC2, (1.0 - smoothstep(0.0, 0.6, st)) * s * 0.35 * uStripes);
    col = mix(col, uC3, stripe * uStripes);
    h -= stripe * 0.08;
  }
#endif
#ifdef F_CELLS
  {   // Triton: "cantaloupe" dimples
    vec2 v = voronoi(w * 14.0);
    float edge = 1.0 - smoothstep(0.0, 0.12, v.y - v.x);
    float north = smoothstep(-0.2, 0.2, p.y);
    col = mix(col, uC3, edge * 0.45 * north * uCells);
    h += (v.x * 0.08 - edge * 0.03) * north * uCells;
  }
#endif
#ifdef F_CAP
  {     // a pinkish polar cap (south)
    float cap = smoothstep(-0.05, -0.32, p.y + fbm(p * 4.0 + 3.0, 3) * 0.15);
    col = mix(col, uCapCol, cap * uCap);
  }
#endif
  return vec4(col, h);
}
#endif

void main() {
  float phi = vUv.x * 2.0 * PI;
  float theta = (1.0 - vUv.y) * PI;
  vec3 p = vec3(-cos(phi) * sin(theta), cos(theta), sin(phi) * sin(theta));   // = SphereGeometry's point
  vec4 o;
#if STYLE == 0
  o = sEarth(p);
#ifdef F_CLOUDMIX
  o.rgb = mix(o.rgb, vec3(1.0), earthCloud(p) * uCloudMix);
#endif
#elif STYLE == 1
  o = sClouds(p);
#elif STYLE == 2
  o = sRocky(p);
#elif STYLE == 3
  o = sCratered(p);
#elif STYLE == 4
  o = sLava(p);
#elif STYLE == 5
  o = sGas(p, false);
#elif STYLE == 6
  o = sGas(p, true);
#elif STYLE == 7
  o = sIce(p);
#else
  o = vec4(1.0, 1.0, 1.0, earthCloud(p));
#endif
  gl_FragColor = vec4(max(o.rgb, vec3(0.0)), clamp(o.a, 0.0, 1.0));
}`;

// ------------------------------------------------------------------ baking
// One small program per (style, features) instead of one uber-shader holding every style: on
// Windows, ANGLE hands GLSL to Direct3D's HLSL compiler, which inlines and unrolls every loop, and
// the all-in-one shader took long enough to compile/run that the GPU watchdog killed the browser.
let bake = null;
function setup() {
  if (bake) return bake;
  const u = {
    uC0: { value: new THREE.Color() }, uC1: { value: new THREE.Color() }, uC2: { value: new THREE.Color() },
    uC3: { value: new THREE.Color() }, uC4: { value: new THREE.Color() },
    uSeed: { value: new THREE.Vector3() }, uMer: { value: 0 },
    uCraters: { value: 0 }, uMaria: { value: 0 }, uRays: { value: 0 }, uGrooves: { value: 0 }, uStripes: { value: 0 },
    uCap: { value: 0 }, uCapCol: { value: new THREE.Color() }, uCanyon: { value: 0 }, uVolcano: { value: 0 }, uLines: { value: 0 },
    uCells: { value: 0 }, uBig: { value: 0 }, uCloudMix: { value: 0 },
    uBandFreq: { value: 3 }, uContrast: { value: 0.5 }, uTurb: { value: 0.5 }, uSpots: { value: 0 },
    uStorm: { value: new THREE.Vector4() }, uStormCol: { value: new THREE.Color() },
  };
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
  mesh.frustumCulled = false;
  const scene = new THREE.Scene();
  scene.add(mesh);
  bake = { scene, mesh, cam: new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1), u, mats: new Map() };
  return bake;
}

function materialFor(styleId, f, clouds) {
  const defines = { STYLE: styleId };
  const on = (name, v) => { if (v > 0) defines[name] = 1; };
  on('F_CRATERS', f.craters); on('F_CANYON', f.canyon); on('F_VOLCANO', f.volcano); on('F_CAP', f.cap);
  on('F_GROOVES', f.grooves); on('F_BIG', f.big); on('F_LINES', f.lines); on('F_STRIPES', f.stripes);
  on('F_CELLS', f.cells); on('F_STORM', f.storm[3]); on('F_SPOTS', f.spots); on('F_CLOUDMIX', clouds);
  const key = JSON.stringify(defines);
  let mat = bake.mats.get(key);
  if (!mat) {
    mat = new THREE.ShaderMaterial({
      vertexShader: BAKE_VS, fragmentShader: BAKE_FS, uniforms: bake.u, defines,
      depthTest: false, depthWrite: false, blending: THREE.NoBlending, toneMapped: false,
    });
    bake.mats.set(key, mat);
  }
  return mat;
}

/**
 * Bake a planet surface.  Returns a THREE.WebGLRenderTarget (texture: sRGB colour + height in alpha,
 * mipmapped, wraps horizontally).  layer: 'surface' | 'clouds' (Earth's separate cloud shell, alpha = cover).
 */
export function bakePlanet(renderer, { style, colors, seed = 1, width = 2048, meridian = false, fx = FX_DEFAULT, layer = 'surface', clouds = 0, anisotropy = 4 }) {
  const { scene, mesh, cam, u } = setup();
  const C = (colors && colors.length ? colors : ['#888888']).slice(0, 5);
  while (C.length < 5) C.push(C[C.length - 1]);
  for (let i = 0; i < 5; i++) u['uC' + i].value.set(C[i]);
  const s = seed >>> 0;
  u.uSeed.value.set((s % 997) / 997 * 40, ((s >>> 10) % 991) / 991 * 40, ((s >>> 20) % 983) / 983 * 40);
  const styleId = layer === 'clouds' ? STYLE_ID.cloudLayer : (STYLE_ID[style] ?? 3);
  u.uMer.value = meridian ? 1 : 0;
  const f = { ...FX_DEFAULT, ...fx };
  u.uCraters.value = f.craters; u.uMaria.value = f.maria; u.uRays.value = f.rays; u.uGrooves.value = f.grooves;
  u.uStripes.value = f.stripes; u.uCap.value = f.cap; u.uCapCol.value.set(f.capCol); u.uCanyon.value = f.canyon;
  u.uVolcano.value = f.volcano; u.uLines.value = f.lines; u.uCells.value = f.cells; u.uBig.value = f.big;
  u.uCloudMix.value = clouds;
  u.uBandFreq.value = f.bandFreq; u.uContrast.value = f.contrast; u.uTurb.value = f.turb; u.uSpots.value = f.spots;
  u.uStorm.value.set(...f.storm); u.uStormCol.value.set(f.stormCol);
  mesh.material = materialFor(styleId, f, styleId === STYLE_ID.earth ? clouds : 0);

  const W = width, H = width / 2;
  const rt = new THREE.WebGLRenderTarget(W, H, {
    depthBuffer: false, generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter,
    wrapS: THREE.RepeatWrapping, wrapT: THREE.ClampToEdgeWrapping,
    colorSpace: THREE.SRGBColorSpace, anisotropy,
  });
  const prevRT = renderer.getRenderTarget();
  const prevAuto = renderer.autoClear;
  renderer.autoClear = false;
  // Paint in small tiles and flush after each: every draw stays short, so a slow GPU never runs one
  // long enough to trip the OS watchdog (Windows resets the GPU after ~2 s, taking the browser with it).
  const gl = renderer.getContext();
  const TW = Math.min(W, 512), TH = Math.min(H, 256);
  rt.scissorTest = true;
  rt.viewport.set(0, 0, W, H);
  for (let y = 0; y < H; y += TH) {
    for (let x = 0; x < W; x += TW) {
      rt.scissor.set(x, y, Math.min(TW, W - x), Math.min(TH, H - y));
      renderer.setRenderTarget(rt);
      renderer.render(scene, cam);
      gl.flush();
    }
  }
  rt.scissorTest = false;
  renderer.setRenderTarget(prevRT);
  renderer.autoClear = prevAuto;
  return rt;
}
