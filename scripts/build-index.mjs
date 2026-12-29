import {
  cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync,
  realpathSync, statSync, writeFileSync
} from 'node:fs';
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { hasTiming, isExternalUrl, resolveAssetUrl } from '../js/utils.js';

const siteFiles = ['index.html', 'manifest.webmanifest', 'sw.js', 'css', 'js', 'icons', 'demo', 'episodes'];
const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const isText = v => typeof v === 'string' && v.trim().length > 0;

function requireField(condition, message) {
  if (!condition) throw new Error(message);
}

function inside(dir, file) {
  const path = relative(dir, file);
  return !isAbsolute(path) && path !== '..' && !path.startsWith('..' + sep);
}

function asset(dir, base, name, value) {
  requireField(isText(value), name + ' must be a non-empty string');
  if (isExternalUrl(value)) {
    requireField(URL.canParse(value) && !/[\s\\]/.test(value), name + ' has an invalid URL');
    return value;
  }
  const url = resolveAssetUrl(base, value);
  requireField(url && !value.startsWith('/') && value === value.trim(), name + ' has an unsafe path: ' + value);
  const file = join(dir, value);
  requireField(existsSync(file), name + ' file missing: ' + value);
  requireField(inside(realpathSync(dir), realpathSync(file)), name + ' must stay inside its episode');
  const info = statSync(file);
  requireField(info.isFile() && info.size > 0, name + ' must be a non-empty file: ' + value);
  return url;
}

function makeEntry(dir, ep) {
  requireField(isObject(ep), 'expected an object');
  for (const key of ['date', 'title', 'audio']) requireField(isText(ep[key]), key + ' must be a non-empty string');
  for (const key of ['topic', 'level', 'summary_zh', 'summary_en']) {
    if (key in ep) requireField(typeof ep[key] === 'string', key + ' must be a string');
  }
  if ('episode' in ep) requireField(typeof ep.episode === 'string' || Number.isFinite(ep.episode), 'invalid episode');
  if ('duration_sec' in ep) requireField(Number.isFinite(ep.duration_sec) && ep.duration_sec >= 0, 'invalid duration_sec');

  requireField(Array.isArray(ep.sentences), 'sentences must be an array');
  ep.sentences.forEach((sentence, i) => {
    const at = 'sentences[' + i + ']';
    requireField(isObject(sentence) && isText(sentence.en), at + '.en must be a non-empty string');
    for (const field of ['start', 'end']) {
      if (!(field in sentence)) continue;
      const time = sentence[field];
      requireField(Number.isFinite(time) && time >= 0, at + '.' + field + ' must be a non-negative finite number');
    }
    requireField(!(sentence.end < sentence.start), at + '.end is before start');
  });
  if ('expressions' in ep) {
    requireField(Array.isArray(ep.expressions) && ep.expressions.every(item => isObject(item) && isText(item.phrase)),
      'expressions must be an array of objects with phrase');
  }
  if ('shadowing' in ep) {
    requireField(Array.isArray(ep.shadowing) && ep.shadowing.every(item => isText(item) || isText(item?.text)),
      'shadowing must contain strings or objects with text');
  }

  const slug = basename(dir);
  const path = './episodes/' + encodeURIComponent(slug);
  const audio = asset(dir, path, 'audio', ep.audio);
  const cover = 'cover' in ep ? ep.cover :
    ['cover.jpg', 'cover.png', 'cover.webp'].find(name => existsSync(join(dir, name)));
  return {
    slug, path, json: path + '/episode.json',
    date: ep.date, episode: ep.episode, title: ep.title, topic: ep.topic, level: ep.level,
    duration_sec: ep.duration_sec, summary_zh: ep.summary_zh, audio,
    cover: cover == null || cover === '' ? null : asset(dir, path, 'cover', cover),
    has_timestamps: ep.sentences.some(hasTiming),
    sentence_count: ep.sentences.length,
    expression_count: ep.expressions?.length ?? 0,
    shadowing_count: ep.shadowing?.length ?? 0
  };
}

export function validateEpisode(episodeDir) {
  const file = join(episodeDir, 'episode.json');
  try {
    const raw = readFileSync(file, 'utf8');
    return makeEntry(episodeDir, JSON.parse(raw));
  } catch (error) {
    const detail = (error instanceof SyntaxError ? 'invalid JSON: ' : '') + error.message;
    throw new Error(file + ': ' + detail);
  }
}

function writeIndex(dir, index) {
  writeFileSync(join(dir, 'index.json'), JSON.stringify(index, null, 2) + '\n');
}

export function buildIndex(dir = 'episodes', { write = false } = {}) {
  const episodes = [];
  const errors = [];
  for (const item of readdirSync(dir, { withFileTypes: true })) {
    if (item.isSymbolicLink()) errors.push(item.name + ': symbolic links are not supported');
    if (!item.isDirectory()) continue;
    try {
      episodes.push(validateEpisode(join(dir, item.name)));
    } catch (error) {
      errors.push(error.message);
    }
  }
  if (errors.length) throw new Error(errors.join('\n'));
  const desc = (a, b) => a === b ? 0 : a > b ? -1 : 1;
  episodes.sort((a, b) => desc(a.date, b.date) ||
    (Number(b.episode) || 0) - (Number(a.episode) || 0) || desc(a.slug, b.slug));
  const index = { version: 1, generated_at: new Date().toISOString(), episodes };
  if (write) writeIndex(dir, index);
  return index;
}

export function stageSite(target, root = process.cwd()) {
  const out = resolve(root, target);
  const index = buildIndex(join(root, 'episodes'));
  for (const name of siteFiles) {
    requireField(!inside(resolve(root, name), out), 'Cannot stage inside ' + name);
  }
  // Never merge stale episodes or delete files from a user-supplied directory.
  requireField(!existsSync(out) || readdirSync(out).length === 0, 'Stage directory must be empty: ' + out);
  mkdirSync(out, { recursive: true });
  for (const name of siteFiles) {
    cpSync(join(root, name), join(out, name), {
      recursive: true,
      filter(src) {
        requireField(!lstatSync(src).isSymbolicLink(), 'Cannot stage symbolic link: ' + src);
        return resolve(src) !== resolve(root, 'episodes', 'index.json');
      }
    });
  }
  writeIndex(join(out, 'episodes'), index);
  return index;
}

function main(args) {
  const [mode = '--write', target] = args;
  if (mode === '--stage' && target && args.length === 2) {
    const index = stageSite(target);
    console.log('Staged ' + index.episodes.length + ' episode(s) in ' + target + '.');
  } else if (['--check', '--write'].includes(mode) && args.length <= 1) {
    const index = buildIndex('episodes', { write: mode === '--write' });
    console.log((mode === '--write' ? 'Indexed ' : 'Validated ') + index.episodes.length + ' episode(s).');
  } else {
    throw new Error('Usage: node scripts/build-index.mjs [--check | --write | --stage <dir>]');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
