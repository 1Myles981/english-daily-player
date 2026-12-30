import {
  filterEpisodes, findActiveSentenceIndex, findClosestIndex, formatTime,
  getLineDistanceBucket, getSentenceLoopRange, hasTiming, isExternalUrl,
  matchShadowingSentence, nextPlayMode, normalizePlayMode, pickNextEpisode, resolveAssetUrl
} from './utils.js';
import { getChecks, getPreferences, getProgress, saveChecks, savePreferences, saveProgress } from './storage.js';

const $ = selector => document.querySelector(selector);
const audio = $('#audio');
const prefs = getPreferences();
prefs.playMode = normalizePlayMode(prefs.playMode);
const rates = [0.75, 0.85, 1, 1.25, 1.5];
const playModes = {
  list: { icon: 'repeat', label: '列表循环', next: '单曲循环' },
  single: { icon: 'repeat-one', label: '单曲循环', next: '随机播放' },
  shuffle: { icon: 'shuffle', label: '随机播放', next: '列表循环' }
};
const train = './icons/morning-train.svg';
const demoPath = './demo/episode.json';
const topics = { travel: '旅行', daily: '日常', work: '职场', food: '美食', shopping: '购物' };
const levels = { beginner: '初级', elementary: '初级', intermediate: '中级', advanced: '高级' };
const systemTheme = matchMedia('(prefers-color-scheme: dark)');
let episodes = [];
let demo;
let topic = 'all';
let episode;
let currentEntry = null;
let key;
let tab;
let active = -1;
let loopIndex = -1;
let quiz = false;
let lastSaved = 0;
let finished = false;
let frame;
let toastTimer;
let routeId = 0;
let localBlob;
let primedSource = '';
let wantPlay = false;
let scroller = null;
let guide = null;
let guideBtn = null;
let guideTime = null;
let leadDots = null;
let lineNodes = [];
let timedEntries = [];
let browseIndex = -1;
let browseTimer = null;
let scrollRaf = 0;
let ignoreScrollUntil = 0;

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function icon(name) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  const use = document.createElementNS(ns, 'use');
  use.setAttribute('href', '#i-' + name);
  svg.setAttribute('aria-hidden', 'true');
  svg.append(use);
  return svg;
}

function button(label, className, action, symbol) {
  const node = element('button', className, label);
  if (symbol) node.prepend(icon(symbol));
  node.onclick = action;
  return node;
}

function pressed(node, value) {
  node.setAttribute('aria-pressed', String(value));
}

function message(node, text = '') {
  node.textContent = text;
  node.hidden = !text;
}

