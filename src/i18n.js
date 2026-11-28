// Asterfox — Greek / English strings.  Greek ('el') is the default.
// t(key, vars) replaces {name}-style placeholders with vars.name.

const STRINGS = {
  el: {
    'title.logo': 'Άστερφοξ',
    'title.sub': 'Asterfox',
    'title.play': 'Παίζουμε!',
    'title.tagline': 'Ένα ταξίδι στα αστέρια!',

    'common.back': 'Πίσω',
    'common.mute': 'Ήχος',
    'common.lang': 'Γλώσσα',

    'select.title': 'Διάλεξε πίστα',
    'select.play': 'Πάμε!',
    'select.fact': 'Το ήξερες;',
    'select.best': 'Ρεκόρ',
    'select.new': 'Καινούργια πίστα!',
    'select.locked': 'Κλειδωμένη',
    'select.level': 'Πίστα {n}',
    'intro.title': 'Επόμενη στάση!',
    'kind.planet': 'Πλανήτης',
    'kind.moon': 'Φεγγάρι',
    'kind.sky': 'Ουρανός',

    'hud.lives': 'Ζωές',
    'hud.coins': 'Κέρματα',
    'hud.fruits': 'Φρούτα',
    'hud.time': 'Χρόνος',
    'hud.pause': 'Παύση',
    'power.ghost': 'Φάντασμα',
    'power.boost': 'Ταχύτητα',

    'countdown.go': 'Πάμε!',

    'pause.title': 'Παύση',
    'pause.resume': 'Συνέχεια',
    'pause.retry': 'Ξανά',
    'pause.menu': 'Μενού',

    'results.bravo': 'Μπράβο!',
    'results.time': 'Χρόνος',
    'results.coins': 'Κέρματα',
    'results.fruits': 'Φρούτα',
    'results.newBest': 'Νέο ρεκόρ!',
    'results.unlocked': 'Ξεκλείδωσες: {name}!',
    'results.unlockedGeneric': 'Ξεκλείδωσες καινούργια πίστα!',
    'results.allDone': 'Ταξίδεψες σε όλο το ηλιακό σύστημα!',
    'results.menu': 'Μενού',
    'results.retry': 'Ξανά',
    'results.next': 'Επόμενη',

    'gameover.title': 'Ωχ! Τελείωσαν οι ζωές…',
    'gameover.progress': 'Έφτασες ως το {pct}%!',
    'gameover.cheer': 'Δεν πειράζει! Δοκίμασε ξανά, μπορείς!',
    'gameover.retry': 'Ξανά',
    'gameover.menu': 'Μενού',

    'hint.touch': 'Σύρε',
    'hint.keys': 'Πλήκτρα',
    'hint.space': 'Space',
  },
  en: {
    'title.logo': 'Asterfox',
    'title.sub': 'Άστερφοξ',
    'title.play': "Let's play!",
    'title.tagline': 'A trip to the stars!',

    'common.back': 'Back',
    'common.mute': 'Sound',
    'common.lang': 'Language',

    'select.title': 'Pick a level',
    'select.play': "Let's go!",
    'select.fact': 'Did you know?',
    'select.best': 'Best',
    'select.new': 'New level!',
    'select.locked': 'Locked',
    'select.level': 'Level {n}',
    'intro.title': 'Next stop!',
    'kind.planet': 'Planet',
    'kind.moon': 'Moon',
    'kind.sky': 'Sky',

    'hud.lives': 'Lives',
    'hud.coins': 'Coins',
    'hud.fruits': 'Fruits',
    'hud.time': 'Time',
    'hud.pause': 'Pause',
    'power.ghost': 'Ghost',
    'power.boost': 'Speed',

    'countdown.go': 'Go!',

    'pause.title': 'Paused',
    'pause.resume': 'Resume',
    'pause.retry': 'Again',
    'pause.menu': 'Menu',

    'results.bravo': 'Well done!',
    'results.time': 'Time',
    'results.coins': 'Coins',
    'results.fruits': 'Fruits',
    'results.newBest': 'New record!',
    'results.unlocked': 'You unlocked: {name}!',
    'results.unlockedGeneric': 'You unlocked a new level!',
    'results.allDone': 'You travelled the whole solar system!',
    'results.menu': 'Menu',
    'results.retry': 'Again',
    'results.next': 'Next',

    'gameover.title': 'Oops! Out of lives…',
    'gameover.progress': 'You got {pct}% of the way!',
    'gameover.cheer': "That's okay! Try again, you can do it!",
    'gameover.retry': 'Again',
    'gameover.menu': 'Menu',

    'hint.touch': 'Swipe',
    'hint.keys': 'Keys',
    'hint.space': 'Space',
  },
};

let lang = 'el';

export function setLang(l) {
  lang = l === 'en' ? 'en' : 'el';
  if (typeof document !== 'undefined') document.documentElement.lang = lang;
}

export function getLang() { return lang; }

export function t(key, vars) {
  let s = STRINGS[lang][key];
  if (s == null) s = STRINGS.el[key];
  if (s == null) return key;
  if (vars) s = s.replace(/\{(\w+)\}/g, (m, k) => (vars[k] != null ? String(vars[k]) : m));
  return s;
}

export function levelName(level) {
  if (!level) return '';
  const n = level.name;
  if (!n) return level.id || '';
  if (typeof n === 'string') return n;
  return n[lang] || n.el || n.en || level.id || '';
}

/** Localised fun fact of a level ('' if none). */
export function levelFact(level) {
  const f = level && level.fact;
  if (!f) return '';
  if (typeof f === 'string') return f;
  return f[lang] || f.el || f.en || '';
}
