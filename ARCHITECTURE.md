# Asterfox — architecture contract

A 3D endless-runner-style game (with finite levels) for a 6-year-old, designed by her.
A little fox runs on a floating **stage above a planet**; the planet rotates below.
Levels: Earth → Sky → Moon → Mercury → Venus → Mars → Phobos → Deimos → Jupiter → Io → Europa →
Ganymede → Callisto → Saturn → Titan → Enceladus → Uranus → Titania → Neptune → Triton.

Tech: plain ES modules, **no build step**, three.js r187 vendored. Serve with
`python3 -m http.server 8080` from the project root and open `http://localhost:8080/`.
All imports of three use the bare specifier `'three'` (an import map in index.html maps it to
`./vendor/three.module.js`). No other libraries, no external assets, no network (except the optional umami.is visit counter
in `index.html`, loaded with `defer`; the game works fine offline without it): every texture
is procedural (canvas), every sound is synthesized (WebAudio). Kid-friendly, bright, cute.

## Files and owners

| File | Owner | What |
|---|---|---|
| `index.html` | integrator | canvas host `#game`, UI root `#ui`, import map, loads `src/main.js` and `src/ui.css` |
| `src/config.js` | integrator | shared constants (lanes, bend, physics, camera). READ IT. Don't edit; ask in your final report if you need a change |
| `src/main.js`, `src/game.js`, `src/input.js`, `src/save.js` | integrator | renderer, loop, state machine, physics, input, saving |
| `src/levels.js` | levels agent | `LEVELS` data array |
| `src/world.js`, `src/planetbake.js` | world agent | sky, planet, starfield, lights, stage/track, side scenery; `planetbake.js` paints planet surfaces on the GPU |
| `src/fox.js` | fox agent | procedural fox model + animations |
| `src/entities.js` | entities agent | obstacles, coins, fruits, power stars, finish arch, layout generation, collisions |
| `src/effects.js` | effects agent | particles: sparkles, dust, hit stars, speed lines, fireworks |
| `src/ui.js`, `src/ui.css`, `src/i18n.js`, `src/art.js` | ui agent | all DOM screens + HUD, Greek/English strings |
| `src/audio.js` | audio agent | synthesized SFX + per-level music |

Each module must work with only `three`, `./config.js` and (if needed) `./levels.js` as imports
(UI may import `./i18n.js` and `./art.js`; world.js may import `./planetbake.js`). Don't import each other otherwise — game.js wires them together.

## Coordinates

- Fox is always at z = 0, x = its lane position (continuous while switching), y = 0 on ground (jumps go up).
- Forward is **-z**. Something `ahead` units in front of the fox is at `z = -ahead`.
- `distance` = how far the fox has run in the level (0 → `level.length`). An entity placed at track
  distance `d` is drawn at `z = -(d - distance)`, `y += bendY(z)`, `rotation.x = bendAngle(z)`.
- Camera (owned by game.js): `CAMERA` in config, follows the fox's x a little.
- Renderer: `outputColorSpace = SRGBColorSpace`, `toneMapping = ACESFilmicToneMapping`, exposure 1.0,
  `shadowMap.enabled = true`, `PCFSoftShadowMap`. Fox + obstacles cast shadows, stage receives.

## Level data (`src/levels.js`)

