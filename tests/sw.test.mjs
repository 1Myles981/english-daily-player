import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const scope = 'https://example.org/english-daily-player/';
const source = readFileSync(new URL('../sw.js', import.meta.url), 'utf8');

function worker(fetch) {
  const saved = new Map();
  const handlers = {};
  const cache = {
    put: (key, response) => Promise.resolve(saved.set(key, response)),
    match: key => saved.get(key)?.clone()
  };
  const self = {
    location: new URL(scope), registration: { scope },
    addEventListener(type, listener) { handlers[type] = listener; }
  };
  runInNewContext(source, { URL, self, fetch, caches: { open: async () => cache } });
  return (path, options = {}) => {
    const request = { method: 'GET', headers: new Headers(), url: new URL(path, scope).href, ...options };
    let intercepted;
    handlers.fetch({ request, respondWith(response) { intercepted = response; } });
    return intercepted;
  };
}

test('service worker never intercepts media, ranges, cross-origin or non-GET requests', () => {
  const request = worker(() => assert.fail('unexpected fetch'));
  for (const ext of ['mp3', 'm4a', 'wav', 'ogg', 'aac', 'flac', 'webm', 'MP3']) {
    assert.equal(request('episodes/1/audio.' + ext + '?v=3'), undefined);
  }
  for (const options of [{ method: 'POST' }, { destination: 'audio' }, { destination: 'video' },
    { headers: new Headers({ Range: 'bytes=10-' }) }]) {
    assert.equal(request('demo/episode.json', options), undefined);
  }
  assert.equal(request('https://cdn.example.org/episode.json'), undefined);
  assert.equal(request('https://example.org/unrelated/index.json'), undefined);
});

test('network-first refresh updates the offline copy for each JSON path', async () => {
  let online = true;
  let version = 1;
  const request = worker(async () => {
    if (!online) throw new Error('offline');
    return new Response(String(version));
  });
  const read = async path => (await request(path)).text();
  assert.equal(await read('episodes/index.json'), '1');
  version = 2;
  assert.equal(await read('episodes/index.json?t=123'), '2');
  version = 3;
  assert.equal(await read('episodes/1/episode.json'), '3');
  online = false;
  assert.equal(await read('episodes/index.json?t=456'), '2');
  assert.equal(await read('episodes/1/episode.json'), '3');
  await assert.rejects(read('episodes/2/episode.json'), /offline/);
});
