// Asterfox — hand-drawn SVG illustrations for the UI (no emoji anywhere).
// Every piece uses the same "sticker" look as the rest of the UI: chunky ink outline, flat candy
// colours, a white highlight stroke.  No ids / gradients / clipPaths, so any number of copies can
// live in the DOM at once (and inside hidden layers) without reference clashes.
//
//   art('fox')            → '<span class="art art-fox"><svg …></svg></span>'
//   ART.fox               → the bare '<svg …>' string (for places that wrap it themselves)
//
// Sizing: .art is 1em × 1em (see ui.css), so set font-size on the container.

const INK = '#2b1a55';
const O = `stroke="${INK}" stroke-linejoin="round" stroke-linecap="round"`;

const svg = (vb, body, extra = '') => `<svg viewBox="${vb}" aria-hidden="true" focusable="false"${extra}>${body}</svg>`;

// ------------------------------------------------------------------ the fox
function fox(mood = 'happy') {
  const sad = mood === 'sad';
  const eye = (x) => `<ellipse cx="${x}" cy="31" rx="3.4" ry="4.3" fill="${INK}"/>` +
    `<circle cx="${x + 1.2}" cy="29.3" r="${sad ? 1.7 : 1.3}" fill="#fff"/>` +
    (sad ? `<circle cx="${x - 1}" cy="33" r=".8" fill="#fff"/>` : '');
  return svg('0 0 64 64', `
    <path d="M13 30 L9 7 Q9 3.5 12.5 5 L30 17 Z" fill="#f2702a" ${O} stroke-width="3.5"/>
    <path d="M51 30 L55 7 Q55 3.5 51.5 5 L34 17 Z" fill="#f2702a" ${O} stroke-width="3.5"/>
    <path d="M15 22 L13.6 11.5 L22.5 17.6 Z" fill="#fff1dc"/>
    <path d="M49 22 L50.4 11.5 L41.5 17.6 Z" fill="#fff1dc"/>
    <path d="M32 15 Q47 15 53 24 Q58 32 56 38 L46 48 Q38 57 32 57 Q26 57 18 48 L8 38 Q6 32 11 24 Q17 15 32 15 Z" fill="#ff8a3d" ${O} stroke-width="3.5"/>
    <path d="M9 37.5 Q17 35 23 40 Q28 44 32 44 Q36 44 41 40 Q47 35 55 37.5 L46 48 Q38 57 32 57 Q26 57 18 48 Z" fill="#fff8ec" ${O} stroke-width="3"/>
    <path d="M21 21.5 Q26 18.5 31 18.3" fill="none" stroke="#ffc08f" stroke-width="3" stroke-linecap="round"/>
    ${eye(23)}${eye(41)}
    <ellipse cx="15.5" cy="40.5" rx="3.6" ry="2.2" fill="#ff5fa2" opacity=".45"/>
    <ellipse cx="48.5" cy="40.5" rx="3.6" ry="2.2" fill="#ff5fa2" opacity=".45"/>
    ${sad ? `<path d="M17.5 25.5 L26 23 M46.5 25.5 L38 23" fill="none" ${O} stroke-width="2.4"/>` : ''}
    <path d="M28.5 45 Q32 43.2 35.5 45 Q35 48.5 32 49 Q29 48.5 28.5 45 Z" fill="${INK}"/>
    ${sad
      ? `<path d="M28 53.2 Q32 49.6 36 53.2" fill="none" ${O} stroke-width="2.3"/>`
      : `<path d="M28 51 Q30 53.6 32 51 Q34 53.6 36 51" fill="none" ${O} stroke-width="2.3"/>`}
  `);
}

// ------------------------------------------------------------------ small shapes (fill = currentColor unless given)
const STAR_D = 'M12 2.4l2.9 6.1 6.6.8-4.9 4.6 1.3 6.6L12 17.2l-5.9 3.3 1.3-6.6-4.9-4.6 6.6-.8z';
const star = (fill = 'currentColor', stroke = true) =>
  svg('0 0 24 24', `<path d="${STAR_D}" fill="${fill}" ${stroke ? `${O} stroke-width="2"` : ''}/>` +
    (stroke ? '<path d="M9.2 9.6 L11.3 9.3" stroke="#fff" stroke-width="1.4" stroke-linecap="round" opacity=".8"/>' : ''));

