import * as THREE from 'three';
import { LANES, FOX, POWER, LIVES, HURT_INVULN, CAMERA } from './config.js';
import { LEVELS } from './levels.js';
import { World } from './world.js';
import { Fox } from './fox.js';
import { Entities } from './entities.js';
import { Effects } from './effects.js';
import { UI } from './ui.js';
import { Audio } from './audio.js';
import { setLang } from './i18n.js';
import { Input } from './input.js';
import { loadSave, writeSave, recordResult } from './save.js';

const COUNT_STEP = 0.75;        // seconds per countdown number
const HIT_ANIM = 0.35;          // fox 'hit' pose duration
const STUMBLE_TIME = 1.5;       // speed recovers from STUMBLE_MIN to 1 over this
const STUMBLE_MIN = 0.3;
const JUMP_BUFFER = 0.15;
const FINISH_DELAY = 1.8;       // celebrate before showing results
const GAMEOVER_DELAY = 1.4;

const FRUIT_COLORS = {
  apple: 0xff3b3b, orange: 0xff9a1f, banana: 0xffe14a, strawberry: 0xff2d55, cherry: 0xd0103a,
  grapes: 0x8e44ff, watermelon: 0x3ddc5a, pear: 0xb5e04a, peach: 0xffa07a, lemon: 0xfff04a,
};

const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const damp = (a, b, lambda, dt) => lerp(a, b, 1 - Math.exp(-lambda * dt));

// Time to run `length` with speed ramping linearly from v0 to v1 (no hits, no boosts).
function baseTime(level) {
  const { length: L, speed: v0, speedMax: v1 } = level;
  if (Math.abs(v1 - v0) < 1e-3) return L / v0;
  return (L / (v1 - v0)) * Math.log(v1 / v0);
}

export function starsFor(level, time) {
  const b = baseTime(level);
  if (time <= b + 0.8) return 3;  // ≤ ~1 bump (red stars buy time back)
  if (time <= b + 2.6) return 2;
  return 1;
}

export class Game {
  constructor({ renderer, scene, camera, uiRoot, params }) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    this.params = params;

    this.save = loadSave();
    if (params.has('unlockall')) { this.save.unlocked = LEVELS.length; writeSave(this.save); }
    setLang(this.save.lang || 'el');

    this.world = new World(scene, renderer);
    this.fox = new Fox();
    this.fox.object.visible = false;
    scene.add(this.fox.object);
    this.entities = new Entities(scene);
    this.effects = new Effects(scene, camera);
    this.audio = new Audio();
    this.audio.setMuted(!!this.save.muted);
    this.input = new Input(window);
    this.input.onAnyGesture = () => this.audio.unlock();

    this.ui = new UI(uiRoot, {
      onStart: () => { this.audio.unlock(); this.click(); this.toSelect(); },
      onSelect: (id) => { this.click(); this.selectLevel(id); },
      onPlay: (id) => { this.audio.unlock(); this.click(); this.startLevel(id); },
      onPause: () => this.pause(),
      onResume: () => { this.click(); this.resume(); },
      onRetry: () => { this.click(); this.startLevel(this.level.id); },
      onMenu: () => { this.click(); this.toSelect(); },
      onBack: () => { this.click(); this.toTitle(); },
      onNext: () => {
        this.click();
        const i = LEVELS.indexOf(this.level);
        if (i + 1 < LEVELS.length) this.toIntro(LEVELS[i + 1]); else this.toSelect();
      },
      onToggleMute: () => {
        this.audio.unlock();
        this.save.muted = !this.save.muted;
        this.audio.setMuted(this.save.muted);
        this.ui.setMuted(this.save.muted);
        writeSave(this.save);
        this.click();
      },
      onToggleLang: () => {
        this.save.lang = this.save.lang === 'en' ? 'el' : 'en';
        setLang(this.save.lang);
        this.ui.setLang(this.save.lang);
        document.documentElement.lang = this.save.lang;
        writeSave(this.save);
        this.click();
      },
    });
    this.ui.setMuted(!!this.save.muted);
    this.ui.setLang(this.save.lang || 'el');

    this.camLook = new THREE.Vector3(...CAMERA.lookAt);
    this.camBase = new THREE.Vector3(...CAMERA.pos);
    this.shake = 0;
    this.baseFov = CAMERA.fov;

