# Άστερφοξ · Asterfox

A 3D running game designed by a 6-year-old: a little fox runs on a floating stage above the
planets of the solar system (and their moons), collecting coins, fruits and power stars.

## Play

**Online:** https://ventouris.github.io/asterfox/

Locally:

```sh
cd asterfox
python3 -m http.server 8080
```
Open http://localhost:8080/ (works on desktop and iPad: put the computer's IP instead of
localhost, e.g. `http://192.168.1.20:8080/`, and "Add to Home Screen" for full-screen).

**Controls** — keyboard: ← → change lane, ↑ / Space jump, ↓ crouch/slide, P pause.
Touch: swipe left/right/up/down, tap = jump.

**Rules** — 3 lives (hearts) per level. Yellow star = 10 s ghost (go through obstacles).
Red star = 5 s super speed (smash obstacles). Finish fast for 1–3 stars. Finishing a level
unlocks the next: Earth → Sky → Moon → Mercury → Venus → Mars → Phobos → Deimos → Jupiter → Io →
Europa → Ganymede → Callisto → Saturn → Titan → Enceladus → Uranus → Titania → Neptune → Triton.

**Parent tricks** — `?unlockall` unlocks every level, `?level=mars` jumps straight into a level.
Progress is saved in the browser (localStorage).

## Code

Plain ES modules + three.js (vendored in `vendor/`), no build step, no external assets — every
texture is drawn in code and every sound is synthesized. No emoji: every UI icon is a hand-drawn
SVG illustration in `src/art.js`. See `ARCHITECTURE.md` for the module map.
`dev/*.html` are test pages for each module.
