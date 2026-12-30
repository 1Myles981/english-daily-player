const memory = new Map();
const defaults = { rate: 1, displayMode: 'bilingual', autoScroll: true, theme: 'system', playMode: 'list' };

function read(key, fallback) {
  if (memory.has(key)) return memory.get(key);
  try {
    return JSON.parse(localStorage.getItem('daily-english:' + key)) ?? fallback;
  } catch {
    return fallback;
  }
}

function save(key, value) {
  memory.set(key, value);
  try {
    localStorage.setItem('daily-english:' + key, JSON.stringify(value));
  } catch {
    // The in-memory copy remains usable when storage is blocked or full.
  }
}

export function getPreferences() {
  return { ...defaults, ...read('preferences', {}) };
}

export function savePreferences(preferences) {
  save('preferences', preferences);
}

export function getProgress(key) {
  return read('progress:' + key, { time: 0, duration: 0, completed: false, lastPlayedAt: null });
}

export function saveProgress(key, { time, duration, completed }) {
  save('progress:' + key, { time, duration, completed, lastPlayedAt: new Date().toISOString() });
}

export function getChecks(key) {
  return new Set(read('checks:' + key, []));
}

export function saveChecks(key, checks) {
  save('checks:' + key, [...checks]);
}