function theme() {
  const dark = prefs.theme === 'dark' || (prefs.theme === 'system' && systemTheme.matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  $('#theme use').setAttribute('href', dark ? '#i-sun' : '#i-moon');
  $('#theme').ariaLabel = dark ? '切换到浅色' : '切换到深色';
}

$('#theme').onclick = () => {
  prefs.theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  savePreferences(prefs);
  theme();
};
systemTheme.addEventListener('change', theme);
theme();

async function fetchJson(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error('HTTP ' + response.status);
  return response.json();
}

function label(map, value) {
  return Object.hasOwn(map, value) ? map[value] : value;
}

function number(ep) {
  return ep.episode == null ? ep.date : 'EP. ' + ep.episode;
}

function metadata(node, ep) {
  node.replaceChildren();
  function item(symbol, text) {
    const span = element('span', '', text);
    span.prepend(icon(symbol));
    node.append(span);
  }
  if (ep.topic) item(ep.topic === 'travel' ? 'travel' : 'tag', label(topics, ep.topic));
  if (ep.level) item('level', label(levels, ep.level));
  if (ep.duration_sec) item('clock', formatTime(ep.duration_sec));
}

function setCover(img, url) {
  img.hidden = !url;
  img.onerror = () => { img.hidden = true; };
  if (url) img.src = url;
  else img.removeAttribute('src');
}

function renderHero() {
  const ep = episodes[0] || demo;
  $('#hero').hidden = !ep;
  if (!ep) return;
  const sample = ep === demo;
  const progress = getProgress(sample ? 'demo:17' : 'ep:' + ep.slug);
  $('#hero-label').textContent = sample ? '演示节目' : '最新一期';
  $('#hero-ep').textContent = number(ep);
  $('#hero-title').textContent = ep.title;
  $('#hero-summary').textContent = ep.summary_zh || '';
  metadata($('#hero-meta'), ep);
  $('#hero-topic').textContent = ep.topic || 'Daily English';
  setCover($('#hero-cover'), sample ? train : ep.cover);
  $('#start span').textContent = sample ? '预览演示期数（第 17 期样板）' :
    progress.completed ? '重新播放' : progress.time > 0 ? '继续收听 · ' + formatTime(progress.time) : '开始收听';
  $('#start').onclick = () => openEpisode(sample ? null : ep);
}

function renderList() {
  const list = $('#list');
  list.replaceChildren();
  const filtered = filterEpisodes(episodes, { query: $('#query').value, topic });
  if (!filtered.length && episodes.length) list.append(element('p', 'center', '没有匹配的节目，试试其他关键词或主题。'));
  for (const ep of filtered) {
    const row = button('', 'row card', () => openEpisode(ep, true));
    const info = element('span', 'row-info');
    info.append(element('span', 'badge', number(ep)), element('span', '', ep.date));
    const saved = getProgress('ep:' + ep.slug);
    if (saved.completed) info.append(element('span', 'done', '已听完'));
    row.append(info, element('strong', 'title', ep.title));
    if (ep.summary_zh) row.append(element('span', 'summary', ep.summary_zh));
    const meta = element('span', 'meta');
    metadata(meta, ep);
    row.append(meta);
    const progress = element('progress');
    progress.max = saved.duration || ep.duration_sec || 1;
    progress.value = saved.completed ? progress.max : saved.time;
    progress.ariaLabel = '收听进度';
    row.append(progress);
    list.append(row);
  }
}

function renderHome() {
  renderHero();
  $('#count').textContent = episodes.length;
  $('#filters').hidden = $('#preview').hidden = !episodes.length;
  $('#empty').hidden = episodes.length > 0;
  const choices = ['all', ...new Set(episodes.map(ep => ep.topic).filter(Boolean))];
  if (!choices.includes(topic)) topic = 'all';
  $('#topics').replaceChildren(...choices.map(value => {
    const chip = button(value === 'all' ? '全部' : label(topics, value), 'pill', () => {
      topic = value;
      renderHome();
    });
    pressed(chip, value === topic);
    return chip;
  }));
  renderList();
}

async function loadHome(refresh = false) {
  $('#refresh').disabled = true;
  message($('#home-error'));
  try {
    const url = './episodes/index.json' + (refresh ? '?t=' + Date.now() : '');
    const index = await fetchJson(url);
    if (!Array.isArray(index.episodes)) throw new Error('索引格式错误');
    episodes = index.episodes;
    if (!episodes.length) demo = await fetchJson(demoPath);
    renderHome();
  } catch (error) {
    message($('#home-error'), '节目加载失败，请检查网络后点击刷新。' + error.message);
  } finally {
    $('#loading').hidden = true;
    $('#refresh').disabled = false;
  }
}

$('#refresh').onclick = () => loadHome(true);
$('#query').oninput = renderList;
$('#preview').onclick = () => openEpisode(null);

function switchToEpisode(ep, { replace = false, restart = false, autoplay = true } = {}) {
  if (episode) persist();
  const source = ep ? ep.audio : './demo/audio.wav';
  const saved = getProgress(ep ? 'ep:' + ep.slug : 'demo:17');
  const resumeAt = restart || saved.completed ? 0 : saved.time;
  const hash = ep ? '#episode=' + encodeURIComponent(ep.slug) : '#demo';
  const preloaded = autoplay && source ? source : '';
  if (preloaded) primeAudio(source, resumeAt, true);
  if (replace) history.replaceState(history.state, '', hash);
  else history.pushState({ player: true }, '', hash);
  route(autoplay, restart, preloaded);
}

function openEpisode(ep, autoplay = true) {
  switchToEpisode(ep, { replace: false, restart: false, autoplay });
}

$('#back').onclick = () => {
  if (history.state?.player) history.back();
  else {
    history.replaceState(null, '', './');
    route();
  }
};
window.addEventListener('popstate', () => route());

$('#info-toggle').onclick = () => {
  const open = $('#intro').hidden;
  $('#intro').hidden = !open;
  $('#info-toggle').setAttribute('aria-expanded', String(open));
};

function clearBrowsing(refollow = false) {
  clearTimeout(browseTimer);
  browseTimer = null;
  if (browseIndex >= 0) {
    lineNodes[browseIndex]?.removeAttribute('data-browsing-focus');
    browseIndex = -1;
  }
  guide?.classList.remove('visible');
  if (refollow && prefs.autoScroll && !audio.paused && active >= 0) follow();
}

async function route(autoplay = false, restart = false, preloadedSource = '') {
  const id = ++routeId;
  clearTimeout(toastTimer);
  $('#mode-toast').hidden = true;
  clearBrowsing(false);
  cancelAnimationFrame(scrollRaf);
  scrollRaf = 0;
  scroller = guide = guideBtn = guideTime = leadDots = null;
  lineNodes = [];
  timedEntries = [];
  const sample = location.hash === '#demo' || new URLSearchParams(location.search).get('demo') === '1';
  const playing = sample || location.hash.startsWith('#episode=');
  if (episode) {
    if (!preloadedSource) persist();
    episode = null;
    currentEntry = null;
    if (!preloadedSource || !playing) {
      primedSource = '';
      wantPlay = false;
      audio.pause();
      audio.onloadedmetadata = null;
      audio.removeAttribute('src');
      audio.load();
      if (localBlob) URL.revokeObjectURL(localBlob);
      localBlob = null;
    }
    if ('mediaSession' in navigator) navigator.mediaSession.metadata = null;
  } else if (!playing) {
    primedSource = '';
    wantPlay = false;
    audio.pause();
    audio.onloadedmetadata = null;
    audio.removeAttribute('src');
    audio.load();
    if (localBlob) URL.revokeObjectURL(localBlob);
    localBlob = null;
  }
  $('#player').hidden = !playing;
  $('#home').hidden = playing;
  window.scrollTo(0, 0);
  if (!playing) {
    document.title = '每日英语对话';
    if (episodes.length || demo) renderHome();
    else await loadHome();
    return;
  }
  $('#now-title').textContent = '正在加载…';
  $('#episode-number').textContent = '';
  $('#intro').hidden = true;
  $('#info-toggle').setAttribute('aria-expanded', 'false');
  $('.tabs').hidden = $('.dock').hidden = true;
  $('#panel').replaceChildren();
  message($('#player-error'));
  try {
    if (!sample && !episodes.length) {
      episodes = (await fetchJson('./episodes/index.json')).episodes;
    }
    const entry = sample ? null : episodes.find(item => encodeURIComponent(item.slug) === location.hash.slice(9));
    if (!sample && !entry) throw new Error('未找到这一期节目');
    const data = sample && demo ? demo : await fetchJson(sample ? demoPath : entry.json);
    if (id !== routeId) return;
    const base = sample ? './demo' : entry.path;
    const source = resolveAssetUrl(base, data.audio);
    if (!source || !Array.isArray(data.sentences)) throw new Error('节目数据不完整');
    episode = data;
    currentEntry = entry;
    key = sample ? 'demo:17' : 'ep:' + entry.slug;
    const cover = sample ? train : resolveAssetUrl(base, data.cover) || entry.cover;
    setupPlayer(source, cover, sample, autoplay, restart, preloadedSource);
  } catch (error) {
    if (id === routeId) {
      $('#now-title').textContent = '加载失败';
      message($('#player-error'), '无法打开节目，请返回首页刷新后重试。' + error.message);
    }
  }
}

function setupPlayer(source, cover, sample, autoplay, restart = false, preloadedSource = '') {
  const saved = getProgress(key);
  finished = saved.completed;
  active = loopIndex = -1;
  lastSaved = 0;
  tab = 'dialogue';
  quiz = false;
  $('#intro').hidden = true;
  $('#info-toggle').setAttribute('aria-expanded', 'false');
  $('.tabs').hidden = $('.dock').hidden = false;
  document.title = episode.title + ' · 每日英语对话';
  $('#now-title').textContent = episode.title;
  $('#episode-number').textContent = number(episode);
  $('#banner').textContent = episode.topic || 'Daily English';
  setCover($('#cover'), cover);
  metadata($('#meta'), episode);
  $('#meta').prepend(element('span', '', episode.date));
  $('#summary').textContent = episode.summary_zh || '';
  $('#demo-note').hidden = !sample;
  if (!(preloadedSource && source === preloadedSource)) {
    primeAudio(source, restart || finished ? 0 : saved.time, autoplay);
  }
  updatePrefs();
  renderPanel();
  showLoop();
  updatePlay();
  sync();
  setupMediaSession(cover);
  if (autoplay && audio.paused && wantPlay) play();
}

function primeAudio(source, resumeAt = 0, autoplay = true) {
  if (localBlob) {
    URL.revokeObjectURL(localBlob);
    localBlob = null;
  }
  primedSource = source;
  wantPlay = Boolean(autoplay);
  audio.loop = false;
  loadAudio(source, resumeAt, autoplay);
}

function loadAudio(source, resumeAt, autoplay = false) {
  const targetSource = source;
  audio.onloadedmetadata = async () => {
    if (targetSource !== primedSource) return;
    audio.playbackRate = prefs.rate;
    // Python's http.server can return the entire file with a zero-length seekable range.
    if (!localBlob && !isExternalUrl(source) && audio.seekable.length && audio.seekable.end(0) === 0) {
      try {
        const response = await fetch(source);
        if (!response.ok) throw new Error('HTTP ' + response.status);
        const blob = await response.blob();
        if (targetSource !== primedSource) return;
        const shouldPlay = wantPlay || !audio.paused;
        localBlob = URL.createObjectURL(blob);
        audio.src = localBlob;
        audio.playbackRate = prefs.rate;
        if (shouldPlay) play();
        return;
      } catch {
        if (targetSource === primedSource) message($('#player-error'), '音频仅支持顺序播放，暂时无法跳转。');
      }
    }
    if (targetSource !== primedSource) return;
    if (resumeAt > 0 && resumeAt < duration()) audio.currentTime = resumeAt;
    sync();
    if (wantPlay && audio.paused) play();
  };
  audio.src = source;
  audio.playbackRate = prefs.rate;
  if (autoplay) {
    audio.play().catch(error => {
      if (error.name === 'NotAllowedError') message($('#player-error'), '浏览器已阻止自动播放，请点底部播放按钮。');
      else if (error.name !== 'AbortError') audioError();
    });
  }
}

function syncPlayMode() {
  const mode = normalizePlayMode(prefs.playMode);
  const info = playModes[mode];
  $('#repeat use').setAttribute('href', '#i-' + info.icon);
  $('#repeat').dataset.playMode = mode;
  $('#repeat').ariaLabel = '当前播放模式：' + info.label + '，点击切换为' + info.next;
  $('#repeat').title = info.label + '（点击切换）';
  audio.loop = mode === 'single' && loopIndex < 0;
}

function showModeToast(text) {
  const toast = $('#mode-toast');
  toast.textContent = text;
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toast.hidden = true; }, 1600);
}

