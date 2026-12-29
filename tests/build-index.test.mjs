import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildIndex, stageSite, validateEpisode } from '../scripts/build-index.mjs';

const script = fileURLToPath(new URL('../scripts/build-index.mjs', import.meta.url));
const valid = { date: '2026-12-29', title: 'At the station', audio: 'audio.mp3', sentences: [{ en: 'Hi!' }] };

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'english-player-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, 'episodes');
  mkdirSync(dir);
  const cli = (...args) => spawnSync(process.execPath, [script, ...args], { cwd: root, encoding: 'utf8' });
  function add(slug, data = valid, audio = 'sound') {
    const folder = join(dir, slug);
    mkdirSync(folder);
    writeFileSync(join(folder, 'episode.json'), typeof data === 'string' ? data : JSON.stringify(data));
    if (audio !== null) writeFileSync(join(folder, 'audio.mp3'), audio);
    return folder;
  }
  return { root, dir, add, cli };
}

test('empty episode directory ignores files and writes a versioned index', t => {
  const { dir } = fixture(t);
  writeFileSync(join(dir, '.gitkeep'), '');
  const index = buildIndex(dir, { write: true });
  assert.equal(index.version, 1);
  assert.equal(new Date(index.generated_at).toISOString(), index.generated_at);
  assert.deepEqual(index.episodes, []);
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'index.json'))), index);
});

test('local media, detected cover, timestamps and study counts appear in index', t => {
  const { dir, add } = fixture(t);
  const data = { ...valid, episode: 17, topic: 'travel', level: 'intermediate', summary_zh: '出行', duration_sec: 16,
    sentences: [{ en: 'Hi!', start: 0, end: 1 }, { en: 'Bye!' }],
    expressions: [{ phrase: 'Hi' }], shadowing: ['Hi!', { text: 'Bye!' }] };
  const folder = add('train', data);
  writeFileSync(join(folder, 'cover.jpg'), 'cover');
  assert.deepEqual(buildIndex(dir).episodes, [{
    slug: 'train', path: './episodes/train', json: './episodes/train/episode.json',
    date: valid.date, title: valid.title, episode: 17, topic: 'travel', level: 'intermediate',
    summary_zh: '出行', duration_sec: 16, audio: './episodes/train/audio.mp3',
    cover: './episodes/train/cover.jpg', has_timestamps: true, sentence_count: 2,
    expression_count: 1, shadowing_count: 2
  }]);
});

test('external media bypasses file checks and untimed sentences are supported', t => {
  const { add } = fixture(t);
  const audio = 'https://example.org/track.mp3?t=1';
  const cover = 'http://example.org/cover.jpg';
  const ep = validateEpisode(add('remote', { ...valid, audio, cover }, null));
  assert.equal(ep.audio, audio);
  assert.equal(ep.cover, cover);
  assert.equal(ep.has_timestamps, false);
});

test('explicit blank covers suppress discovery and partial times are not seekable', t => {
  const { add } = fixture(t);
  for (const cover of [null, '']) {
    const dir = add('day' + cover, { ...valid, cover, sentences: [{ en: 'Hi', start: 0 }] });
    writeFileSync(join(dir, 'cover.png'), 'cover');
    const row = validateEpisode(dir);
    assert.equal(row.cover, null);
    assert.equal(row.has_timestamps, false);
  }
});

test('order is descending date, numeric episode, then slug', t => {
  const { add, dir } = fixture(t);
  add('old', { ...valid, date: '2026-12-28', episode: 99 });
  add('a', { ...valid, episode: '10' });
  add('b', { ...valid, episode: 10 });
  add('c', { ...valid, episode: '9' });
  assert.deepEqual(buildIndex(dir).episodes.map(x => x.slug), ['b', 'a', 'c', 'old']);
});

