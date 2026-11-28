import * as THREE from 'three';
import { CAMERA } from './config.js';
import { Game } from './game.js';

const params = new URLSearchParams(location.search);
const host = document.getElementById('game');

function showFatal(msg) {
  const el = document.createElement('pre');
  el.style.cssText = 'position:fixed;left:12px;bottom:12px;right:12px;max-height:40%;overflow:auto;background:#300a;color:#fff;font:12px monospace;padding:10px;border-radius:8px;z-index:99;white-space:pre-wrap;pointer-events:auto';
  el.textContent = msg;
  document.body.appendChild(el);
}
window.addEventListener('error', (e) => showFatal(`${e.message}\n${e.error?.stack || ''}`));
window.addEventListener('unhandledrejection', (e) => showFatal(String(e.reason?.stack || e.reason)));

const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
host.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(CAMERA.fov, 1, 0.1, 2000);
camera.position.set(...CAMERA.pos);
camera.lookAt(...CAMERA.lookAt);

function resize() {
  const w = window.innerWidth, h = window.innerHeight;
  // cap DPR: crisp on iPad/retina but keep fill-rate sane
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, w * h > 1.2e6 ? 1.5 : 2));
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
resize();

const game = new Game({ renderer, scene, camera, uiRoot: document.getElementById('ui'), params });
window.__asterfox = game; // debug handle

// Fixed-ish timestep with clamping (tab switches, slow frames)
let last = performance.now();
const steps = Math.max(1, Number(params.get('steps')) || 1); // for automated testing
const fixedDt = params.has('fixeddt') ? Number(params.get('fixeddt')) : 0; // for automated testing
function frame(now) {
  const dt = fixedDt || Math.min(0.05, Math.max(0, (now - last) / 1000));
  last = now;
  for (let i = 0; i < steps; i++) game.update(dt);
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