function updatePrefs() {
  for (const mode of document.querySelectorAll('[data-mode]')) pressed(mode, mode.dataset.mode === prefs.displayMode);
  pressed($('#follow'), prefs.autoScroll);
  audio.playbackRate = prefs.rate;
  $('#speed').textContent = (prefs.rate === 1 ? '1.0' : prefs.rate) + 'x';
  $('#player').dataset.mode = prefs.displayMode;
  syncPlayMode();
}

for (const mode of document.querySelectorAll('[data-mode]')) {
  mode.onclick = () => {
    prefs.displayMode = mode.dataset.mode;
    savePreferences(prefs);
    updatePrefs();
    if (tab === 'dialogue') renderPanel();
  };
}
$('#follow').onclick = () => {
  prefs.autoScroll = !prefs.autoScroll;
  savePreferences(prefs);
  updatePrefs();
  if (prefs.autoScroll) follow();
};
$('#speed').onclick = () => {
  prefs.rate = rates[(rates.indexOf(prefs.rate) + 1) % rates.length];
  savePreferences(prefs);
  updatePrefs();
};
for (const item of document.querySelectorAll('[data-tab]')) {
  item.onclick = () => {
    tab = item.dataset.tab;
    renderPanel();
  };
}

function translation(text, masked) {
  if (!masked) return element('p', 'translation', text);
  const node = button('', 'translation mask', () => {
    const hidden = node.classList.toggle('mask');
    node.ariaLabel = hidden ? '点击查看中文' : text + '，点击隐藏';
  });
  node.append(element('span', '', text));
  node.ariaLabel = '点击查看中文';
  return node;
}

