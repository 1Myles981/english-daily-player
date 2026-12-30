const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

export function escapeHtml(str) {
  return String(str ?? '').replace(/[&<>"']/g, char => entities[char]);
}

export function isExternalUrl(value) {
  return /^https?:\/\//i.test(value);
}

export function resolveAssetUrl(baseDir, value) {
  if (typeof value !== 'string' || !value.trim()) return '';
  if (isExternalUrl(value)) return value;
  const path = value.replace(/^\/+/, '').replace(/^\.\//, '');
  if (!path || /[\\:\x00-\x1f]|\.\.|%(?:2e|2f|5c)/i.test(path)) return '';
  const base = (baseDir || '.').replace(/\/+$/, '');
  return base + '/' + path.split('/').map(encodeURIComponent).join('/');
}

export function formatTime(seconds) {
  const total = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  const hours = Math.floor(total / 3600);
  const pad = n => String(n).padStart(2, '0');
  return (hours ? hours + ':' : '') + pad(Math.floor(total / 60) % 60) + ':' + pad(total % 60);
}

export function hasTiming(sentence) {
  return Number.isFinite(sentence?.start) && sentence.start >= 0 &&
    Number.isFinite(sentence.end) && sentence.end >= sentence.start;
}

export function findActiveSentenceIndex(sentences, currentTime) {
  return sentences.findIndex(s => hasTiming(s) && currentTime >= s.start && currentTime < s.end);
}

export function getSentenceLoopRange(sentence, durationSec) {
  if (!hasTiming(sentence)) return null;
  const duration = Number.isFinite(durationSec) && durationSec > 0 ? durationSec : Infinity;
  return { start: Math.max(0, sentence.start - 0.15), end: Math.min(duration, sentence.end + 0.20) };
}

function normalize(text) {
  return String(text ?? '').toLowerCase().replace(/[’']/g, '').replace(/[\p{P}\s]+/gu, ' ').trim();
}

export function matchShadowingSentence(item, sentences) {
  if (item?.sentence_id != null) {
    const byId = sentences.find(s => s.id != null && String(s.id) === String(item.sentence_id));
    if (byId) return byId;
  }
  const text = normalize(typeof item === 'string' ? item : item?.text);
  if (!text) return null;
  return sentences.find(s => normalize(s.en) === text) ??
    sentences.find(s => normalize(s.en).includes(text)) ?? null;
}

export function filterEpisodes(episodes, { query = '', topic = 'all' } = {}) {
  const term = query.trim().toLowerCase();
  return episodes.filter(ep => (!topic || topic === 'all' || ep.topic === topic) &&
    [ep.title, ep.summary_zh, ep.date, ep.episode, ep.topic, ep.level]
      .some(value => String(value ?? '').toLowerCase().includes(term)));
}

export const PLAY_MODES = ['list', 'single', 'shuffle'];

export function normalizePlayMode(mode) {
  return PLAY_MODES.includes(mode) ? mode : 'list';
}

export function nextPlayMode(mode) {
  const current = normalizePlayMode(mode);
  return PLAY_MODES[(PLAY_MODES.indexOf(current) + 1) % PLAY_MODES.length];
}

export function pickNextEpisode(episodes, currentSlug, playMode, randomFn = Math.random) {
  if (!Array.isArray(episodes) || episodes.length === 0) return null;
  const mode = normalizePlayMode(playMode);
  const idx = episodes.findIndex(ep => ep.slug === currentSlug);
  if (mode === 'single') return idx >= 0 ? episodes[idx] : episodes[0];
  if (mode === 'list') return idx >= 0 ? episodes[(idx + 1) % episodes.length] : episodes[0];
  if (episodes.length === 1) return episodes[0];
  const candidates = idx >= 0 ? episodes.filter((_, i) => i !== idx) : episodes;
  const r = Number(randomFn());
  const pick = Math.min(candidates.length - 1, Math.max(0, Math.floor((Number.isFinite(r) ? r : 0) * candidates.length)));
  return candidates[pick];
}

export function getLineDistanceBucket(index, activeIndex) {
  if (!Number.isInteger(index) || !Number.isInteger(activeIndex) || activeIndex < 0) return 'none';
  const d = Math.abs(index - activeIndex);
  return d <= 3 ? String(d) : 'far';
}

export function findClosestIndex(centers, target) {
  if (!Array.isArray(centers) || centers.length === 0 || !Number.isFinite(target)) return -1;
  let lo = 0;
  let hi = centers.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (centers[mid] < target) lo = mid + 1;
    else hi = mid;
  }
  if (lo > 0 && Math.abs(centers[lo - 1] - target) <= Math.abs(centers[lo] - target)) return lo - 1;
  return lo;
}
