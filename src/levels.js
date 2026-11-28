// Asterfox level data: Earth -> Sky -> the planets of the solar system and their moons.
// Schema: see ARCHITECTURE.md "Level data". Pure data, no imports.
//
// Numeric progression (difficulty, length, speed, gaps, star spacing) is derived from the
// level index so it ramps smoothly; everything visual / musical is hand-written per level.

const N = 20;

// Obstacle types unlock gradually.
function obstacleTypesFor(i) {
  const t = ['low', 'wall'];          // earth: only the easy ones
  if (i >= 1) t.push('high');         // sky
  if (i >= 3) t.push('gate');         // mercury
  if (i >= 5) t.push('mover');        // mars
  if (i >= 8) t.push('spinner');      // jupiter
  return t;
}

const r10 = (v) => Math.round(v / 10) * 10;
const r1 = (v) => Math.round(v * 10) / 10;

function ramp(i) {
  const d = i / (N - 1);
  return {
    difficulty: Math.round(d * 1000) / 1000,
    length: r10(650 + 750 * d),                  // 650 .. 1400
    speed: r1(10 + 5 * d),                       // 10 .. 15
    speedMax: r1(13 + 7 * d),                    // 13 .. 20
    obstacleGap: [Math.round(22 - 13 * d), Math.round(30 - 16 * d)],   // [22,30] .. [9,14]
    coinRate: r1(1.0 + 0.2 * d),
    starYellowEvery: r10(90 + 170 * d),          // 90 .. 260
    starRedEvery: r10(120 + 200 * d),            // 120 .. 320
    obstacleTypes: obstacleTypesFor(i),
  };
}

// Default space sky; tinted per body below.
function space(top, bottom, extra = {}) {
  return {
    top, bottom, stars: true,
    fog: bottom, fogNear: 60, fogFar: 175,
    sunColor: '#fff4e0', sunIntensity: 2.2,
    ambient: '#b8b0ff', ambientIntensity: 0.9,
    bodies: [],
    ...extra,
  };
}