function applyDistances() {
  lineNodes.forEach((node, i) => {
    const bucket = getLineDistanceBucket(i, active);
    if (node.dataset.dist !== bucket) node.dataset.dist = bucket;
  });
}

function updateLeadDots() {
  if (!leadDots) return;
  const waiting = !audio.paused && active < 0 && timedEntries.length > 0 && audio.currentTime < timedEntries[0].start;
  leadDots.classList.toggle('waiting', waiting);
}

function dialogue(panel) {
  const stage = element('div', 'lyrics-stage');
  const scroll = element('div', 'lyrics-scroll');
  const inner = element('div', 'lyrics-inner');
  const hasTimed = episode.sentences.some(hasTiming);
  lineNodes = [];
  timedEntries = [];
  leadDots = null;
  if (!hasTimed) {
    inner.append(element('p', 'notice', '本期未提供句子时间，可听完整音频并对照阅读。'));
  } else {
    leadDots = element('div', 'lead-dots');
    leadDots.setAttribute('aria-hidden', 'true');
    leadDots.append(element('span'), element('span'), element('span'));
    inner.append(leadDots);
  }
  episode.sentences.forEach((s, i) => {
    const timed = hasTiming(s);
    const line = element('article', 'lyric-line');
    line.id = 'line-' + i;
    line.dataset.speaker = (s.speaker || '').toLowerCase() === 'lily' ? 'lily' : 'emma';
    line.dataset.dist = getLineDistanceBucket(i, active);
    const en = timed ? button(s.en, 'en', () => listen(i)) : element('p', 'en', s.en);
    en.lang = 'en';
    line.append(en);
    if (s.zh) line.append(translation(s.zh, prefs.displayMode === 'blind'));
    if (timed) {
      const loop = button('', 'line-loop', () => toggleLoop(i), 'loop');
      loop.ariaLabel = '单句复读 #' + (i + 1);
      pressed(loop, i === loopIndex);
      line.classList.add('timed');
      line.onclick = event => {
        if (!event.target.closest('button')) listen(i);
      };
      line.append(loop);
      timedEntries.push({ index: i, node: line, start: s.start });
    }
    line.classList.toggle('looping', i === loopIndex);
    lineNodes.push(line);
    inner.append(line);
  });
  scroll.append(inner);
  stage.append(scroll);
  scroller = scroll;
  guide = guideBtn = guideTime = null;

  if (hasTimed) {
    guide = element('div', 'lyrics-guide');
    const guideInner = element('div', 'lyrics-guide-inner');
    guideTime = element('span', 'guide-time', formatTime(timedEntries[0].start));
    guideBtn = button('', 'guide-jump', () => {
      if (browseIndex < 0) return;
      const idx = browseIndex;
      clearBrowsing(false);
      listen(idx);
    }, 'play');
    guideBtn.append(guideTime);
    guideInner.append(element('span', 'guide-line'), guideBtn);
    guide.append(guideInner);
    stage.append(guide);

    const releaseAutoScroll = () => { ignoreScrollUntil = 0; };
    scroll.addEventListener('wheel', releaseAutoScroll, { passive: true });
    scroll.addEventListener('touchstart', releaseAutoScroll, { passive: true });
    scroll.addEventListener('pointerdown', releaseAutoScroll, { passive: true });
    scroll.addEventListener('scroll', () => {
      if (performance.now() < ignoreScrollUntil) return;
      if (scrollRaf) return;
      scrollRaf = requestAnimationFrame(() => {
        scrollRaf = 0;
        if (!scroller || !timedEntries.length) return;
        const targetY = scroller.scrollTop + scroller.clientHeight / 2;
        const centers = timedEntries.map(e => e.node.offsetTop + e.node.offsetHeight / 2);
        const pos = findClosestIndex(centers, targetY);
        if (pos < 0) return;
        const picked = timedEntries[pos];
        if (browseIndex !== picked.index) {
          if (browseIndex >= 0) lineNodes[browseIndex]?.removeAttribute('data-browsing-focus');
          browseIndex = picked.index;
          picked.node.dataset.browsingFocus = 'true';
        }
        const label = formatTime(picked.start);
        guideTime.textContent = label;
        guideBtn.ariaLabel = '从 ' + label + ' 开始播放';
        guide.classList.add('visible');
        clearTimeout(browseTimer);
        browseTimer = setTimeout(() => clearBrowsing(true), 2400);
      });
    }, { passive: true });
  }
  panel.append(stage);
  updateLeadDots();
}

