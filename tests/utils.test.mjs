import test from 'node:test';
import assert from 'node:assert/strict';
import {
  escapeHtml, isExternalUrl, resolveAssetUrl, formatTime, findActiveSentenceIndex,
  getSentenceLoopRange, matchShadowingSentence, filterEpisodes,
  PLAY_MODES, normalizePlayMode, nextPlayMode, pickNextEpisode,
  getLineDistanceBucket, findClosestIndex
} from '../js/utils.js';

test('escapeHtml encodes HTML metacharacters and tolerates empty values', () => {
  assert.equal(escapeHtml('<>&"\''), '&lt;&gt;&amp;&quot;&#39;');
  assert.equal(escapeHtml(null), '');
  assert.equal(escapeHtml(undefined), '');
});

test('assets resolve under their directory or stay on HTTP(S)', () => {
  assert.equal(resolveAssetUrl('./demo/', '/audio.wav'), './demo/audio.wav');
  assert.equal(resolveAssetUrl('./demo', './track/a #1.wav'), './demo/track/a%20%231.wav');
  for (const url of ['https://example.com/a.mp3?x=1', 'http://example.com/a']) {
    assert.equal(isExternalUrl(url), true);
    assert.equal(resolveAssetUrl('./demo', url), url);
  }
  for (const path of ['../a', 'x/../b', '%2e%2e/a', '..\\bad', 'javascript:alert(1)', '', null]) {
    assert.equal(resolveAssetUrl('./demo', path), '');
  }
});

test('formatTime pads the clock and handles invalid times', () => {
  for (const t of [0, NaN, -2, Infinity]) assert.equal(formatTime(t), '00:00');
  assert.equal(formatTime(9.8), '00:09');
  assert.equal(formatTime(612), '10:12');
  assert.equal(formatTime(3602), '1:00:02');
});

const lines = [
  { id: 0, en: 'Here we go!', start: 0.1, end: 2.5 },
  { id: 1, en: 'Don’t panic, Lily.', start: 3, end: 5 },
  { en: 'Lily?' }
];

test('active sentence respects gaps and half-open timestamp intervals', () => {
  for (const t of [0, 2.5, 2.8, 5, 6, NaN]) assert.equal(findActiveSentenceIndex(lines, t), -1);
  assert.equal(findActiveSentenceIndex(lines, 0.1), 0);
  assert.equal(findActiveSentenceIndex(lines, 4), 1);
  assert.equal(findActiveSentenceIndex([{ en: 'Hi' }], 1), -1);
});

test('sentence loops include both buffers and clamp to media boundaries', () => {
  assert.deepEqual(getSentenceLoopRange(lines[0], 10), { start: 0, end: 2.7 });
  assert.deepEqual(getSentenceLoopRange(lines[1], 5.1), { start: 2.85, end: 5.1 });
  assert.deepEqual(getSentenceLoopRange(lines[1], NaN), { start: 2.85, end: 5.2 });
  for (const s of [lines[2], { start: 3, end: 2 }, { start: -1, end: 2 }, null]) {
    assert.equal(getSentenceLoopRange(s, 6), null);
  }
});

test('shadowing prefers ID then normalized full sentence then substring', () => {
  assert.equal(matchShadowingSentence({ text: 'Lily', sentence_id: '0' }, lines), lines[0]);
  assert.equal(matchShadowingSentence("DON'T PANIC lily!", lines), lines[1]);
  assert.equal(matchShadowingSentence('Lily', lines), lines[2]);
  assert.equal(matchShadowingSentence({ text: 'we go', sentence_id: 42 }, lines), lines[0]);
  assert.equal(matchShadowingSentence('missing', lines), null);
  assert.equal(matchShadowingSentence('...', lines), null);
});

test('episode filtering combines free text with exact topic', () => {
  const a = { title: 'Station', date: '2026-12-29', summary_zh: '赶车', episode: 17, topic: 'travel', level: 'Intermediate' };
  const episodes = [a, { title: 'Home', topic: 'daily' }];
  for (const query of ['station ', '12-29', '赶车', '17', 'TRAVEL', 'inter']) {
    assert.deepEqual(filterEpisodes(episodes, { query, topic: 'all' }), [a]);
  }
  assert.deepEqual(filterEpisodes(episodes, { query: 'station', topic: 'daily' }), []);
  assert.deepEqual(filterEpisodes(episodes, { topic: 'trav' }), []);
  assert.deepEqual(filterEpisodes(episodes, { topic: '' }), episodes);
});