    this.state = 'title';
    this.level = LEVELS[Math.min(this.save.unlocked, LEVELS.length) - 1] || LEVELS[0];
    this.selectedId = this.level.id;
    this.resetRun();

    document.addEventListener('visibilitychange', () => { if (document.hidden && this.state === 'run') this.pause(); });

    const direct = params.get('level');
    if (direct && LEVELS.some((l) => l.id === direct)) {
      this.startLevel(direct);
    } else {
      this.toTitle();
    }
  }

  click() { this.audio.play('click'); }

  // ---------------------------------------------------------------- states
  toTitle() {
    this.state = 'title';
    this.input.enabled = false;
    this.world.setLevel(LEVELS[0], 'menu');
    this.fox.object.visible = false;
    this.entities.clear();
    this.effects.clear();
    this.ui.showTitle();
    this.audio.startMusic('menu');
  }

  toSelect() {
    this.state = 'select';
    this.input.enabled = false;
    this.input.clear();
    this.fox.object.visible = false;
    this.entities.clear();
    this.effects.clear();
    this.effects.setSpeedLines(false);
    this.effects.setGhostAura(false);
    this.effects.fireworks(false);
    this.audio.setMusicRate?.(1);
    const unlockedIdx = Math.min(this.save.unlocked, LEVELS.length) - 1;
    // after finishing a level, point at the newest unlocked one
    let sel = LEVELS.find((l) => l.id === this.selectedId) || LEVELS[0];
    if (this.justUnlocked) { sel = LEVELS[unlockedIdx]; this.justUnlocked = false; }
    this.selectedId = sel.id;
    this.world.setLevel(sel, 'menu');
    this.ui.showLevelSelect(LEVELS, this.save, sel.id);
    this.audio.startMusic('menu');
  }

  // "Next stop": the next planet turning big in the background + its info card and fun fact.
  toIntro(lvl) {
    this.state = 'intro';
    this.input.enabled = false;
    this.input.clear();
    this.fox.object.visible = false;
    this.entities.clear();
    this.effects.clear();
    this.effects.setSpeedLines(false);
    this.effects.setGhostAura(false);
    this.effects.fireworks(false);
    this.audio.setMusicRate?.(1);
    this.justUnlocked = false;
    this.selectedId = lvl.id;
    this.world.setLevel(lvl, 'menu');
    this.ui.showIntro(lvl, LEVELS.indexOf(lvl), (this.save.levels && this.save.levels[lvl.id]) || null);
    this.audio.startMusic('menu');
  }

  selectLevel(id) {
    const lvl = LEVELS.find((l) => l.id === id);
    if (!lvl || id === this.selectedId) return;
    this.selectedId = id;
    this.world.setLevel(lvl, 'menu');
  }

  resetRun() {
    this.distance = 0;
    this.time = 0;
    this.lives = LIVES;
    this.coins = 0;
    this.fruits = 0;
    this.lane = 1;
    this.x = LANES[1];
    this.y = 0;
    this.vy = 0;
    this.grounded = true;
    this.slideT = 0;
    this.jumpBuffer = 0;
    this.hurtT = 0;
    this.hitAnimT = 0;
    this.stumbleT = 0;
    this.ghostT = 0;
    this.boostT = 0;
    this.speed = 0;
    this.countT = 0;
    this.countN = 3;
    this.endT = 0;
    this.lastPower = null;
  }

  startLevel(id) {
    const lvl = LEVELS.find((l) => l.id === id) || LEVELS[0];
    this.level = lvl;
    this.levelIndex = LEVELS.indexOf(lvl);
    this.selectedId = lvl.id;
    this.resetRun();
    this.world.setLevel(lvl, 'run');
    this.entities.clear();
    this.entities.build(lvl, this.levelIndex);
    this.entities.update(0, 0);
    this.effects.clear();
    this.effects.setSpeedLines(false);
    this.effects.setGhostAura(false);
    this.effects.fireworks(false);
    this.audio.setMusicRate?.(1);
    this.fox.object.visible = true;
    this.input.clear();
    this.input.enabled = false;
    this.state = 'countdown';
    this.countT = 0;
    this.countN = 3;
    this.ui.showHUD();
    this.pushHUD();
    this.ui.showCountdown(3);
    this.audio.play('count');
    this.audio.startMusic(lvl.music);
  }

  pause() {
    if (this.state !== 'run' && this.state !== 'countdown') return;
    this.pausedFrom = this.state;
    this.state = 'paused';
    this.input.enabled = false;
    this.ui.showPause();
    this.click();
  }

  resume() {
    if (this.state !== 'paused') return;
    this.state = this.pausedFrom || 'run';
    this.input.clear();
    this.input.enabled = this.state === 'run';
    this.ui.showHUD();
    this.pushHUD();
  }

  finish() {
    this.state = 'finish';
    this.endT = 0;
    this.endShown = false;
    this.input.enabled = false;
    this.ghostT = 0;
    this.boostT = 0;
    this.effects.setSpeedLines(false);
    this.effects.setGhostAura(false);
    this.effects.fireworks(true);
    this.audio.setMusicRate?.(1);
    this.audio.stopMusic();
    this.audio.play('win');
    const time = this.time;
    const stars = starsFor(this.level, time);
    const { newBest, unlockedNext } = recordResult(this.save, this.levelIndex, this.level.id, LEVELS.length,
      { stars, time, coins: this.coins, fruits: this.fruits });
    if (unlockedNext) this.justUnlocked = true;
    this.result = {
      level: this.level, time, coins: this.coins, fruits: this.fruits, stars, newBest, unlockedNext,
      isLast: this.levelIndex === LEVELS.length - 1,
      hasNext: this.levelIndex + 1 < LEVELS.length && this.levelIndex + 1 < this.save.unlocked,
      nextLevel: LEVELS[this.levelIndex + 1] || null,
      totals: this.entities.totals,
    };
  }

  gameOver() {
    this.state = 'gameover';
    this.endT = 0;
    this.endShown = false;
    this.input.enabled = false;
    this.ghostT = 0;
    this.boostT = 0;
    this.effects.setSpeedLines(false);
    this.effects.setGhostAura(false);
    this.audio.setMusicRate?.(1);
    this.audio.stopMusic();
    this.audio.play('gameover');
  }

  // ---------------------------------------------------------------- frame
  update(dt) {
    switch (this.state) {
      case 'countdown': this.updateCountdown(dt); break;
      case 'run': this.updateRun(dt); break;
      case 'finish': this.updateEnd(dt, true); break;
      case 'gameover': this.updateEnd(dt, false); break;
      default: break;
    }

    const paused = this.state === 'paused';
    const menu = this.state === 'title' || this.state === 'select' || this.state === 'intro';
    const worldSpeed = menu ? 3 : paused ? 0 : this.speed;
    const wdt = paused ? 0 : dt;
    this.world.update(wdt, worldSpeed, this.distance);
    if (!menu) this.entities.update(wdt, this.distance);
    this.effects.setFoxPosition?.(this.x, this.y);
    this.effects.update(wdt, worldSpeed);

    if (this.fox.object.visible && !paused) {
      this.fox.update(dt, {
        x: this.x, y: this.y, speed: this.speed,
        state: this.foxState(),
        ghost: this.ghostT > 0, boost: this.boostT > 0,
        hurt: this.hurtT > 0 && this.state === 'run',
        laneDir: Math.abs(LANES[this.lane] - this.x) > 0.05 ? Math.sign(LANES[this.lane] - this.x) : 0,
      });
    }
    this.updateCamera(dt, menu);
  }

  foxState() {
    switch (this.state) {
      case 'countdown': return 'idle';
      case 'finish': return 'celebrate';
      case 'gameover': return 'sad';
      default: break;
    }
    if (this.hitAnimT > 0) return 'hit';
    if (!this.grounded) return this.vy > 0 ? 'jump' : 'fall';
    if (this.slideT > 0) return 'slide';
    return 'run';
  }

  updateCountdown(dt) {
    if (this.input.drain().includes('pause')) { this.pause(); return; }
    this.countT += dt;
    this.speed = 0;
    if (this.countT >= COUNT_STEP) {
      this.countT -= COUNT_STEP;
      this.countN -= 1;
      this.ui.showCountdown(this.countN);
      if (this.countN > 0) this.audio.play('count');
      else {
        this.audio.play('go');
        this.state = 'run';
        this.input.clear();
        this.input.enabled = true;
      }
    }
  }

  updateRun(dt) {
    const lvl = this.level;
    // ---- input
    for (const a of this.input.drain()) {
      if (a === 'pause') { this.pause(); return; }
      if (a === 'left' && this.lane > 0) { this.lane -= 1; this.audio.play('lane'); }
      else if (a === 'right' && this.lane < LANES.length - 1) { this.lane += 1; this.audio.play('lane'); }
      else if (a === 'jump') {
        if (this.grounded) this.doJump();
        else this.jumpBuffer = JUMP_BUFFER;
      } else if (a === 'slide') {
        if (this.grounded) {
          if (this.slideT <= 0) this.audio.play('slide');
          this.slideT = FOX.slideTime;
        } else {
          this.vy = Math.min(this.vy, -FOX.jumpVelocity * 1.1); // dive down, slide on landing
          this.slideT = FOX.slideTime + 0.25;
        }
      }
    }

    // ---- timers
    this.time += dt;
    if (this.params.has('god')) this.ghostT = Math.max(this.ghostT, 0.5); // test switch
    this.hurtT = Math.max(0, this.hurtT - dt);
    this.hitAnimT = Math.max(0, this.hitAnimT - dt);
    this.stumbleT = Math.max(0, this.stumbleT - dt);
    this.jumpBuffer = Math.max(0, this.jumpBuffer - dt);
    if (this.grounded) this.slideT = Math.max(0, this.slideT - dt);
    const hadBoost = this.boostT > 0, hadGhost = this.ghostT > 0;
    this.ghostT = Math.max(0, this.ghostT - dt);
    this.boostT = Math.max(0, this.boostT - dt);
    if (hadBoost && this.boostT === 0) { this.effects.setSpeedLines(false); this.audio.setMusicRate?.(1); }
    if (hadGhost && this.ghostT === 0) this.effects.setGhostAura(false);

    // ---- speed & distance
    const p = clamp(this.distance / lvl.length, 0, 1);
    let v = lerp(lvl.speed, lvl.speedMax, p);
    if (this.boostT > 0) v *= POWER.boostMultiplier;
    if (this.stumbleT > 0) v *= lerp(1, STUMBLE_MIN, this.stumbleT / STUMBLE_TIME);
    this.speed = v;
    this.distance += v * dt;

    // ---- lateral
    const tx = LANES[this.lane];
    const step = FOX.laneChangeSpeed * (this.boostT > 0 ? 1.25 : 1) * dt;
    this.x = Math.abs(tx - this.x) <= step ? tx : this.x + Math.sign(tx - this.x) * step;

    // ---- vertical
    if (!this.grounded) {
      this.vy -= FOX.gravity * (lvl.gravity || 1) * dt;
      this.y += this.vy * dt;
      if (this.y <= 0) {
        this.y = 0; this.vy = 0; this.grounded = true;
        this.audio.play('land');
        this.effects.burst(new THREE.Vector3(this.x, 0, 0), null, 'dust');
        if (this.jumpBuffer > 0) { this.doJump(); this.jumpBuffer = 0; }
        else if (this.slideT > 0) this.audio.play('slide');
      }
    }

    // ---- collisions
    const events = this.entities.collide({ x: this.x, y: this.y, sliding: this.slideT > 0 && this.grounded, distance: this.distance });
    for (let i = 0; i < events.length; i++) this.handleEvent(events[i]);
    if (this.state !== 'run') return;

    if (this.distance >= this.entities.finishDistance) { this.finish(); return; }
    this.pushHUD();
  }

  doJump() {
    this.grounded = false;
    this.vy = FOX.jumpVelocity;
    this.slideT = 0;
    this.audio.play('jump');
  }

  handleEvent(ev) {
    switch (ev.type) {
      case 'coin':
        this.coins += 1;
        this.audio.play('coin');
        this.effects.burst(ev.position, null, 'coin');
        break;
      case 'fruit':
        this.fruits += 1;
        this.audio.play('fruit');
        this.effects.burst(ev.position, ev.color ?? FRUIT_COLORS[ev.fruit] ?? null, 'fruit');
        break;
      case 'star':
        this.audio.play('star');
        this.audio.play('power');
        this.effects.burst(ev.position, ev.color, 'star');
        if (ev.color === 'red') {
          this.boostT = POWER.boostTime;
          this.lastPower = 'boost';
          this.effects.setSpeedLines(true);
          this.audio.setMusicRate?.(1.15);
        } else {
          this.ghostT = POWER.ghostTime;
          this.lastPower = 'ghost';
          this.effects.setGhostAura(true);
        }
        break;
      case 'hit': {
        const pos = new THREE.Vector3(this.x, 0.8, -0.6);
        if (this.boostT > 0) {
          this.entities.smash(ev.id);
          this.effects.burst(pos, null, 'smash');
          this.audio.play('smash');
          this.shake = Math.max(this.shake, 0.15);
        } else if (this.ghostT > 0) {
          // pass right through: the obstacle goes poof so it never blocks the camera
          this.entities.smash(ev.id);
          this.effects.burst(pos, 0xfff3a0, 'star');
        } else if (this.hurtT > 0) {
          this.entities.smash(ev.id);
        } else {
          this.entities.smash(ev.id);
          this.lives -= 1;
          this.hurtT = HURT_INVULN;
          this.hitAnimT = HIT_ANIM;
          this.stumbleT = STUMBLE_TIME;
          this.slideT = 0;
          this.shake = 0.35;
          this.effects.burst(new THREE.Vector3(this.x, this.y + 0.7, 0), null, 'hit');
          this.audio.play('hit');
          this.ui.flashDamage();
          this.pushHUD();
          if (this.lives <= 0) this.gameOver();
        }
        break;
      }
      default: break;
    }
  }

  updateEnd(dt, won) {
    this.endT += dt;
    // fox glides to a stop
    this.speed = damp(this.speed, 0, won ? 1.6 : 3, dt);
    this.distance += this.speed * dt;
    if (this.y > 0 || this.vy > 0) {
      this.vy -= FOX.gravity * (this.level.gravity || 1) * dt;
      this.y = Math.max(0, this.y + this.vy * dt);
      if (this.y === 0) this.vy = 0;
    }
    const delay = won ? FINISH_DELAY : GAMEOVER_DELAY;
    if (this.endT >= delay && !this.endShown) {
      this.endShown = true;
      if (won) this.ui.showResults(this.result);
      else this.ui.showGameOver({ level: this.level, coins: this.coins, fruits: this.fruits, progress: clamp(this.distance / this.level.length, 0, 1) });
    }
  }

  pushHUD() {
    let power = null;
    const showBoost = this.boostT > 0 && (this.lastPower === 'boost' || this.ghostT <= 0);
    if (showBoost) power = { type: 'boost', remaining: this.boostT, total: POWER.boostTime };
    else if (this.ghostT > 0) power = { type: 'ghost', remaining: this.ghostT, total: POWER.ghostTime };
    this.ui.updateHUD({
      lives: this.lives, maxLives: LIVES, coins: this.coins, fruits: this.fruits,
      time: this.time, progress: clamp(this.distance / this.level.length, 0, 1), power,
    });
  }

  // ---------------------------------------------------------------- camera
  updateCamera(dt, menu) {
    const cam = this.camera;
    const aspect = cam.aspect;
    const portraitFov = aspect < 1 ? this.baseFov + (1 - aspect) * 34 : this.baseFov;
    const targetFov = portraitFov + (this.boostT > 0 && this.state === 'run' ? 9 : 0);
    if (Math.abs(cam.fov - targetFov) > 0.01) {
      cam.fov = damp(cam.fov, targetFov, 4, dt);
      cam.updateProjectionMatrix();
    }
    const followX = menu ? 0 : this.x * 0.55;
    const followY = menu ? 0 : this.y * 0.35;
    cam.position.x = damp(cam.position.x, this.camBase.x + followX, 6, dt);
    cam.position.y = damp(cam.position.y, this.camBase.y + followY, 5, dt);
    cam.position.z = this.camBase.z;
    this.shake = Math.max(0, this.shake - dt);
    const s = this.shake * this.shake * 1.2;
    this._look = this._look || new THREE.Vector3();
    this._look.set(this.camLook.x + followX * 0.6 + (Math.random() - 0.5) * s, this.camLook.y + followY * 0.5 + (Math.random() - 0.5) * s, this.camLook.z);
    cam.lookAt(this._look);
  }
}