function studyWrap(panel, build) {
  const scroll = element('div', 'study-scroll');
  const inner = element('div', 'study-inner');
  build(inner);
  if (!inner.childElementCount) return;
  scroll.append(inner);
  panel.append(scroll);
}

function expressions(panel) {
  const items = episode.expressions || [];
  if (!items.length) return;
  studyWrap(panel, container => {
    const toggle = button('遮住释义自测', 'pill', () => {
      quiz = !quiz;
      renderPanel();
    });
    pressed(toggle, quiz);
    container.append(toggle);
    for (const item of items) {
      const card = element('article', 'expression card');
      card.append(element('h3', '', item.phrase));
      if (item.meaning_zh) card.append(translation(item.meaning_zh, quiz));
      if (item.example_en) card.append(element('p', 'example', item.example_en));
      if (item.example_zh) card.append(translation(item.example_zh, quiz));
      container.append(card);
    }
  });
}

function shadowing(panel) {
  const items = episode.shadowing || [];
  if (!items.length) return;
  const checks = getChecks(key);
  studyWrap(panel, container => {
    items.forEach((item, i) => {
      const card = element('article', 'practice card');
      const check = element('input');
      check.type = 'checkbox';
      check.checked = checks.has(i);
      check.onchange = () => {
        if (check.checked) checks.add(i);
        else checks.delete(i);
        saveChecks(key, checks);
      };
      const title = element('label');
      title.append(check, element('span', '', typeof item === 'string' ? item : item.text));
      card.append(title);
      const match = matchShadowingSentence(item, episode.sentences);
      if (hasTiming(match)) {
        const index = episode.sentences.indexOf(match);
        const loop = button('单句跟读', 'pill', () => toggleLoop(index), 'loop');
        loop.dataset.loop = index;
        pressed(loop, loopIndex === index);
        card.append(button('听原声', 'pill', () => listen(index), 'play'), loop);
      }
      container.append(card);
    });
  });
}