test('normalizePlayMode accepts valid modes and falls back to list', () => {
  assert.deepEqual(PLAY_MODES, ['list', 'single', 'shuffle']);
  assert.equal(normalizePlayMode('list'), 'list');
  assert.equal(normalizePlayMode('single'), 'single');
  assert.equal(normalizePlayMode('shuffle'), 'shuffle');
  for (const bad of ['invalid', '', null, undefined, 123]) {
    assert.equal(normalizePlayMode(bad), 'list');
  }
});

test('nextPlayMode cycles list -> single -> shuffle -> list', () => {
  assert.equal(nextPlayMode('list'), 'single');
  assert.equal(nextPlayMode('single'), 'shuffle');
  assert.equal(nextPlayMode('shuffle'), 'list');
  assert.equal(nextPlayMode('unknown'), 'single');
});

test('pickNextEpisode handles empty, single, list wrap, and non-repeating shuffle', () => {
  assert.equal(pickNextEpisode([], 'a', 'list'), null);
  assert.equal(pickNextEpisode(null, 'a', 'shuffle'), null);
  const only = [{ slug: 'only' }];
  for (const mode of PLAY_MODES) {
    assert.equal(pickNextEpisode(only, 'only', mode), only[0]);
  }
  const eps = [{ slug: 'a' }, { slug: 'b' }, { slug: 'c' }];
  assert.equal(pickNextEpisode(eps, 'b', 'single'), eps[1]);
  assert.equal(pickNextEpisode(eps, 'missing', 'single'), eps[0]);
  assert.equal(pickNextEpisode(eps, 'a', 'list'), eps[1]);
  assert.equal(pickNextEpisode(eps, 'c', 'list'), eps[0]);
  assert.equal(pickNextEpisode(eps, 'missing', 'list'), eps[0]);
  assert.equal(pickNextEpisode(eps, 'b', 'shuffle', () => 0), eps[0]);
  assert.equal(pickNextEpisode(eps, 'b', 'shuffle', () => 0.5), eps[2]);
  assert.equal(pickNextEpisode(eps, 'b', 'shuffle', () => 0.9999), eps[2]);
  assert.equal(pickNextEpisode(eps, 'b', 'shuffle', () => 1), eps[2]);
  assert.equal(pickNextEpisode(eps, 'missing', 'shuffle', () => 0.5), eps[1]);
  assert.equal(pickNextEpisode(eps, 'a', 'shuffle', () => NaN), eps[1]);
});

test('getLineDistanceBucket returns distance tiers or none', () => {
  assert.equal(getLineDistanceBucket(0, -1), 'none');
  assert.equal(getLineDistanceBucket(0, 0), '0');
  assert.equal(getLineDistanceBucket(1, 0), '1');
  assert.equal(getLineDistanceBucket(3, 5), '2');
  assert.equal(getLineDistanceBucket(8, 5), '3');
  assert.equal(getLineDistanceBucket(9, 5), 'far');
  assert.equal(getLineDistanceBucket(0, 5), 'far');
});

test('findClosestIndex locates nearest center with binary search', () => {
  assert.equal(findClosestIndex([], 100), -1);
  assert.equal(findClosestIndex([10, 20], NaN), -1);
  assert.equal(findClosestIndex([50], 0), 0);
  assert.equal(findClosestIndex([50], 999), 0);
  const centers = [100, 200, 300, 450, 700];
  assert.equal(findClosestIndex(centers, 50), 0);
  assert.equal(findClosestIndex(centers, 150), 0);
  assert.equal(findClosestIndex(centers, 151), 1);
  assert.equal(findClosestIndex(centers, 300), 2);
  assert.equal(findClosestIndex(centers, 574), 3);
  assert.equal(findClosestIndex(centers, 580), 4);
  assert.equal(findClosestIndex(centers, 999), 4);
  const big = Array.from({ length: 400 }, (_, i) => i * 64);
  assert.equal(findClosestIndex(big, 12800), 200);
});