const SPARK_D = 'M24 3 Q26.6 21.4 45 24 Q26.6 26.6 24 45 Q21.4 26.6 3 24 Q21.4 21.4 24 3 Z';
const sparkle = (fill = 'currentColor', stroke = false) =>
  svg('0 0 48 48', `<path d="${SPARK_D}" fill="${fill}" ${stroke ? `${O} stroke-width="3"` : ''}/>`);

const HEART_D = 'M12 20.6s-7.6-4.6-9.5-9.3C1.2 8 3.1 4.4 6.7 4.4c2.2 0 3.9 1.3 5.3 3.2 1.4-1.9 3.1-3.2 5.3-3.2 3.6 0 5.5 3.6 4.2 6.9-1.9 4.7-9.5 9.3-9.5 9.3z';
const heart = (fill = 'currentColor', stroke = false) =>
  svg('0 0 24 24', `<path d="${HEART_D}" fill="${fill}" ${stroke ? `${O} stroke-width="2"` : ''}/>` +
    (stroke ? '<path d="M6.2 7.6c-1.1.3-1.8 1.3-1.8 2.5" fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round"/>' : ''));

const flower = (fill = 'currentColor') => {
  let petals = '';
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 - Math.PI / 2;
    petals += `<circle cx="${(12 + Math.cos(a) * 5.6).toFixed(2)}" cy="${(12 + Math.sin(a) * 5.6).toFixed(2)}" r="4.4"/>`;
  }
  return svg('0 0 24 24', `<g fill="${fill}">${petals}</g><circle cx="12" cy="12" r="3.2" fill="#fff" opacity=".85"/>`);
};

// direction arrow inside a rounded key (for the swipe hint) — dir: left|right|up|down
const ROT = { right: 0, down: 90, left: 180, up: 270 };
const arrowKey = (dir) => svg('0 0 40 40', `
  <rect x="2.5" y="2.5" width="35" height="35" rx="10" fill="#4cc9ff" ${O} stroke-width="3"/>
  <path d="M7 9 Q8 6 12 6 H22" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" opacity=".7"/>
  <g transform="rotate(${ROT[dir] || 0} 20 20)"><path d="M11 20 H28 M21 12.5 L28.5 20 L21 27.5" fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/></g>`);

// bare arrow (inherits text colour) for keyboard keys
const arrowBare = (dir) => svg('0 0 24 24', `<g transform="rotate(${ROT[dir] || 0} 12 12)"><path d="M5 12 H18 M12.5 6 L18.5 12 L12.5 18" fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"/></g>`);