```js
export const LEVELS = [ /* 20 objects, in play order */ ];
// each:
{
  id: 'earth',                       // unique, lowercase
  name: { el: 'Γη', en: 'Earth' },
  kind: 'planet' | 'moon' | 'sky',
  parent: null | 'mars',             // for moons
  fact: { el: '...', en: '...' },    // one short, true, kid-level fun fact
  uiColors: ['#4fa3ff', '#2e7d32'],  // 2 colors for the menu planet badge (CSS gradient)
  difficulty: 0.0,                   // 0..1, ramps across the list
  length: 650,                       // track length in units (650 .. 1400)
  speed: 11, speedMax: 15,           // units/s at start / at the end (linear ramp by distance)
  gravity: 1.0,                      // multiplier: moons are floaty (0.55..0.8), Jupiter heavier (1.15)
  obstacleTypes: ['low','high','wall','gate','mover','spinner'],   // allowed subset
  obstacleGap: [14, 22],             // min/max distance between obstacle rows (shrinks with difficulty)
  coinRate: 1.0,                     // relative amount of coins
  fruits: ['apple','orange'],        // from: apple, orange, banana, strawberry, cherry, grapes, watermelon, pear, peach, lemon
  starYellowEvery: 120,              // average distance between yellow (ghost) stars — GROWS with level index (kid: "fewer stars as you go")
  starRedEvery: 160,                 // average distance between red (speed) stars — grows too
  theme: 'earth',                    // visual theme key used by world/entities (see below)
  planet: {
    style: 'earth'|'clouds'|'rocky'|'cratered'|'lava'|'gas'|'ice'|'ocean'|'venus'|'potato',
    colors: ['#hex', ...],           // 3-5 palette colors used by the procedural texture
    rings: null | { inner: 1.25, outer: 2.2, colors: ['#hex','#hex'] },  // relative to planet radius
    atmosphere: null | '#hex',       // glow color
    spin: 1.0,                       // relative rotation speed multiplier
  },
  sky: {
    top: '#hex', bottom: '#hex',     // gradient background
    stars: true,                     // starfield on (space) or off (earth/sky)
    fog: '#hex', fogNear: 60, fogFar: 175,
    sunColor: '#hex', sunIntensity: 2.2, ambient: '#hex', ambientIntensity: 0.9,
    bodies: [ { ref: 'jupiter', size: 0.35, x: -0.6, y: 0.35 } ],  // big things hanging in the sky (parent planet, Sun, Earth from Moon...) ; size/x/y in screen-ish fractions
  },
  track: { color: '#hex', edge: '#hex', stripe: '#hex' },
  music: { tempo: 112, scale: 'major'|'minor'|'pentatonic'|'lydian'|'dorian', root: 60, mood: 'happy'|'dreamy'|'spooky'|'epic'|'icy' },
}
```

Theme keys (`theme`) — world and entities both switch on these for decoration & obstacle looks:
`earth, sky, moon, mercury, venus, mars, phobos, deimos, jupiter, io, europa, ganymede, callisto,
saturn, titan, enceladus, uranus, titania, neptune, triton` (== level id). Unknown → sensible default.

## Module APIs

### World (`src/world.js`)
```js
export class World {
  constructor(scene, renderer)
  setLevel(level, mode)   // mode: 'run' (stage visible) | 'menu' (no stage; planet big & centered for the menu background)
  update(dt, speed, distance)   // scroll stage texture/scenery by speed, rotate planet, animate clouds/stars
  get sunLight()          // the DirectionalLight (game may need it)
  dispose()
}
```
Owns: scene.background / gradient sky dome, fog, lights (hemisphere/ambient + one shadow-casting
directional sun whose shadow camera covers x∈[-8,8], z∈[-45,12]), the planet sphere (surface baked
on the GPU by `planetbake.js` from `planet.style` + `planet.colors`, with per-body landmarks in its
`PLANET_FX` table; RGB = colour, alpha = height for bump lighting; the planet has its own low side
light so relief reads), Earth's separate cloud shell, rings (with the planet's shadow), atmosphere glow, starfield, sky bodies, the stage (floating track
with lanes, bent with `bendY`, texture scrolling with distance), stage edges/rails, decorative scenery
beside/below the stage (clouds on 'sky', floating rocks, etc.). The planet must be clearly visible
rotating **below** the stage — that's the core visual the kid asked for.

### Fox (`src/fox.js`)
```js
export class Fox {
  constructor()
  object                  // THREE.Group; game adds it to the scene. Feet at local y=0, faces -z.
  update(dt, s)           // s = { x, y, speed, state, ghost, boost, hurt, laneDir }
                          // state: 'idle' | 'run' | 'jump' | 'fall' | 'slide' | 'hit' | 'celebrate' | 'sad'
                          // ghost/boost: booleans (power-ups active); hurt: true while blinking
                          // laneDir: -1/0/1 currently moving left/right (lean into it)
                          // Fox sets object.position from x,y itself.
  dispose()
}
```

