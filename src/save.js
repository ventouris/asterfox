import { SAVE_KEY } from './config.js';

const fresh = () => ({ unlocked: 1, levels: {}, lang: 'el', muted: false });

export function loadSave() {
  try {
    const raw = JSON.parse(localStorage.getItem(SAVE_KEY));
    if (raw && typeof raw === 'object') {
      return { ...fresh(), ...raw, levels: { ...(raw.levels || {}) } };
    }
  } catch { /* corrupted or unavailable storage: start fresh */ }
  return fresh();
}

export function writeSave(save) {
  try { localStorage.setItem(SAVE_KEY, JSON.stringify(save)); } catch { /* private mode etc. */ }
}

/**
 * Record a finished level. Returns { newBest, unlockedNext }.
 * Best stars and best time are kept independently; coins/fruits keep the best run.
 */
export function recordResult(save, levelIdx, levelId, totalLevels, { stars, time, coins, fruits }) {
  const prev = save.levels[levelId];
  const newBest = !prev || time < prev.bestTime;
  save.levels[levelId] = {
    stars: Math.max(prev?.stars || 0, stars),
    bestTime: prev ? Math.min(prev.bestTime, time) : time,
    coins: Math.max(prev?.coins || 0, coins),
    fruits: Math.max(prev?.fruits || 0, fruits),
  };
  let unlockedNext = false;
  if (levelIdx + 1 < totalLevels && save.unlocked < levelIdx + 2) {
    save.unlocked = levelIdx + 2;
    unlockedNext = true;
  }
  writeSave(save);
  return { newBest: newBest && !!prev, unlockedNext };
}