// ------------------------------------------------------------------ the catalogue
export const ART = {
  fox: fox('happy'),
  foxSad: fox('sad'),

  star: star('#ffd23f'),
  starBare: star('currentColor', false),
  sparkle: sparkle(),
  sparkleInk: sparkle('#fff27a', true),
  heart: heart(),
  heartInk: heart('#ff5fa2', true),
  flower: flower(),

  sparkles: svg('0 0 48 48', `
    <path d="M20 5 Q22.3 21.7 39 24 Q22.3 26.3 20 43 Q17.7 26.3 1 24 Q17.7 21.7 20 5 Z" fill="#ffd23f" ${O} stroke-width="2.8"/>
    <path d="M38 2 Q39.1 8.9 46 10 Q39.1 11.1 38 18 Q36.9 11.1 30 10 Q36.9 8.9 38 2 Z" fill="#ff9bd0" ${O} stroke-width="2.2"/>
    <path d="M38 33 Q38.8 38.2 44 39 Q38.8 39.8 38 45 Q37.2 39.8 32 39 Q37.2 38.2 38 33 Z" fill="#7fd7ff" ${O} stroke-width="2"/>`),

  tear: svg('0 0 24 30', `
    <path d="M12 2.5 Q21 15 21 19.5 A9 9 0 0 1 3 19.5 Q3 15 12 2.5 Z" fill="#7fd7ff" ${O} stroke-width="2.6"/>
    <path d="M7.6 19 Q7.6 22.6 10.6 24" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round"/>`),

  // flags are plain rectangles: the .flag wrapper rounds the corners and draws the ink border
  flagGR: svg('0 0 27 18', `
    <rect width="27" height="18" fill="#0d5eaf"/>
    <g fill="#fff"><rect y="2" width="27" height="2"/><rect y="6" width="27" height="2"/><rect y="10" width="27" height="2"/><rect y="14" width="27" height="2"/></g>
    <rect width="10" height="10" fill="#0d5eaf"/>
    <g fill="#fff"><rect x="4" width="2" height="10"/><rect y="4" width="10" height="2"/></g>`, ' preserveAspectRatio="none"'),
  flagGB: svg('0 0 60 40', `
    <rect width="60" height="40" fill="#012169"/>
    <path d="M0 0 L60 40 M60 0 L0 40" stroke="#fff" stroke-width="8"/>
    <path d="M0 0 L60 40 M60 0 L0 40" stroke="#c8102e" stroke-width="3"/>
    <path d="M30 0 V40 M0 20 H60" stroke="#fff" stroke-width="12"/>
    <path d="M30 0 V40 M0 20 H60" stroke="#c8102e" stroke-width="7"/>`, ' preserveAspectRatio="none"'),

  speaker: svg('0 0 48 48', `
    <path d="M8 18 H15 L25.5 9.5 Q28 8 28 10.8 V37.2 Q28 40 25.5 38.5 L15 30 H8 Q6 30 6 28 V20 Q6 18 8 18 Z" fill="#fff" ${O} stroke-width="3.2"/>
    <path d="M34 17.5 Q38 24 34 30.5 M39 12.5 Q46.5 24 39 35.5" fill="none" ${O} stroke-width="3.4"/>`),
  speakerOff: svg('0 0 48 48', `
    <path d="M8 18 H15 L25.5 9.5 Q28 8 28 10.8 V37.2 Q28 40 25.5 38.5 L15 30 H8 Q6 30 6 28 V20 Q6 18 8 18 Z" fill="#fff" ${O} stroke-width="3.2"/>
    <path d="M34 19 L44 29 M44 19 L34 29" fill="none" ${O} stroke-width="7"/>
    <path d="M34 19 L44 29 M44 19 L34 29" fill="none" stroke="#ff4766" stroke-width="3.2" stroke-linecap="round"/>`),

  cloud: svg('0 0 64 44', `
    <path d="M16 40 Q4 40 4 30 Q4 20 15 20 Q17 7 30 7 Q42 7 45.5 17.5 Q58 17 60 29 Q61 40 49 40 Z" fill="#fff" ${O} stroke-width="3.5"/>
    <path d="M10 33 Q14 37 22 36 Q30 38 36 35 Q44 38 54 33" fill="none" stroke="#cfe3ff" stroke-width="3.5" stroke-linecap="round"/>
    <path d="M22 16 Q25 12 30 12" fill="none" stroke="#eaf4ff" stroke-width="3" stroke-linecap="round"/>`),

  lock: svg('0 0 48 52', `
    <path d="M14 24 V16 A10 10 0 0 1 34 16 V24" fill="none" stroke="${INK}" stroke-width="10" stroke-linecap="round"/>
    <path d="M14 24 V16 A10 10 0 0 1 34 16 V24" fill="none" stroke="#c9c3dc" stroke-width="4.5" stroke-linecap="round"/>
    <rect x="7" y="22" width="34" height="27" rx="7" fill="#ffd23f" ${O} stroke-width="3.5"/>
    <path d="M12 28 Q12 26 14 26 H20" fill="none" stroke="#fff6b5" stroke-width="2.6" stroke-linecap="round"/>
    <circle cx="24" cy="34" r="3.8" fill="${INK}"/><rect x="22.3" y="34" width="3.4" height="8" rx="1.6" fill="${INK}"/>`),
  unlock: svg('0 0 48 52', `
    <path d="M34 24 V14 A10 10 0 0 0 14 14 V15.5" fill="none" stroke="${INK}" stroke-width="10" stroke-linecap="round"/>
    <path d="M34 24 V14 A10 10 0 0 0 14 14 V15.5" fill="none" stroke="#c9c3dc" stroke-width="4.5" stroke-linecap="round"/>
    <rect x="7" y="22" width="34" height="27" rx="7" fill="#3ee6b0" ${O} stroke-width="3.5"/>
    <path d="M12 28 Q12 26 14 26 H20" fill="none" stroke="#c9fff0" stroke-width="2.6" stroke-linecap="round"/>
    <circle cx="24" cy="34" r="3.8" fill="${INK}"/><rect x="22.3" y="34" width="3.4" height="8" rx="1.6" fill="${INK}"/>`),

  moon: svg('0 0 48 48', `
    <path d="M28 4 A20 20 0 1 0 44 34 A15 15 0 1 1 28 4 Z" fill="#ffe680" ${O} stroke-width="3.2"/>
    <circle cx="14" cy="27" r="2.6" fill="#f2c53d"/><circle cx="21" cy="37" r="1.8" fill="#f2c53d"/><circle cx="12" cy="18" r="1.5" fill="#f2c53d"/>`),

  planet: svg('0 0 48 48', `
    <g transform="rotate(-18 24 24)">
      <ellipse cx="24" cy="24" rx="21.5" ry="7" fill="none" stroke="${INK}" stroke-width="7"/>
      <ellipse cx="24" cy="24" rx="21.5" ry="7" fill="none" stroke="#b388ff" stroke-width="3"/>
    </g>
    <circle cx="24" cy="24" r="12.5" fill="#ffb35c" ${O} stroke-width="3"/>
    <path d="M13 21 Q24 25 35 21" fill="none" stroke="#f28a1e" stroke-width="2.6" stroke-linecap="round"/>
    <path d="M18 17 Q20.5 14.5 24 14.5" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" opacity=".85"/>
    <g transform="rotate(-18 24 24)">
      <path d="M2.5 24 A21.5 7 0 0 0 45.5 24" fill="none" stroke="${INK}" stroke-width="7" stroke-linecap="round"/>
      <path d="M2.5 24 A21.5 7 0 0 0 45.5 24" fill="none" stroke="#b388ff" stroke-width="3" stroke-linecap="round"/>
    </g>`),

  stopwatch: svg('0 0 48 48', `
    <rect x="19" y="2.5" width="10" height="7" rx="2.5" fill="#ff5fa2" ${O} stroke-width="3"/>
    <path d="M36 11 L39.5 7.5" fill="none" ${O} stroke-width="5"/>
    <circle cx="24" cy="28" r="17" fill="#4cc9ff" ${O} stroke-width="3.2"/>
    <circle cx="24" cy="28" r="12.2" fill="#fff" ${O} stroke-width="2.2"/>
    <path d="M24 18.5 V20.5 M33.5 28 H31.5 M24 37.5 V35.5 M14.5 28 H16.5" fill="none" ${O} stroke-width="2.2"/>
    <path d="M24 28 L29 21" fill="none" stroke="#ff4766" stroke-width="3" stroke-linecap="round"/>
    <circle cx="24" cy="28" r="2.4" fill="${INK}"/>
    <path d="M12 21 Q14 16 19 13.5" fill="none" stroke="#c4efff" stroke-width="2.4" stroke-linecap="round"/>`),

  bulb: svg('0 0 40 48', `
    <path d="M20 3.5 A14 14 0 0 0 10.5 28 Q14 31.5 14 36 H26 Q26 31.5 29.5 28 A14 14 0 0 0 20 3.5 Z" fill="#ffe066" ${O} stroke-width="3"/>
    <path d="M15.5 24 L17.8 28.5 L20 24 L22.2 28.5 L24.5 24" fill="none" stroke="#f29e00" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="M11.5 15 Q12.5 10 17 8.5" fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round"/>
    <rect x="13" y="35.5" width="14" height="5.5" rx="2" fill="#c9c3dc" ${O} stroke-width="2.6"/>
    <rect x="15.5" y="40.5" width="9" height="5" rx="2" fill="#c9c3dc" ${O} stroke-width="2.6"/>`),

  strawberry: svg('0 0 48 52', `
    <path d="M24 50 Q8 41 5.5 25 Q5 14 16 14 Q20.5 14 24 17 Q27.5 14 32 14 Q43 14 42.5 25 Q40 41 24 50 Z" fill="#ff4766" ${O} stroke-width="3"/>
    <g fill="#ffe680"><ellipse cx="14" cy="25" rx="1.3" ry="1.9"/><ellipse cx="24" cy="26" rx="1.3" ry="1.9"/><ellipse cx="34" cy="25" rx="1.3" ry="1.9"/>
      <ellipse cx="18.5" cy="33" rx="1.3" ry="1.9"/><ellipse cx="29.5" cy="33" rx="1.3" ry="1.9"/><ellipse cx="24" cy="40.5" rx="1.3" ry="1.9"/>
      <ellipse cx="12" cy="33.5" rx="1.1" ry="1.6"/><ellipse cx="36" cy="33.5" rx="1.1" ry="1.6"/></g>
    <path d="M10 22 Q10.5 19 13 18" fill="none" stroke="#ffb3c2" stroke-width="2.4" stroke-linecap="round"/>
    <path d="M24 18.5 L13 11 L20.5 12.5 L24 3.5 L27.5 12.5 L35 11 Z" fill="#3ecf6a" ${O} stroke-width="2.6"/>`),

  finish: (() => {
    let sq = '';
    for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) if ((r + c) % 2 === 0) sq += `<rect x="${10 + c * 8.5}" y="${6 + r * 6.67}" width="8.5" height="6.67"/>`;
    return svg('0 0 48 48', `
      <path d="M8 5 V45" fill="none" stroke="${INK}" stroke-width="6" stroke-linecap="round"/>
      <path d="M8 5 V45" fill="none" stroke="#c9c3dc" stroke-width="2.4" stroke-linecap="round"/>
      <rect x="10" y="6" width="34" height="20" fill="#fff"/>
      <g fill="${INK}">${sq}</g>
      <rect x="10" y="6" width="34" height="20" rx="2" fill="none" ${O} stroke-width="3"/>
      <circle cx="8" cy="4.5" r="3.6" fill="#ffd23f" ${O} stroke-width="2.4"/>`);
  })(),

  ghost: svg('0 0 48 52', `
    <path d="M8 46 V22 A16 16 0 0 1 40 22 V46 L34.5 41 L29.2 47 L24 41 L18.8 47 L13.5 41 Z" fill="#fff" ${O} stroke-width="3.2"/>
    <ellipse cx="18" cy="22.5" rx="2.8" ry="3.6" fill="${INK}"/><ellipse cx="30" cy="22.5" rx="2.8" ry="3.6" fill="${INK}"/>
    <circle cx="19" cy="21.2" r="1" fill="#fff"/><circle cx="31" cy="21.2" r="1" fill="#fff"/>
    <ellipse cx="24" cy="31" rx="3" ry="3.6" fill="${INK}"/>
    <ellipse cx="13.5" cy="28.5" rx="2.6" ry="1.6" fill="#ff9bd0"/><ellipse cx="34.5" cy="28.5" rx="2.6" ry="1.6" fill="#ff9bd0"/>
    <path d="M13 15 Q15.5 10.5 20.5 9" fill="none" stroke="#e8e2f8" stroke-width="2.6" stroke-linecap="round"/>`),

  bolt: svg('0 0 40 52', `
    <path d="M25 2.5 L6.5 30 H19 L13.5 49.5 L34 19.5 H21.5 L27 2.5 Z" fill="#ffd23f" ${O} stroke-width="3.2"/>
    <path d="M22.5 7.5 L14 21" fill="none" stroke="#fff6b5" stroke-width="2.4" stroke-linecap="round"/>`),

  house: svg('0 0 48 48', `
    <rect x="31" y="7" width="6" height="11" rx="1.5" fill="#ff8a3d" ${O} stroke-width="2.6"/>
    <rect x="9" y="21" width="30" height="23" rx="2.5" fill="#fff8ec" ${O} stroke-width="3"/>
    <rect x="19.5" y="30" width="9" height="14" rx="4" fill="#8b5cf6" ${O} stroke-width="2.6"/>
    <circle cx="26" cy="37.5" r="1" fill="#ffd23f"/>
    <path d="M4 24.5 L24 6 L44 24.5 Q45 26.5 42.5 26.5 H5.5 Q3 26.5 4 24.5 Z" fill="#ff5fa2" ${O} stroke-width="3.2"/>
    <path d="M12 20.5 L22.5 11" fill="none" stroke="#ffc2dd" stroke-width="2.4" stroke-linecap="round"/>`),

  trophy: svg('0 0 48 48', `
    <path d="M13 10 H6.5 Q4.5 21 15 25 M35 10 H41.5 Q43.5 21 33 25" fill="none" stroke="${INK}" stroke-width="6.5" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="M13 10 H6.5 Q4.5 21 15 25 M35 10 H41.5 Q43.5 21 33 25" fill="none" stroke="#ffd23f" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="M12 5 H36 V15 Q36 30 24 30 Q12 30 12 15 Z" fill="#ffd23f" ${O} stroke-width="3"/>
    <path d="M16 9 V15 Q16 19 18 22" fill="none" stroke="#fff6b5" stroke-width="2.6" stroke-linecap="round"/>
    <rect x="21" y="29" width="6" height="7" fill="#f29e00" ${O} stroke-width="2.6"/>
    <rect x="13.5" y="36" width="21" height="8" rx="2.5" fill="#f29e00" ${O} stroke-width="3"/>
    <path d="M24 12.5l1.6 3.3 3.6.4-2.7 2.5.7 3.6-3.2-1.8-3.2 1.8.7-3.6-2.7-2.5 3.6-.4z" fill="#fff"/>`),

  rocket: svg('0 0 48 48', `<g transform="rotate(40 24 24)">
    <path d="M18.5 37 Q24 51 29.5 37 Z" fill="#ff8a3d" ${O} stroke-width="2.6"/>
    <path d="M21 37 Q24 45 27 37 Z" fill="#ffd23f"/>
    <path d="M15 27 L8 37 V42 L15 38 Z M33 27 L40 37 V42 L33 38 Z" fill="#ff5fa2" ${O} stroke-width="2.8"/>
    <path d="M24 2.5 Q34 11 34 25 V37 H14 V25 Q14 11 24 2.5 Z" fill="#fff" ${O} stroke-width="3"/>
    <path d="M24 2.5 Q29.5 7 31.5 12 H16.5 Q18.5 7 24 2.5 Z" fill="#ff4766" ${O} stroke-width="2.8"/>
    <circle cx="24" cy="21" r="5" fill="#4cc9ff" ${O} stroke-width="2.8"/>
    <path d="M22 19.5 Q23 18 24.8 18" fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round"/>
  </g>`),

  hand: svg('0 0 40 52', `
    <path d="M15 34 V8 Q15 3.5 19.5 3.5 Q24 3.5 24 8 V22 Q24 19 27.5 19 Q31 19 31 22.5 V24 Q31 21.5 34 21.5 Q37 21.5 37 25 V36 Q37 48 25 48 H21 Q13 48 9 41 L4.5 33 Q3 30 6 28.5 Q9 27.5 11 30 Z" fill="#ffd8b5" ${O} stroke-width="3"/>
    <path d="M24 22 V27 M31 24 V28" fill="none" ${O} stroke-width="2.2"/>
    <path d="M17.5 7.5 Q18 5.8 19.6 5.8" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round"/>`),

  arrowLeft: arrowKey('left'), arrowRight: arrowKey('right'), arrowUp: arrowKey('up'), arrowDown: arrowKey('down'),
  keyLeft: arrowBare('left'), keyRight: arrowBare('right'), keyUp: arrowBare('up'), keyDown: arrowBare('down'),
};

/** Wrap a piece in a 1em × 1em span: art('fox', 'extra-class'). */
export function art(name, cls = '') {
  return `<span class="art art-${name}${cls ? ' ' + cls : ''}" aria-hidden="true">${ART[name] || ''}</span>`;
}