test('bad JSON, invalid roots and missing fields are rejected with context', t => {
  const { add } = fixture(t);
  const cases = [
    ['{', /invalid JSON/], [null, /object/], [[], /object/],
    [{ ...valid, date: ' ' }, /date/], [{ ...valid, title: undefined }, /title/],
    [{ ...valid, audio: '' }, /audio/], [{ ...valid, sentences: {} }, /sentences/],
    [{ ...valid, sentences: [{}] }, /en must/], [{ ...valid, sentences: [{ en: ' ' }] }, /en must/],
    [{ ...valid, expressions: [{}] }, /expressions/], [{ ...valid, shadowing: {} }, /shadowing/]
  ];
  for (const [i, [data, error]] of cases.entries()) {
    const dir = add(String(i), data);
    assert.throws(() => validateEpisode(dir), error);
  }
});

test('unsafe paths, missing files and zero-byte media fail validation', t => {
  const { add } = fixture(t);
  let id = 0;
  for (const key of ['audio', 'cover']) {
    for (const value of ['../audio.mp3', '/audio.mp3', 'C:\\audio.mp3', 'a\\b', '%2e%2e/audio.mp3', 'file:abc']) {
      assert.throws(() => validateEpisode(add(String(++id), { ...valid, [key]: value })), /unsafe path/);
    }
  }
  assert.throws(() => validateEpisode(add('missing', valid, null)), /audio file missing/);
  assert.throws(() => validateEpisode(add('empty', valid, '')), /audio must be a non-empty file/);
  assert.throws(() => validateEpisode(add('cover', { ...valid, cover: 'photo.png' })), /cover file missing/);
  const empty = add('art', { ...valid, cover: 'photo.png' });
  writeFileSync(join(empty, 'photo.png'), '');
  assert.throws(() => validateEpisode(empty), /cover must be a non-empty file/);
});

test('invalid timestamps include negative, reversed, non-number and infinite values', t => {
  const { add } = fixture(t);
  for (const [i, [start, end]] of [[-1, 0], [2, 1], ['0', 1], [null, 1], [0, -1]].entries()) {
    const dir = add(String(i), { ...valid, sentences: [{ en: 'Hi', start, end }] });
    assert.throws(() => validateEpisode(dir), /sentences\[0\]/);
  }
  const raw = JSON.stringify(valid).replace('"Hi!"', '"Hi!", "start":1e400');
  assert.throws(() => validateEpisode(add('infinite', raw)), /finite/);
});

test('CLI check is read-only, reports all broken folders and never overwrites a good index', t => {
  const { dir, add, cli } = fixture(t);
  add('good');
  assert.equal(cli('--check').status, 0);
  assert.deepEqual(readdirSync(dir), ['good']);
  assert.equal(cli().status, 0);
  const read = () => readFileSync(join(dir, 'index.json'), 'utf8');
  const before = read();
  assert.equal(JSON.parse(before).episodes[0].slug, 'good');
  add('broken', '{');
  mkdirSync(join(dir, 'absent'));
  for (const flag of ['--check', '--write']) {
    const result = cli(flag);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /broken.*invalid JSON/);
    assert.match(result.stderr, /absent.*episode.json/);
    assert.equal(read(), before);
  }
});

test('CLI stage copies only production assets and generates a separate index', t => {
  const { root, dir, add, cli } = fixture(t);
  const files = ['index.html', 'manifest.webmanifest', 'sw.js'];
  const dirs = ['css', 'js', 'icons', 'demo'];
  for (const name of [...files, 'README.md']) writeFileSync(join(root, name), name);
  for (const name of dirs) {
    mkdirSync(join(root, name));
    writeFileSync(join(root, name, 'asset'), name);
  }
  add('today');
  writeFileSync(join(dir, 'index.json'), 'original');
  const result = cli('--stage', '_site');
  assert.equal(result.status, 0, result.stderr);
  const out = join(root, '_site');
  assert.deepEqual(readdirSync(out).sort(), [...files, ...dirs, 'episodes'].sort());
  for (const name of dirs) assert.equal(readFileSync(join(out, name, 'asset'), 'utf8'), name);
  assert.equal(JSON.parse(readFileSync(join(out, 'episodes', 'index.json'))).episodes[0].slug, 'today');
  assert.equal(readFileSync(join(dir, 'index.json'), 'utf8'), 'original');
  assert.throws(() => stageSite('episodes/sub', root), /Cannot stage/);
  assert.throws(() => stageSite('.', root), /must be empty/);
});