function renderPanel() {
  for (const item of document.querySelectorAll('[data-tab]')) pressed(item, item.dataset.tab === tab);
  clearBrowsing(false);
  cancelAnimationFrame(scrollRaf);
  scrollRaf = 0;
  scroller = guide = guideBtn = guideTime = leadDots = null;
  lineNodes = [];
  timedEntries = [];
  const panel = $('#panel');
  panel.replaceChildren();
  if (tab === 'dialogue') {
    dialogue(panel);
    if (active >= 0) requestAnimationFrame(() => follow(true));
  }
  if (tab === 'expressions') expressions(panel);
  if (tab === 'shadowing') shadowing(panel);
  if (!panel.childElementCount) panel.append(element('p', 'center', '本期暂无相关内容。'));
}

function duration() {
  return Number.isFinite(audio.duration) ? audio.duration : episode?.duration_sec || 0;
}

function persist() {
  if (!episode) return;
  const time = audio.currentTime;
  const total = duration();
  finished ||= audio.ended || (total > 0 && time >= total * 0.95);
  saveProgress(key, { time, duration: total, completed: finished });
  lastSaved = Date.now();
}

function follow(instant = false) {
  if (tab !== 'dialogue' || active < 0 || !prefs.autoScroll || !scroller || browseIndex >= 0) return;
  const node = lineNodes[active];
  if (!node) return;
  const targetTop = Math.max(0, node.offsetTop + node.offsetHeight / 2 - scroller.clientHeight / 2);
  ignoreScrollUntil = performance.now() + (instant ? 120 : 650);
  scroller.scrollTo({ top: targetTop, behavior: instant ? 'auto' : 'smooth' });
}

