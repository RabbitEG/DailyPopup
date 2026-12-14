import { businessNotes } from '/business.mjs';
import { opening, launchToken } from '/site.js';
import { loadPortal, togglePortal } from '/portal.js';
import { channels, editionPosts, filterPosts, imagePath } from '/feed.mjs';

const $ = selector => document.querySelector(selector);
const storageKey = 'daily-popup.saved.v1';
const dateFormat = options => new Intl.DateTimeFormat('zh-CN', { ...options, timeZone: 'Asia/Shanghai' });
const clock = dateFormat({ hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const weekday = dateFormat({ weekday: 'short' });
const dateLabel = day => day.replace(/^(\d+)-0?(\d+)-0?(\d+)$/, '$1年$2月$3日');
const shortDate = day => day.replace(/^\d+-0?(\d+)-0?(\d+)$/, '$1月$2日');
let snapshot;
let edition = [];
let tab = 'all';
let digest, digestLoading = false, digestFailed = false;
let digestTicket = 0;

async function loadBusiness() {
  const ticket = ++digestTicket;
  digestLoading = true;
  digestFailed = false;
  try {
    const day = requestedDate || snapshot.businessDate;
    const data = await api('/api/business?date=' + day);
    if (ticket === digestTicket) digest = data;
  } catch {
    if (ticket === digestTicket) digestFailed = true;
  } finally {
    if (ticket === digestTicket) {
      digestLoading = false;
      if (tab === 'business' && !savedOnly) renderFeed();
    }
  }
}
let savedOnly = false;
let requestedDate = null;
let sequence = 0;
let toastTimer;
let acknowledged = false;
let saved = readSaved();
function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS(svg.namespaceURI, 'use');
  use.setAttribute('href', '#i-' + name);
  svg.append(use);
  return svg;
}

function button(label, name, onClick) {
  const node = el('button');
  if (name) node.append(icon(name));
  node.append(label);
  node.addEventListener('click', onClick);
  return node;
}

function toast(message) {
  $('#toast').textContent = message;
  $('#toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('#toast').hidden = true; }, 3500);
}

function readSaved() {
  try {
    const entries = JSON.parse(localStorage.getItem(storageKey) ?? '[]');
    return new Map(entries.filter(post => post?.item?.sources?.length && Array.isArray(post.tags)
      && post.item.sources.every(source => /^https?:$/.test(new URL(source.url).protocol)))
      .map(post => [post.key, post]));
  } catch { return new Map(); }
}

function updateSaveButton(node, post) {
  const active = saved.has(post.key);
  node.setAttribute('aria-pressed', String(active));
  node.title = active ? '取消收藏' : '收藏';
  node.setAttribute('aria-label', node.title);
}

function toggleSaved(post, node) {
  const next = readSaved();
  if (next.has(post.key)) next.delete(post.key);
  else next.set(post.key, post);
  try { localStorage.setItem(storageKey, JSON.stringify([...next.values()])); }
  catch { toast('浏览器未能保存收藏，请检查本地存储空间。'); return; }
  saved = next;
  updateSaveButton(node, post);
  updateNavigation();
  if (savedOnly) renderFeed();
  toast(saved.has(post.key) ? '已加入我的收藏' : '已取消收藏');
}

function link(source, label) {
  const anchor = el('a', '', label ?? source.title);
  anchor.href = source.url;
  anchor.target = '_blank';
  anchor.rel = 'noopener noreferrer';
  anchor.title = source.title;
  anchor.append(icon('arrow'));
  return anchor;
}

function avatar(post) {
  const badges = {
    'arXiv': ['arXiv', 'arxiv'], 'Google DeepMind': ['D', 'blue'], 'Google': ['G', 'blue'],
    'GitHub': ['GH', 'ink'], 'OpenAI': ['AI', 'ink'], 'Hugging Face': ['🤗', 'yellow'],
    'Anthropic': ['A', 'peach'], 'vLLM Metal': ['vLLM', 'blue'], 'vllm-metal': ['vLLM', 'blue']
  };
  const initials = [...post.publisher.replace(/^(?:www\.|@)/, '')].slice(0, 2).join('').toUpperCase();
  const colors = ['violet', 'green', 'blue', 'peach'];
  const [letters, style] = badges[post.publisher] ?? [initials, colors[post.publisher.charCodeAt(0) % colors.length]];
  const node = el('span', 'avatar ' + style, letters);
  node.setAttribute('aria-hidden', 'true');
  if (letters.length > 2) node.classList.add('small');
  return node;
}

function showImage(image) {
  const dialog = $('#image-dialog');
  const full = dialog.querySelector('img');
  full.src = '/' + image.path;
  full.alt = image.alt;
  dialog.showModal();
}

function postNode(post) {
  const { item, publisher, status, detail, tags, image } = post;
  const article = el('article');
  article.dataset.channel = post.channel;
  article.dataset.key = post.key;
  article.tabIndex = -1;
  const body = el('div', 'post-body');
  article.append(avatar(post), body);
  const byline = el('div', 'byline');
  const commercial = post.channel === 'business';
  const notes = businessNotes(item);
  const day = commercial ? post.date : item.event_date ?? post.date;
  const date = el('time', '', (post.background ? '补录 · 报道于 ' : commercial ? '收录于 ' : item.event_date ? '' : '刊于 ') +
    (day.slice(0, 4) === snapshot.businessDate.slice(0, 4) ? shortDate(day) : dateLabel(day)));
  date.dateTime = day;
  byline.append(el('strong', '', publisher), date);
  if (status && (commercial || status !== 'confirmed')) byline.append(el('span', 'status ' + status, post.statusLabel));
  byline.append(el('span', 'channel', channels.get(post.channel)));
  body.append(byline, el('h2', '', item.headline));
  if (item.summary) body.append(el('p', 'summary', item.summary));
  if (item.caveat && (item.feed || commercial)) body.append(el('p', 'caveat', item.caveat));

  if (commercial && item.event_date && item.event_date !== day) {
    body.append(el('p', 'business-event', '事件日期 ' + item.event_date));
  }
  if (commercial && (notes.analysis || notes.watch)) {
    const notesBox = el('div', 'business-notes');
    for (const [label, value] of [['解读', notes.analysis], ['接着看', notes.watch]]) {
      if (!value) continue;
      const p = el('p');
      p.append(el('strong', '', label), value);
      notesBox.append(p);
    }
    body.append(notesBox);
  }

  if (image && imagePath(image.path, post.date)) {
    const preview = button('', '', () => showImage(image));
    preview.className = 'preview';
    const img = el('img');
    img.alt = image.alt;
    img.loading = 'lazy';
    img.addEventListener('error', () => preview.remove(), { once: true });
    img.src = '/' + image.path;
    preview.append(img);
    body.append(preview);
  }

  if (tags.length) {
    const topics = el('div', 'topics');
    for (const tag of tags) topics.append(button('#' + tag, null, () => {
      if (tab !== 'business') tab = 'all';
      $('#search').value = tag;
      renderFeed(true);
    }));
    body.append(topics);
  }

  const actions = el('div', 'actions');
  const extra = el('div', 'extra');
  extra.hidden = true;
  const original = item.translation?.original;
  if (detail) extra.append(el('p', '', detail));
  if (item.why_it_matters) extra.append(el('p', '', item.why_it_matters));
  if (item.caveat && !item.feed && !commercial) extra.append(el('p', 'caveat', item.caveat));
  if (original?.headline || original?.summary) {
    extra.append(el('strong', '', '英文原文'));
    if (original.headline) extra.append(el('p', '', original.headline));
    if (original.summary) extra.append(el('p', '', original.summary));
  }
  const multi = item.sources.length > 1;
  if (multi) for (const source of item.sources) extra.append(link(source));
  if (extra.children.length) {
    const title = detail ? (commercial ? '更多背景' : '技术细节') : original ? '英文原文' : multi ? item.sources.length + ' 个来源' : '展开';
    const toggle = button(title, 'down', () => {
      extra.hidden = !extra.hidden;
      toggle.setAttribute('aria-expanded', String(!extra.hidden));
      toggle.lastChild.textContent = extra.hidden ? title : '收起';
    });
    toggle.setAttribute('aria-expanded', 'false');
    actions.append(toggle);
  }
  actions.append(link(item.sources[0], '查看原文'));
  const copy = button('', 'copy', async () => {
    try {
      await navigator.clipboard.writeText([item.headline, item.summary, item.caveat, notes.analysis && '解读 · ' + notes.analysis, notes.watch && '接着看 · ' + notes.watch, ...item.sources.map(s => s.url)].filter(Boolean).join('\n'));
      toast('已复制动态和原文链接');
    } catch { toast('复制失败，请检查浏览器剪贴板权限。'); }
  });
  copy.className = 'copy';
  copy.title = '复制动态和链接';
  copy.setAttribute('aria-label', copy.title);
  const save = button('', 'save', () => toggleSaved(post, save));
  updateSaveButton(save, post);
  actions.append(copy, save);
  body.append(extra, actions);
  return article;
}

function updateNavigation() {
  $('#saved-count').textContent = saved.size || '';
  $('#home').setAttribute('aria-pressed', String(!savedOnly && !requestedDate));
  $('#saved').setAttribute('aria-pressed', String(savedOnly));
  $('#archive-button').setAttribute('aria-pressed', String(!savedOnly && Boolean(requestedDate)));
}

function renderFeed(scroll = false) {
  if (!snapshot) return;
  const business = tab === 'business' && !savedOnly;
  const posts = savedOnly ? [...saved.values()].reverse() : edition;
  if (business && !digest && !digestLoading && !digestFailed) void loadBusiness();
  const tabs = $('#filter-tabs');
  const options = [['all', savedOnly ? '我的收藏' : '推荐'], ['latest', '最新'],
    ...[...channels].filter(([id]) => (!savedOnly && id === 'business') || posts.some(post => post.channel === id))];
  if (!options.some(([id]) => id === tab)) tab = 'all';
  tabs.replaceChildren(...options.map(([id, label]) => {
    const node = button(label, null, () => { tab = id; digestFailed = false; renderFeed(); tabs.scrollIntoView({ block: 'start' }); });
    node.setAttribute('aria-pressed', String(tab === id));
    return node;
  }));
  const selected = tabs.querySelector('[aria-pressed="true"]');
  if (selected.offsetLeft < tabs.scrollLeft || selected.offsetLeft + selected.offsetWidth > tabs.scrollLeft + tabs.clientWidth) {
    tabs.scrollLeft = selected.offsetLeft - 12;
  }
  const query = $('#search').value.trim();
  togglePortal(savedOnly || business || Boolean(query));
  $('#search').placeholder = business ? '搜索近 30 天的商业动态' : savedOnly ? '搜索收藏的动态' : '搜索本期动态、来源和话题';
  const range = $('#business-range');
  range.hidden = !business;
  range.textContent = digestFailed ? '往期暂时无法读取，当前只显示本期。点击商业重试。' : digestLoading
    ? '正在读取近期商业动态…' : '截至 ' + (digest?.day || '') + ' · 近 30 天 · 补录按原报道日期排列';
  const matches = filterPosts(business && digest ? digest.posts : posts, tab, query);
  $('#feed-count').textContent = business ? '商业 · ' + matches.length + ' 条' : (savedOnly ? '已收藏 ' : '本期 ') + posts.length + ' 条动态';
  const filter = $('#filter-status');
  filter.hidden = !query;
  filter.replaceChildren(el('span', '', '找到 ' + matches.length + ' 条动态'), button('清除搜索', null, () => {
    $('#search').value = ''; renderFeed(true);
  }));
  const content = $('#content');
  const articles = matches.map(postNode);
  content.replaceChildren(...articles);
  if (!articles.length) {
    const message = business && digestLoading ? '正在读取…' : business && !query ? '这段时间没有收录新的商业动态。' : query ? '没有匹配的动态，试试其他关键词。' : savedOnly
      ? '还没有收藏。点击动态右下角的书签，就能保存在这里。' : '暂时没有可读的动态，稍后再同步一次。';
    content.append(el('p', 'empty', message));
  }
  const outline = $('#outline');
  $('.outline').hidden = !articles.length;
  $('#outline-title').textContent = savedOnly ? '收藏速览' : query ? '搜索结果' : business ? '商业速览' : '本期速览';
  outline.replaceChildren(...matches.slice(0, 6).map((post, index) => {
    const row = el('li');
    const jump = button('', null, () => {
      const target = articles[index];
      target.scrollIntoView({ block: 'start' });
      target.focus({ preventScroll: true });
      target.classList.remove('highlight');
      requestAnimationFrame(() => target.classList.add('highlight'));
    });
    jump.append(el('span', '', String(index + 1).padStart(2, '0')), el('strong', '', post.item.headline));
    row.append(jump);
    return row;
  }));
  const foot = $('#foot');
  foot.replaceChildren();
  if (!savedOnly && !business && snapshot.briefing) {
    const day = snapshot.briefing.date;
    const previous = snapshot.availableDates.find(date => date < day);
    if (previous) foot.append(button('接着看 ' + shortDate(previous) + ' 的动态', 'history', () => openDay(previous)));
    const coverage = el('details');
    coverage.append(el('summary', '', '本期来源与采集范围'), el('p', '', snapshot.briefing.coverage.note));
    foot.append(coverage);
  }
  if (scroll) window.scrollTo(0, 0);
}

function renderDates(day) {
  const available = new Set(snapshot.availableDates);
  const date = new Date(day + 'T00:00:00Z');
  $('#date-button').replaceChildren(day.replaceAll('-', '.'), icon('down'));
  $('#date-button').setAttribute('aria-label', dateLabel(day) + '，选择刊期');
  $('#today').disabled = day === snapshot.businessDate && !savedOnly && !requestedDate;
  const week = $('#week');
  week.replaceChildren();
  const end = Math.min(Date.parse(snapshot.businessDate), date.getTime() + 3 * 86400000);
  for (let offset = 6; offset >= 0; offset--) {
    const d = new Date(end - offset * 86400000);
    const key = d.toISOString().slice(0, 10);
    const node = button('', null, () => openDay(key));
    node.append(el('small', '', weekday.format(d).replace('周', '')), el('span', '', d.getUTCDate()));
    node.disabled = !available.has(key) && key !== snapshot.businessDate;
    node.setAttribute('aria-label', dateLabel(key));
    if (key === day && !savedOnly) node.setAttribute('aria-current', 'date');
    week.append(node);
  }
  const list = $('#archive-list');
  list.replaceChildren(...snapshot.availableDates.map(date => {
    const row = button(dateLabel(date), null, () => openDay(date));
    row.append(el('span', '', date === snapshot.businessDate ? '今天' : weekday.format(new Date(date))));
    return row;
  }));
  if (!available.size) list.append(el('p', '', '暂无可用归档'));
}

function renderStatus() {
  const { businessDate, briefing, sync, source, status } = snapshot;
  const day = briefing?.date ?? requestedDate ?? businessDate;
  const label = savedOnly ? '我的收藏' : dateLabel(day) + ' · AI 动态';
  document.title = label + ' · DailyPopup';
  $('#heading').textContent = label;
  $('#sync-time').textContent = briefing ? clock.format(new Date(briefing.generated_at)) +
    (source === 'fallback' ? ' 本机生成' : ' 发布') : '等待更新';
  $('#display-status').textContent = acknowledged || snapshot.display?.lastShownDay === businessDate
    ? businessDate + ' 已自动展示。' : '当前阅读日为 ' + businessDate + '。';
  const notices = [];
  if (source === 'fallback') {
    const translated = edition.some(post => post.item.translation?.language === 'zh-CN');
    notices.push('本机备刊 · ' + dateLabel(day) + '，根据公开订阅生成。' + (translated ? '部分内容由本机翻译。' : ''));
  }
  if (status === 'stale') notices.push('今天的动态还没同步到，当前为 ' + dateLabel(day) + ' 的内容。');
  if (requestedDate) notices.push('正在回顾 ' + dateLabel(requestedDate) + ' 的动态。');
  if (source === 'cache') notices.push('正在读取本地缓存。');
  if (sync.state === 'offline') notices.push('同步暂未成功，后台将自动重试。');
  if (snapshot.dataErrors.length) notices.push('部分文件读取失败，已跳过。');
  const notice = $('#notice');
  notice.hidden = savedOnly || !notices.length;
  notice.textContent = notices.join(' ');
  if (requestedDate) notice.append(button('返回今天', null, () => openDay(null)));
  renderDates(day);
  updateNavigation();
}

async function api(url, body) {
  const response = await fetch(url, body === undefined ? { cache: 'no-store', signal: AbortSignal.timeout(12000) } : {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-DailyPopup-Request': '1' },
    body: JSON.stringify(body), signal: AbortSignal.timeout(75000)
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error ?? '本地服务暂时无法响应');
  return data;
}

function resetFilters() {
  tab = 'all';
  $('#search').value = '';
}

function openDay(day, keepBusiness = true) {
  $('#archive-dialog').close();
  void load({ date: day === snapshot?.businessDate ? null : day, navigate: true, keepBusiness });
}

async function load({ refresh = false, date = requestedDate, navigate = false, quiet = false, keepBusiness = false } = {}) {
  const ticket = ++sequence;
  const refreshButton = $('#refresh-button');
  if (refresh) refreshButton.disabled = true;
  try {
    const result = refresh ? await api('/api/refresh', { date })
      : await api('/api/briefing' + (date ? '?date=' + encodeURIComponent(date) : ''));
    if (ticket !== sequence) return;
    const changed = !snapshot || JSON.stringify(snapshot.briefing) !== JSON.stringify(result.briefing);
    const rolled = snapshot && snapshot.businessDate !== result.businessDate;
    const retainBusiness = keepBusiness && !savedOnly && tab === 'business';
    if (!retainBusiness && (navigate || (rolled && !savedOnly && !date))) resetFilters();
    if (navigate) savedOnly = false;
    requestedDate = date;
    snapshot = result;
    if (changed) edition = editionPosts(snapshot.briefing);
    if (changed || rolled || navigate || refresh) {
      digestTicket++;
      digest = null;
      digestLoading = digestFailed = false;
    }
    renderStatus();
    if (changed || navigate || rolled || (refresh && tab === 'business')) renderFeed(navigate || (rolled && !savedOnly && !date));
    if (changed || navigate || rolled || refresh) void loadPortal(api, date || result.businessDate, !!date);
    if (refresh) toast(result.sync.state === 'online' ? '已同步 DailyAI' : result.sync.message);
    if (launchToken && !acknowledged && !savedOnly && !date && tab !== 'business' && $('#content article')) {
      await opening;
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      if (ticket === sequence && !savedOnly && tab !== 'business' && $('#content article')) {
        acknowledged = (await api('/api/seen', { token: launchToken })).recorded;
      }
    }
  } catch (error) {
    if (ticket !== sequence) return;
    if (!snapshot) $('#content').replaceChildren(el('p', 'empty', '本地服务暂时无法连接，请点击同步重试。'));
    if (!quiet) toast(error.message);
  } finally {
    if (refresh) refreshButton.disabled = false;
  }
}

$('#home').onclick = () => openDay(null, false);
$('#today').onclick = () => openDay(null);
$('#saved').onclick = () => {
  if (!snapshot) return;
  sequence++;
  savedOnly = true;
  resetFilters();
  renderStatus();
  renderFeed(true);
};
$('#refresh-button').onclick = () => load({ refresh: true });
$('#search').oninput = () => renderFeed(true);
$('#archive-button').onclick = $('#date-button').onclick = () => $('#archive-dialog').showModal();
$('#schedule-button').onclick = () => $('#schedule-dialog').showModal();
$('#back-top').onclick = () => window.scrollTo(0, 0);
window.addEventListener('scroll', () => { $('#back-top').hidden = scrollY < 450; }, { passive: true });
window.addEventListener('storage', event => {
  if (event.key !== storageKey && event.key !== null) return;
  saved = readSaved();
  updateNavigation();
  renderFeed();
});
for (const dialog of document.querySelectorAll('dialog')) {
  dialog.querySelector('.close-dialog').onclick = () => dialog.close();
  dialog.onclick = event => {
    if (event.target !== dialog) return;
    const bounds = dialog.getBoundingClientRect();
    if (event.clientX < bounds.left || event.clientX > bounds.right
      || event.clientY < bounds.top || event.clientY > bounds.bottom) dialog.close();
  };
}
function checkForUpdates() {
  if (!document.hidden && !$('#refresh-button').disabled && !$('dialog[open]')) void load({ quiet: true });
}
document.addEventListener('visibilitychange', checkForUpdates);
setInterval(checkForUpdates, 60000);
await load();
const view = new URLSearchParams(location.search).get('view');
if (view === 'business' && snapshot) {
  history.replaceState(null, '', '/');
  tab = 'business';
  renderFeed(true);
}
if (['saved', 'archive', 'schedule'].includes(view)) {
  history.replaceState(null, '', '/');
  if (view === 'saved') $('#saved').click();
  else $('#' + view + '-button').click();
}