### Entities (`src/entities.js`)
```js
export class Entities {
  constructor(scene)
  build(level, levelIndex)         // generate the whole deterministic layout (seeded) for the level
  update(dt, distance)             // spawn/despawn by distance, animate (gates open/close, movers, spinning coins)
  collide(fox)                     // fox = { x, y, sliding, distance }  -> array of events:
     // { type: 'hit', id, kind }                         obstacle overlap (reported once per obstacle)
     // { type: 'coin', position: Vector3 }
     // { type: 'fruit', fruit: 'apple', position }
     // { type: 'star', color: 'yellow'|'red', position }
  smash(id)                        // obstacle knocked away (boost) or passed (ghost) — fly off / fade, stop colliding
  get finishDistance()             // == level.length
  clear()
}
```
Obstacle kinds: `low` (jump over, ~0.9 high), `high` (bar ~1.0 above stage; slide under), `wall`
(full-height block in 1 lane — change lane), `gate` (doors in a lane that **open and close**
periodically; collides only when closed), `mover` (block sliding left↔right across lanes),
`spinner` (rotating bar low enough to jump). Never block all 3 lanes with things you can't jump/slide.
Patterns get trickier with `difficulty`. Collectibles in nice lines/arcs (arcs over jumps).
A finish arch at `level.length`, plus a cluster of fruits just before it (kid: "at the end get fruits").

### Effects (`src/effects.js`)
```js
export class Effects {
  constructor(scene, camera)
  burst(position, color, kind)     // kind: 'coin' | 'fruit' | 'star' | 'hit' | 'dust' | 'smash'
  setSpeedLines(on)                // streaks when boosted
  setGhostAura(on)                 // optional floaty sparkles around fox position (0,~0.7,0)
  fireworks(on)                    // finish celebration (kid drew rainbow fireworks)
  update(dt, speed)
  clear()
}
```

### UI (`src/ui.js`, `src/ui.css`, `src/i18n.js`)
```js
export class UI {
  constructor(root, handlers)   // root = #ui element
  // handlers: { onPlay(levelId), onSelect(levelId), onPause(), onResume(), onRetry(), onMenu(), onNext(),
  //             onToggleMute(), onToggleLang(), onStart() }
  showTitle()
  showLevelSelect(levels, save, selectedId)   // save = { unlocked: n, levels: { [id]: { stars, bestTime, coins, fruits } } }
  showHUD()
  updateHUD({ lives, maxLives, coins, fruits, time, progress, power })  // power: null | { type:'ghost'|'boost', remaining, total }
  showCountdown(n)               // 3,2,1, 0 = "GO!"
  showPause()
  showResults({ level, time, coins, fruits, stars, newBest, unlockedNext, isLast })
  showGameOver({ level, coins, fruits, progress })
  flashDamage()
  setMuted(bool)
  setLang('el'|'en')
  hideAll()
}
// i18n.js
export function t(key, vars) ; export function setLang(l); export function getLang(); export function levelName(level)
```
Greek is the default language (the designer is Greek, 6 years old — big friendly buttons, emoji ok,
very little text). Title: **Αστερφόξ / Asterfox**. Must work on iPad (touch) and desktop.

### Audio (`src/audio.js`)
```js
export class Audio {
  unlock()                     // call on first user gesture (creates/resumes AudioContext)
  play(name)                   // 'coin','fruit','star','power','jump','slide','lane','hit','smash','lose','win','click','unlock','count','go','gameover','land'
  startMusic(music)            // level.music; or startMusic('menu')
  stopMusic()
  setMuted(bool) ; get muted
}
```

## Gameplay (owned by game.js)
- Controls: ←/→ (A/D) change lane, ↑/Space (W) jump, ↓ (S) slide/crouch, P/Esc pause. Touch: swipe.
- 3 lives per level. Hit → lose a life, stumble (slower for ~1s), blink invulnerable 1.6 s. 0 lives → game over.
- Yellow star: 10 s ghost (pass through obstacles). Red star: 5 s ×1.7 speed + smash obstacles.
- Time → 1–3 stars at the finish. Finishing unlocks the next level; back to menu.