function sync() {
  if (!episode) return;
  const total = duration();
  if (loopIndex >= 0 && !audio.paused) {
    const range = getSentenceLoopRange(episode.sentences[loopIndex], total);
    if (audio.currentTime >= range.end && range.start < range.end) audio.currentTime = range.start;
  }
  const time = audio.currentTime;
  const next = findActiveSentenceIndex(episode.sentences, time);
  if (next !== active) {
    active = next;
    applyDistances();
    if (!audio.paused && browseIndex < 0) follow();
  }
  updateLeadDots();
  $('#time').textContent = formatTime(time);
  $('#total').textContent = formatTime(total);
  $('#scrub').max = total;
  $('#scrub').value = time;
  $('#scrub').style.setProperty('--fill', (total ? 100 * time / total : 0) + '%');
  if (!audio.paused && (Date.now() - lastSaved >= 2000 || (!finished && total > 0 && time >= total * 0.95))) persist();
}

function showLoop() {
  const line = episode.sentences[loopIndex];
  cancelAnimationFrame(frame);
  if (line && !audio.paused) watchLoop();
  $('#loop-banner').hidden = !line;
  if (line) {
    $('#loop-banner span').textContent = '单句复读中：#' + (loopIndex + 1) + ' · ' +
      formatTime(line.start) + '–' + formatTime(line.end);
  }
  lineNodes.forEach((node, i) => node.classList.toggle('looping', i === loopIndex));
  for (const node of document.querySelectorAll('.line-loop')) {
    pressed(node, node.closest('article').id === 'line-' + loopIndex);
  }
  for (const node of document.querySelectorAll('[data-loop]')) pressed(node, Number(node.dataset.loop) === loopIndex);
}

function cancelLoop() {
  if (loopIndex < 0) return;
  loopIndex = -1;
  syncPlayMode();
  showLoop();
}

function toggleLoop(index) {
  if (loopIndex === index) return cancelLoop();
  const range = getSentenceLoopRange(episode.sentences[index], duration());
  if (!range || range.start >= range.end) return;
  loopIndex = index;
  syncPlayMode();
  showLoop();
  audio.currentTime = range.start;
  play();
}

function listen(index) {
  seek(episode.sentences[index].start - 0.12);
  play();
}

function seek(time) {
  if (!episode || !Number.isFinite(time)) return;
  cancelLoop();
  audio.currentTime = Math.max(0, Math.min(time, duration() || Infinity));
  sync();
  if (audio.paused) persist();
}

function updatePlay() {
  $('#play use').setAttribute('href', audio.paused ? '#i-play' : '#i-pause');
  $('#play').ariaLabel = audio.paused ? '播放' : '暂停';
}

function audioError() {
  if (episode) message($('#player-error'), '音频无法播放，请检查网络或音频文件后重试。');
}

function pauseAudio() {
  wantPlay = false;
  audio.pause();
}

async function play() {
  if (!episode && !primedSource) return;
  wantPlay = true;
  message($('#player-error'));
  try {
    await audio.play();
  } catch (error) {
    if (error.name === 'NotAllowedError') message($('#player-error'), '浏览器已阻止自动播放，请点底部播放按钮。');
    else if (error.name !== 'AbortError') audioError();
  }
}

function togglePlay() {
  if (audio.paused) play();
  else pauseAudio();
}