const DEFS = [
  // 0 ─ Earth
  {
    id: 'earth', name: { el: 'Γη', en: 'Earth' }, kind: 'planet', parent: null,
    fact: {
      el: 'Η Γη είναι ο μόνος πλανήτης που ξέρουμε ότι έχει ζώα και φυτά!',
      en: 'Earth is the only planet we know that has animals and plants!',
    },
    uiColors: ['#4fa3ff', '#2e9d4a'],
    gravity: 1.0,
    fruits: ['apple', 'strawberry', 'banana'],
    planet: {
      style: 'earth', colors: ['#2f8cff', '#1e5fd0', '#3fbf5a', '#f2d98a', '#ffffff'],
      rings: null, atmosphere: '#7ec8ff', spin: 1.0,
    },
    sky: {
      top: '#6ec6ff', bottom: '#d8f1ff', stars: false,
      fog: '#cbeaff', fogNear: 70, fogFar: 185,
      sunColor: '#fff6dc', sunIntensity: 2.4, ambient: '#dff2ff', ambientIntensity: 1.0,
      bodies: [{ ref: 'sun', size: 0.08, x: 0.62, y: 0.42 }],
    },
    track: { color: '#8e5bd6', edge: '#c39bff', stripe: '#f3e6ff' },
    music: { tempo: 112, scale: 'major', root: 60, mood: 'happy' },
  },
  // 1 ─ Sky
  {
    id: 'sky', name: { el: 'Στα Σύννεφα', en: 'The Sky' }, kind: 'sky', parent: null,
    fact: {
      el: 'Τα σύννεφα είναι φτιαγμένα από μικρούλες σταγόνες νερού!',
      en: 'Clouds are made of tiny little drops of water!',
    },
    uiColors: ['#bfe8ff', '#ffb3d9'],
    gravity: 1.0,
    fruits: ['cherry', 'peach', 'orange'],
    planet: {
      style: 'clouds', colors: ['#ffffff', '#e8f6ff', '#b9e2ff', '#ffd6ec'],
      rings: null, atmosphere: '#a8dcff', spin: 1.2,
    },
    sky: {
      top: '#4fb4ff', bottom: '#ffd3e8', stars: false,
      fog: '#ffe3f0', fogNear: 65, fogFar: 180,
      sunColor: '#ffeccc', sunIntensity: 2.5, ambient: '#fff0fa', ambientIntensity: 1.05,
      bodies: [{ ref: 'sun', size: 0.1, x: -0.55, y: 0.38 }],
    },
    track: { color: '#fdf7ff', edge: '#ffb3d9', stripe: '#9fd8ff' },
    music: { tempo: 100, scale: 'lydian', root: 65, mood: 'dreamy' },
  },
  // 2 ─ Moon
  {
    id: 'moon', name: { el: 'Σελήνη', en: 'Moon' }, kind: 'moon', parent: 'earth',
    fact: {
      el: 'Στη Σελήνη δεν φυσάει αέρας, έτσι οι πατημασιές μένουν για πάρα πολλά χρόνια!',
      en: 'There is no wind on the Moon, so footprints stay there for ages!',
    },
    uiColors: ['#f0f0f5', '#9a9aa8'],
    gravity: 0.6,
    fruits: ['grapes', 'pear'],
    planet: {
      style: 'cratered', colors: ['#d9d9e0', '#b4b4c0', '#8d8d9c', '#f2f2f6'],
      rings: null, atmosphere: null, spin: 0.7,
    },
    sky: space('#0b0830', '#2a1458', {
      sunIntensity: 2.3, ambient: '#c8c4ff', ambientIntensity: 0.95,
      bodies: [{ ref: 'earth', size: 0.22, x: 0.5, y: 0.4 }],
    }),
    track: { color: '#7ad9ff', edge: '#d6f4ff', stripe: '#ffffff' },
    music: { tempo: 96, scale: 'pentatonic', root: 62, mood: 'dreamy' },
  },
  // 3 ─ Mercury
  {
    id: 'mercury', name: { el: 'Ερμής', en: 'Mercury' }, kind: 'planet', parent: null,
    fact: {
      el: 'Ο Ερμής είναι ο πιο κοντινός πλανήτης στον Ήλιο!',
      en: 'Mercury is the closest planet to the Sun!',
    },
    uiColors: ['#d8c8b8', '#7d6b5d'],
    gravity: 0.7,
    fruits: ['lemon', 'apple', 'cherry'],
    planet: {
      style: 'cratered', colors: ['#bfae9c', '#9a8676', '#d9cbbb', '#6f5f52'],
      rings: null, atmosphere: null, spin: 0.5,
    },
    sky: space('#1a0a2e', '#4a2050', {
      sunColor: '#fff0c8', sunIntensity: 2.8, ambient: '#ffd9c4', ambientIntensity: 0.95,
      bodies: [{ ref: 'sun', size: 0.3, x: -0.55, y: 0.36 }],
    }),
    track: { color: '#5fe0b6', edge: '#c6fff0', stripe: '#ffffff' },
    music: { tempo: 120, scale: 'major', root: 64, mood: 'happy' },
  },
  // 4 ─ Venus
  {
    id: 'venus', name: { el: 'Αφροδίτη', en: 'Venus' }, kind: 'planet', parent: null,
    fact: {
      el: 'Η Αφροδίτη είναι ο πιο ζεστός πλανήτης, πιο καυτή κι από φούρνο!',
      en: 'Venus is the hottest planet, even hotter than an oven!',
    },
    uiColors: ['#ffe08a', '#e8902a'],
    gravity: 1.0,
    fruits: ['peach', 'orange', 'watermelon'],
    planet: {
      style: 'venus', colors: ['#ffe39a', '#f7c25a', '#e8963a', '#fff2c8'],
      rings: null, atmosphere: '#ffd27a', spin: 0.4,
    },
    sky: space('#1c0a34', '#5a2648', {
      sunColor: '#fff0d0', sunIntensity: 2.6, ambient: '#ffd8b8', ambientIntensity: 0.95,
      bodies: [{ ref: 'sun', size: 0.2, x: 0.58, y: 0.4 }],
    }),
    track: { color: '#b28cff', edge: '#e6d6ff', stripe: '#fff5c8' },
    music: { tempo: 108, scale: 'lydian', root: 57, mood: 'dreamy' },
  },
  // 5 ─ Mars
  {
    id: 'mars', name: { el: 'Άρης', en: 'Mars' }, kind: 'planet', parent: null,
    fact: {
      el: 'Ο Άρης είναι κόκκινος γιατί η σκόνη του έχει σκουριά!',
      en: 'Mars is red because its dust is full of rust!',
    },
    uiColors: ['#ff8a5c', '#a8321e'],
    gravity: 0.8,
    fruits: ['strawberry', 'watermelon', 'grapes'],
    planet: {
      style: 'rocky', colors: ['#e0623a', '#b8402a', '#f29a5e', '#7e2a1e', '#fff0e6'],
      rings: null, atmosphere: '#ffb08a', spin: 0.9,
    },
    sky: space('#1a0828', '#4e1a3a', {
      sunColor: '#ffe6cc', sunIntensity: 2.1, ambient: '#ffc8b8', ambientIntensity: 0.95,
      bodies: [{ ref: 'sun', size: 0.07, x: -0.6, y: 0.42 }],
    }),
    track: { color: '#4fc9ff', edge: '#c8f0ff', stripe: '#fff3b0' },
    music: { tempo: 124, scale: 'dorian', root: 57, mood: 'epic' },
  },
  // 6 ─ Phobos
  {
    id: 'phobos', name: { el: 'Φόβος', en: 'Phobos' }, kind: 'moon', parent: 'mars',
    fact: {
      el: 'Ο Φόβος κάνει τρεις γύρους γύρω από τον Άρη κάθε μέρα!',
      en: 'Phobos zooms around Mars three times every day!',
    },
    uiColors: ['#c9a98e', '#6e5444'],
    gravity: 0.55,
    fruits: ['pear', 'lemon'],
    planet: {
      style: 'potato', colors: ['#a88a72', '#8a6e5a', '#c9ad94', '#5e4a3c'],
      rings: null, atmosphere: null, spin: 1.4,
    },
    sky: space('#170828', '#3e1838', {
      sunIntensity: 2.0, ambient: '#f0c8c0', ambientIntensity: 0.95,
      bodies: [{ ref: 'mars', size: 0.42, x: -0.45, y: 0.32 }],
    }),
    track: { color: '#7dffb0', edge: '#dcffe9', stripe: '#ffffff' },
    music: { tempo: 116, scale: 'minor', root: 62, mood: 'spooky' },
  },
  // 7 ─ Deimos
  {
    id: 'deimos', name: { el: 'Δείμος', en: 'Deimos' }, kind: 'moon', parent: 'mars',
    fact: {
      el: 'Ο Δείμος είναι ένα από τα πιο μικρά φεγγάρια, σαν μια πόλη!',
      en: 'Deimos is one of the tiniest moons, about as big as a city!',
    },
    uiColors: ['#e0c8b0', '#8a7060'],
    gravity: 0.55,
    fruits: ['banana', 'cherry', 'peach'],
    planet: {
      style: 'potato', colors: ['#c4a88e', '#a68c74', '#dcc6b0', '#7a6250'],
      rings: null, atmosphere: null, spin: 1.2,
    },
    sky: space('#140a2c', '#3a1a44', {
      sunIntensity: 2.0, ambient: '#e8c8d8', ambientIntensity: 0.95,
      bodies: [{ ref: 'mars', size: 0.28, x: 0.5, y: 0.38 }],
    }),
    track: { color: '#ffd86b', edge: '#fff2c4', stripe: '#ff8fc8' },
    music: { tempo: 112, scale: 'pentatonic', root: 59, mood: 'dreamy' },
  },
  // 8 ─ Jupiter
  {
    id: 'jupiter', name: { el: 'Δίας', en: 'Jupiter' }, kind: 'planet', parent: null,
    fact: {
      el: 'Ο Δίας είναι τόσο μεγάλος που χωράνε μέσα του πάνω από 1000 Γαίες!',
      en: 'Jupiter is so big that more than 1000 Earths could fit inside!',
    },
    uiColors: ['#f5d2a0', '#c0703c'],
    gravity: 1.15,
    fruits: ['orange', 'watermelon', 'apple'],
    planet: {
      style: 'gas', colors: ['#f6dcb0', '#d9955a', '#fff3dc', '#b8603a', '#e8b27a'],
      rings: null, atmosphere: '#ffd8a8', spin: 1.6,
    },
    sky: space('#0e0a30', '#3a1c4e', {
      sunIntensity: 1.9, ambient: '#e0c8ff', ambientIntensity: 0.95,
      bodies: [{ ref: 'sun', size: 0.05, x: 0.62, y: 0.44 }],
    }),
    track: { color: '#5ab8ff', edge: '#c8e8ff', stripe: '#ffffff' },
    music: { tempo: 126, scale: 'major', root: 55, mood: 'epic' },
  },
  // 9 ─ Io
  {
    id: 'io', name: { el: 'Ιώ', en: 'Io' }, kind: 'moon', parent: 'jupiter',
    fact: {
      el: 'Η Ιώ έχει περισσότερα ηφαίστεια από κάθε άλλο μέρος!',
      en: 'Io has more erupting volcanoes than anywhere else!',
    },
    uiColors: ['#fff06a', '#e0601e'],
    gravity: 0.65,
    fruits: ['lemon', 'banana', 'strawberry'],
    planet: {
      style: 'lava', colors: ['#ffe84a', '#ffb02e', '#ff6a1e', '#d82a1a', '#fff8b0'],
      rings: null, atmosphere: '#ffcf6a', spin: 1.0,
    },
    sky: space('#1a0828', '#4a1a30', {
      sunColor: '#ffe8c8', sunIntensity: 1.9, ambient: '#ffc8a8', ambientIntensity: 1.0,
      bodies: [{ ref: 'jupiter', size: 0.6, x: -0.5, y: 0.3 }],
    }),
    track: { color: '#5ff0e0', edge: '#d0fff8', stripe: '#ffffff' },
    music: { tempo: 118, scale: 'minor', root: 58, mood: 'spooky' },
  },
  // 10 ─ Europa
  {
    id: 'europa', name: { el: 'Ευρώπη', en: 'Europa' }, kind: 'moon', parent: 'jupiter',
    fact: {
      el: 'Κάτω από τον πάγο της Ευρώπης κρύβεται ένας μεγάλος ωκεανός!',
      en: "Under Europa's ice there is a huge hidden ocean!",
    },
    uiColors: ['#fbf6ee', '#c89a7a'],
    gravity: 0.65,
    fruits: ['grapes', 'pear', 'cherry'],
    planet: {
      style: 'ice', colors: ['#f6f0e6', '#e2d2c0', '#c08a6a', '#ffffff'],
      rings: null, atmosphere: null, spin: 0.9,
    },
    sky: space('#0a0e34', '#1e2a60', {
      sunColor: '#eaf4ff', sunIntensity: 1.9, ambient: '#c8dcff', ambientIntensity: 1.0,
      bodies: [{ ref: 'jupiter', size: 0.5, x: 0.5, y: 0.32 }],
    }),
    track: { color: '#ff8fc8', edge: '#ffd6ec', stripe: '#ffffff' },
    music: { tempo: 104, scale: 'lydian', root: 64, mood: 'icy' },
  },
  // 11 ─ Ganymede
  {
    id: 'ganymede', name: { el: 'Γανυμήδης', en: 'Ganymede' }, kind: 'moon', parent: 'jupiter',
    fact: {
      el: 'Ο Γανυμήδης είναι το πιο μεγάλο φεγγάρι, πιο μεγάλο κι από τον Ερμή!',
      en: 'Ganymede is the biggest moon of all, even bigger than Mercury!',
    },
    uiColors: ['#d8ccbc', '#6e6052'],
    gravity: 0.7,
    fruits: ['apple', 'peach', 'grapes'],
    planet: {
      style: 'cratered', colors: ['#a89a88', '#7e7060', '#cfc4b4', '#5a4e44', '#e8e0d4'],
      rings: null, atmosphere: null, spin: 0.8,
    },
    sky: space('#0c0a30', '#2e1a52', {
      sunIntensity: 1.85, ambient: '#d0c8ff', ambientIntensity: 1.0,
      bodies: [{ ref: 'jupiter', size: 0.42, x: -0.52, y: 0.34 }],
    }),
    track: { color: '#ffb44a', edge: '#ffe2b0', stripe: '#ffffff' },
    music: { tempo: 122, scale: 'dorian', root: 60, mood: 'epic' },
  },
  // 12 ─ Callisto
  {
    id: 'callisto', name: { el: 'Καλλιστώ', en: 'Callisto' }, kind: 'moon', parent: 'jupiter',
    fact: {
      el: 'Η Καλλιστώ είναι γεμάτη κρατήρες, σαν μπαλάκι του γκολφ!',
      en: 'Callisto is covered in craters, just like a golf ball!',
    },
    uiColors: ['#a8a0b0', '#4a4050'],
    gravity: 0.7,
    fruits: ['cherry', 'lemon', 'watermelon'],
    planet: {
      style: 'cratered', colors: ['#7a7080', '#5a5262', '#a69eac', '#3e3846', '#e0dce6'],
      rings: null, atmosphere: null, spin: 0.7,
    },
    sky: space('#0a0828', '#261650', {
      sunIntensity: 1.8, ambient: '#c8c0ff', ambientIntensity: 1.0,
      bodies: [{ ref: 'jupiter', size: 0.32, x: 0.55, y: 0.36 }],
    }),
    track: { color: '#9dff6a', edge: '#e0ffd0', stripe: '#ffffff' },
    music: { tempo: 110, scale: 'minor', root: 62, mood: 'dreamy' },
  },
  // 13 ─ Saturn
  {
    id: 'saturn', name: { el: 'Κρόνος', en: 'Saturn' }, kind: 'planet', parent: null,
    fact: {
      el: 'Τα δαχτυλίδια του Κρόνου είναι φτιαγμένα από πάγο και πέτρες!',
      en: "Saturn's rings are made of chunks of ice and rock!",
    },
    uiColors: ['#fbe6b0', '#c8a060'],
    gravity: 1.0,
    fruits: ['banana', 'peach', 'pear'],
    planet: {
      style: 'gas', colors: ['#f8e2a8', '#e6c27a', '#fff4d6', '#d0a060', '#f0d090'],
      rings: { inner: 1.3, outer: 2.3, colors: ['#f4e2b8', '#c8a878'] },
      atmosphere: '#ffe8b0', spin: 1.5,
    },
    sky: space('#0e0a2e', '#30204e', {
      sunColor: '#fff2dc', sunIntensity: 1.7, ambient: '#e0d0ff', ambientIntensity: 1.0,
      bodies: [{ ref: 'sun', size: 0.04, x: -0.6, y: 0.44 }],
    }),
    track: { color: '#c07bff', edge: '#ead4ff', stripe: '#fff0b8' },
    music: { tempo: 116, scale: 'lydian', root: 63, mood: 'dreamy' },
  },
  // 14 ─ Titan
  {
    id: 'titan', name: { el: 'Τιτάνας', en: 'Titan' }, kind: 'moon', parent: 'saturn',
    fact: {
      el: 'Ο Τιτάνας έχει λίμνες και ποτάμια, αλλά όχι από νερό!',
      en: 'Titan has lakes and rivers, but they are not made of water!',
    },
    uiColors: ['#ffc870', '#b0682a'],
    gravity: 0.65,
    fruits: ['orange', 'apple'],
    planet: {
      style: 'venus', colors: ['#f0b060', '#d88a3a', '#ffd690', '#b86a2a'],
      rings: null, atmosphere: '#ffb860', spin: 0.6,
    },
    sky: space('#1a0e2a', '#4e2c3a', {
      sunColor: '#ffe0b0', sunIntensity: 1.6, ambient: '#ffd0a8', ambientIntensity: 1.05,
      fogNear: 50, fogFar: 160,
      bodies: [{ ref: 'saturn', size: 0.45, x: 0.48, y: 0.32 }],
    }),
    track: { color: '#58d8ff', edge: '#c8f2ff', stripe: '#ffffff' },
    music: { tempo: 106, scale: 'dorian', root: 56, mood: 'spooky' },
  },
  // 15 ─ Enceladus
  {
    id: 'enceladus', name: { el: 'Εγκέλαδος', en: 'Enceladus' }, kind: 'moon', parent: 'saturn',
    fact: {
      el: 'Ο Εγκέλαδος πετάει στο διάστημα σιντριβάνια από νερό και πάγο!',
      en: 'Enceladus shoots giant fountains of water and ice into space!',
    },
    uiColors: ['#ffffff', '#8ad0ff'],
    gravity: 0.6,
    fruits: ['strawberry', 'grapes', 'lemon'],
    planet: {
      style: 'ice', colors: ['#ffffff', '#e4f4ff', '#9ed8ff', '#5ab0e8'],
      rings: null, atmosphere: '#d8f0ff', spin: 1.1,
    },
    sky: space('#08103a', '#1a3068', {
      sunColor: '#eaf6ff', sunIntensity: 1.6, ambient: '#c8e4ff', ambientIntensity: 1.05,
      bodies: [{ ref: 'saturn', size: 0.55, x: -0.48, y: 0.3 }],
    }),
    track: { color: '#ff9a5c', edge: '#ffd8bc', stripe: '#ffffff' },
    music: { tempo: 112, scale: 'pentatonic', root: 67, mood: 'icy' },
  },
  // 16 ─ Uranus
  {
    id: 'uranus', name: { el: 'Ουρανός', en: 'Uranus' }, kind: 'planet', parent: null,
    fact: {
      el: 'Ο Ουρανός γυρίζει ξαπλωμένος στο πλάι, σαν μπάλα που κυλάει!',
      en: 'Uranus spins lying on its side, like a rolling ball!',
    },
    uiColors: ['#b8fff4', '#3ab8c8'],
    gravity: 1.0,
    fruits: ['pear', 'cherry', 'watermelon'],
    planet: {
      style: 'gas', colors: ['#a8f0ec', '#7adce0', '#c8fff8', '#5ac4d0'],
      rings: { inner: 1.5, outer: 1.8, colors: ['#d0e8f0', '#90b0c0'] },
      atmosphere: '#b0fff4', spin: 1.2,
    },
    sky: space('#0a0e34', '#1c2c5c', {
      sunColor: '#f0f6ff', sunIntensity: 1.5, ambient: '#c8f0ff', ambientIntensity: 1.05,
      bodies: [{ ref: 'sun', size: 0.03, x: 0.6, y: 0.45 }],
    }),
    track: { color: '#ff7ac0', edge: '#ffd0ea', stripe: '#fff6a0' },
    music: { tempo: 128, scale: 'lydian', root: 61, mood: 'dreamy' },
  },
  // 17 ─ Titania
  {
    id: 'titania', name: { el: 'Τιτανία', en: 'Titania' }, kind: 'moon', parent: 'uranus',
    fact: {
      el: 'Η Τιτανία πήρε το όνομά της από μια βασίλισσα των νεράιδων!',
      en: 'Titania is named after a fairy queen from a story!',
    },
    uiColors: ['#e4e0ec', '#7a7488'],
    gravity: 0.6,
    fruits: ['strawberry', 'peach', 'grapes'],
    planet: {
      style: 'ice', colors: ['#c8c4d0', '#a8a2b4', '#e6e2ee', '#7c768a'],
      rings: null, atmosphere: null, spin: 0.9,
    },
    sky: space('#0c0a34', '#2a1e5e', {
      sunIntensity: 1.45, ambient: '#d8d0ff', ambientIntensity: 1.1,
      bodies: [{ ref: 'uranus', size: 0.4, x: -0.5, y: 0.33 }],
    }),
    track: { color: '#ffd24a', edge: '#fff0b8', stripe: '#c07bff' },
    music: { tempo: 132, scale: 'major', root: 65, mood: 'epic' },
  },
  // 18 ─ Neptune
  {
    id: 'neptune', name: { el: 'Ποσειδώνας', en: 'Neptune' }, kind: 'planet', parent: null,
    fact: {
      el: 'Στον Ποσειδώνα φυσάνε οι πιο γρήγοροι άνεμοι από κάθε πλανήτη!',
      en: 'Neptune has the fastest winds of any planet!',
    },
    uiColors: ['#6a9cff', '#1a3aa8'],
    gravity: 1.0,
    fruits: ['banana', 'lemon', 'orange'],
    planet: {
      style: 'gas', colors: ['#3a6cff', '#2a4ad8', '#6a9cff', '#1a30a0', '#c8dcff'],
      rings: null, atmosphere: '#7aa8ff', spin: 1.4,
    },
    sky: space('#060a38', '#142a70', {
      sunColor: '#f0f4ff', sunIntensity: 1.45, ambient: '#b8ccff', ambientIntensity: 1.1,
      bodies: [{ ref: 'sun', size: 0.025, x: -0.6, y: 0.45 }],
    }),
    track: { color: '#5affc8', edge: '#d0fff0', stripe: '#ffffff' },
    music: { tempo: 136, scale: 'dorian', root: 57, mood: 'epic' },
  },
  // 19 ─ Triton
  {
    id: 'triton', name: { el: 'Τρίτωνας', en: 'Triton' }, kind: 'moon', parent: 'neptune',
    fact: {
      el: 'Ο Τρίτωνας γυρίζει ανάποδα γύρω από τον Ποσειδώνα!',
      en: 'Triton goes around Neptune backwards!',
    },
    uiColors: ['#ffe0ec', '#c08aa8'],
    gravity: 0.6,
    fruits: ['cherry', 'watermelon', 'strawberry'],
    planet: {
      style: 'ice', colors: ['#f8d8e4', '#e8b4c8', '#fff0f4', '#c890aa', '#a8c8e8'],
      rings: null, atmosphere: null, spin: 1.0,
    },
    sky: space('#0a0836', '#26186a', {
      sunIntensity: 1.4, ambient: '#d0c8ff', ambientIntensity: 1.1,
      bodies: [{ ref: 'neptune', size: 0.5, x: 0.48, y: 0.3 }],
    }),
    track: { color: '#ffb84a', edge: '#ffe6bc', stripe: '#ff6ab0' },
    music: { tempo: 140, scale: 'minor', root: 60, mood: 'epic' },
  },
];

export const LEVELS = DEFS.map((def, i) => ({
  ...def,
  ...ramp(i),
  theme: def.id,
}));

export function levelIndex(id) {
  return LEVELS.findIndex((l) => l.id === id);
}

export function levelById(id) {
  return LEVELS.find((l) => l.id === id) || null;
}