$('#cancel-loop').onclick = cancelLoop;
$('#play').onclick = togglePlay;
$('#rewind').onclick = () => seek(audio.currentTime - 5);
$('#forward').onclick = () => seek(audio.currentTime + 10);
$('#scrub').oninput = event => seek(event.target.valueAsNumber);
$('#repeat').onclick = () => {
  cancelLoop();
  prefs.playMode = nextPlayMode(prefs.playMode);
  savePreferences(prefs);
  syncPlayMode();
  showModeToast('已切换：' + playModes[prefs.playMode].label);
};

// timeupdate alone can arrive a quarter-second late at a sentence boundary.
function watchLoop() {
  if (!episode || audio.paused || loopIndex < 0) return;
  const range = getSentenceLoopRange(episode.sentences[loopIndex], duration());
  if (audio.currentTime >= range.end) sync();
  frame = requestAnimationFrame(watchLoop);
}

audio.onplay = () => {
  audio.playbackRate = prefs.rate;
  wantPlay = true;
  updatePlay();
  cancelAnimationFrame(frame);
  watchLoop();
};
audio.onpause = () => {
  cancelAnimationFrame(frame);
  updatePlay();
  persist();
};
audio.onended = () => {
  if (!episode) return;
  if (loopIndex >= 0) {
    audio.currentTime = getSentenceLoopRange(episode.sentences[loopIndex], duration()).start;
    play();
    return;
  }
  persist();
  const mode = normalizePlayMode(prefs.playMode);
  if (mode === 'single' || !currentEntry || episodes.length <= 1) {
    audio.currentTime = 0;
    play();
    return;
  }
  const nextEp = pickNextEpisode(episodes, currentEntry.slug, mode);
  if (!nextEp) return;
  switchToEpisode(nextEp, { replace: true, restart: true, autoplay: true });
};
audio.onerror = audioError;
audio.ontimeupdate = audio.ondurationchange = sync;
window.addEventListener('beforeunload', persist);
window.addEventListener('pagehide', persist);

function setupMediaSession(cover) {
  if (!('mediaSession' in navigator) || !('MediaMetadata' in window)) return;
  navigator.mediaSession.metadata = new MediaMetadata({
    title: episode.title, artist: '每日英语对话',
    artwork: [{ src: cover || './icons/icon-512.png' }]
  });
  const canSwitch = Boolean(currentEntry && episodes.length > 1);
  const handlers = {
    play,
    pause: pauseAudio,
    seekbackward: event => seek(audio.currentTime - (event.seekOffset || 5)),
    seekforward: event => seek(audio.currentTime + (event.seekOffset || 10)),
    seekto: event => seek(event.seekTime),
    nexttrack: canSwitch ? () => {
      const mode = normalizePlayMode(prefs.playMode) === 'shuffle' ? 'shuffle' : 'list';
      const nextEp = pickNextEpisode(episodes, currentEntry.slug, mode);
      if (nextEp) switchToEpisode(nextEp, { replace: true, restart: true, autoplay: true });
    } : null,
    previoustrack: canSwitch ? () => {
      const idx = episodes.findIndex(e => e.slug === currentEntry.slug);
      if (idx < 0) return;
      const prevEp = episodes[(idx - 1 + episodes.length) % episodes.length];
      switchToEpisode(prevEp, { replace: true, restart: true, autoplay: true });
    } : null
  };
  for (const [action, handler] of Object.entries(handlers)) {
    try {
      navigator.mediaSession.setActionHandler(action, handler);
    } catch {
      // Some browsers expose only a subset of Media Session actions.
    }
  }
}

window.addEventListener('keydown', event => {
  if (!episode || event.target.matches('input, textarea') || event.ctrlKey || event.altKey || event.metaKey) return;
  if (event.code === 'Space') togglePlay();
  else if (event.key === 'ArrowLeft') $('#rewind').click();
  else if (event.key === 'ArrowRight') $('#forward').click();
  else if (event.key.toLowerCase() === 'r' && (active >= 0 || loopIndex >= 0)) toggleLoop(loopIndex >= 0 ? loopIndex : active);
  else return;
  event.preventDefault();
});

route();
if (window.isSecureContext && 'serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('./sw.js').catch(error => console.warn('离线缓存暂不可用', error));
}
