const $ = selector => document.querySelector(selector);
const sectionDetails = {
  papers: { icon: 'book', english: 'PAPERS & RESEARCH' },
  academia: { icon: 'school', english: 'ACADEMIC UPDATES' },
  industry: { icon: 'building', english: 'INDUSTRY' },
  policy: { icon: 'globe', english: 'POLICY & SOCIETY' }
};
let snapshot = null;
let activeSection = 'all';
let requestedDate = null;
let search = '';
let requestSequence = 0;
let toastTimer;
let acknowledged = false;
const launchToken = new URLSearchParams(location.search).get('launch');
if (launchToken) history.replaceState(null, '', '/');

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.classList.add('icon');
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', `#i-${name}`);
  svg.append(use);
  return svg;
}

function formatTime(value) {
  return new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(value));
}

function dateLabel(date) {
  const [year, month, day] = date.split('-');
  return `${year}年${Number(month)}月${Number(day)}日`;
}

async function api(url, body) {
  const response = await fetch(url, body === undefined ? { cache: 'no-store', signal: AbortSignal.timeout(12000) } : {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-DailyPopup-Request': '1' },
    body: JSON.stringify(body), signal: AbortSignal.timeout(65000)
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error ?? '本地服务暂时无法响应');
  return data;
}

function toast(message) {
  $('#toast').textContent = message;
  $('#toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('#toast').hidden = true; }, 4500);
}

async function load({ refresh = false, quiet = false } = {}) {
  const sequence = ++requestSequence;
  if (refresh) { $('#refresh-button').disabled = true; $('#refresh-button').classList.add('busy'); }
  try {
    const result = refresh ? await api('/api/refresh', { date: requestedDate }) : await api(`/api/briefing${requestedDate ? `?date=${encodeURIComponent(requestedDate)}` : ''}`);
    if (sequence !== requestSequence) return;
    snapshot = result;
    render();
    if (refresh) toast(result.sync.state === 'online' ? '晨报已同步' : result.sync.message);
    if (launchToken && !acknowledged && snapshot.briefing && !requestedDate) {
      // Record only after actual content has been painted in the window.
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const response = await api('/api/seen', { token: launchToken });
      acknowledged = response.recorded;
      if (acknowledged) $('#display-status').textContent = `已记录 ${snapshot.businessDate} 阅读日的自动展示。`;
    }
  } catch (error) {
    if (sequence !== requestSequence) return;
    if (!snapshot) {
      const empty = element('div', 'empty-state');
      empty.append(icon('info'), element('h3', '', '暂时无法打开晨报'), element('p', '', '本地服务未响应，请点击“同步晨报”重试，或重新打开 DailyPopup。'));
      $('#content').replaceChildren(empty);
      $('#reading-time').textContent = '连接暂时中断';
    }
    if (!quiet) toast(error.message);
  } finally {
    if (refresh) { $('#refresh-button').disabled = false; $('#refresh-button').classList.remove('busy'); }
  }
}

function countItems(sections) { return sections.reduce((sum, section) => sum + section.items.length, 0); }

function setSection(id) {
  activeSection = id;
  renderNavigation();
  renderArticles();
}

function renderNavigation() {
  const sections = snapshot.briefing?.sections ?? [];
  if (activeSection !== 'all' && !sections.some(section => section.id === activeSection)) activeSection = 'all';
  const entries = [{ id: 'all', title: requestedDate ? '本期概览' : '今日概览', items: Array(countItems(sections)) }, ...sections];
  $('#navigation').replaceChildren();
  $('#filter-tabs').replaceChildren();
  for (const entry of entries) {
    const active = entry.id === activeSection;
    const button = element('button', `nav-item${active ? ' active' : ''}`);
    button.dataset.section = entry.id;
    button.setAttribute('aria-pressed', String(active));
    button.append(icon(sectionDetails[entry.id]?.icon ?? 'grid'), element('span', '', entry.title), element('span', 'nav-count', entry.items.length));
    button.addEventListener('click', () => setSection(entry.id));
    $('#navigation').append(button);
    const tab = element('button', `filter-tab${active ? ' active' : ''}`, entry.id === 'all' ? '全部资讯' : entry.title);
    tab.setAttribute('aria-pressed', String(active));
    tab.append(element('span', '', entry.items.length));
    tab.addEventListener('click', () => setSection(entry.id));
    $('#filter-tabs').append(tab);
  }
}

function render() {
  const { briefing, businessDate, status, sync } = snapshot;
  const shownDate = briefing?.date ?? businessDate;
  const [year, month, day] = shownDate.split('-');
  $('#date-number').textContent = day;
  $('#date-caption').textContent = `${year} 年 ${Number(month)} 月 · ${status === 'today' ? '今日晨报' : '晨报刊期'}`;
  $('#weekday').textContent = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', weekday: 'long' }).format(new Date(`${shownDate}T12:00:00+08:00`));
  $('#edition-tag').textContent = status === 'today' ? '今日精选' : status === 'archive' ? '往期回顾' : status === 'stale' ? '最新已发布' : '等待更新';
  const sections = briefing?.sections ?? [];
  const total = countItems(sections);
  const characters = sections.flatMap(section => section.items).reduce((sum, item) => sum + item.summary.length + item.why_it_matters.length + (item.caveat?.length ?? 0), 0);
  $('#reading-time').textContent = total ? `约 ${Math.max(1, Math.ceil(characters / 400))} 分钟阅读` : '保持好奇，等待新知';
  $('#clock-label').textContent = `北京时间 ${formatTime(snapshot.serverTime)}`;
  document.title = `${dateLabel(shownDate)} · DailyPopup`;
  const overview = $('#overview');
  overview.replaceChildren();
  for (const [number, label] of [[total, '条精选资讯'], [sections.length, '个关注领域']]) {
    const block = element('div');
    block.append(element('span', 'overview-number', number), element('span', '', label));
    overview.append(block);
  }
  const syncBlock = element('div', 'overview-status');
  let syncText = sync.message;
  if (sync.state === 'online') syncText = `${formatTime(sync.checkedAt)} 已同步 · ${briefing ? `${formatTime(briefing.generated_at)} 发布` : '等待发布'}`;
  syncBlock.append(element('span', 'status-dot'), element('span', '', syncText));
  overview.append(syncBlock);
  const notices = [];
  if (status === 'stale') notices.push(`${dateLabel(businessDate)} 的晨报尚未发布。当前展示最新一期：${dateLabel(briefing.date)}。`);
  if (status === 'archive') notices.push(`正在回顾 ${dateLabel(briefing.date)} 的晨报。可在“往期晨报”中返回当前阅读日。`);
  if (sync.state === 'offline') notices.push('联网同步未成功，以下为本地保存的内容。可以稍后再次同步。');
  if (snapshot.dataErrors.length) notices.push(`部分晨报文件无法读取：${snapshot.dataErrors.join('；')}`);
  if (snapshot.source === 'cache' && sync.state !== 'offline') notices.push('当前显示本地缓存的晨报。');
  $('#notice').hidden = !notices.length;
  $('#notice').textContent = notices.join(' ');
  $('#display-status').textContent = acknowledged || snapshot.display?.lastShownDay === businessDate ? `已记录 ${businessDate} 阅读日的自动展示。` : `当前阅读日：${businessDate}（北京时间 04:00 至次日 03:59）。`;
  renderNavigation();
  renderArticles();
  renderArchive();
}

function articleCard(item, section, index) {
  const card = element('article', 'article-card');
  const top = element('div', 'article-topline');
  top.append(element('span', 'article-tag', section.title), element('span', '', item.event_date ? `${item.event_date.replaceAll('-', '.')} · #${String(index).padStart(2, '0')}` : `#${String(index).padStart(2, '0')}`));
  card.append(top, element('h4', '', item.headline), element('p', 'article-summary', item.summary));
  const why = element('div', 'why-block');
  why.append(element('span', 'why-label', '为什么值得关注'), element('p', '', item.why_it_matters));
  card.append(why);
  if (item.caveat) {
    const caveat = element('p', 'caveat');
    caveat.append(element('span', 'caveat-label', '注意'), document.createTextNode(item.caveat));
    card.append(caveat);
  }
  const sources = element('div', 'article-sources');
  for (const source of item.sources) {
    const link = element('a', 'source-link', source.title);
    link.href = source.url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.append(icon('arrow'));
    sources.append(link);
  }
  if (item.sources.length === 1) sources.append(element('span', 'source-domain', new URL(item.sources[0].url).hostname.replace(/^www\./, '')));
  card.append(sources);
  return card;
}

function renderArticles() {
  const content = $('#content');
  content.replaceChildren();
  const briefing = snapshot.briefing;
  const title = activeSection === 'all' ? (snapshot.status === 'today' ? '今日资讯' : '本期资讯') : briefing?.sections.find(section => section.id === activeSection)?.title ?? '晨报资讯';
  $('#content-heading').firstChild.textContent = `${title} `;
  if (!briefing) {
    $('#result-count').textContent = '0';
    const empty = element('div', 'empty-state');
    empty.append(icon('sun'), element('h3', '', '这一天的晨报还在路上'), element('p', '', `当前阅读日为 ${dateLabel(snapshot.businessDate)}。暂时没有可用内容，请稍后点击“同步晨报”。`));
    content.append(empty);
    return;
  }
  let total = 0;
  let sequence = 0;
  const query = search.trim().toLocaleLowerCase();
  for (const section of briefing.sections) {
    if (activeSection !== 'all' && activeSection !== section.id) continue;
    const items = section.items.filter(item => !query || [item.headline, item.summary, item.why_it_matters, item.caveat ?? '', section.title].join(' ').toLocaleLowerCase().includes(query));
    if (query && !items.length) continue;
    total += items.length;
    const block = element('section', 'news-section');
    const heading = element('div', 'section-heading');
    heading.append(icon(sectionDetails[section.id]?.icon ?? 'book'), element('h3', '', section.title), element('span', 'section-en', sectionDetails[section.id]?.english ?? ''), element('span', 'section-rule'), element('span', 'section-count', `${items.length} 条`));
    block.append(heading);
    if (items.length) {
      const grid = element('div', 'article-grid');
      for (const item of items) grid.append(articleCard(item, section, ++sequence));
      block.append(grid);
    } else {
      const empty = element('div', 'empty-section');
      empty.append(icon('check'), element('span', '', '本期暂无入选条目。保持关注，新的进展会在这里出现。'));
      block.append(empty);
    }
    content.append(block);
  }
  $('#result-count').textContent = total;
  if (!total && query) {
    const empty = element('div', 'empty-state');
    empty.append(icon('search'), element('h3', '', '没有找到相关内容'), element('p', '', '试试其他关键词，或切换到“全部资讯”。'));
    content.append(empty);
  }
  const note = element('div', 'coverage-note');
  note.append(element('strong', '', '关于本期  '), document.createTextNode(briefing.coverage.note), element('br'), document.createTextNode(`刊期 ${briefing.date} · ${dateLabel(briefing.generated_at ? new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(new Date(briefing.generated_at)) : briefing.date)} ${formatTime(briefing.generated_at)} 生成 · 北京时间`));
  content.append(note);
}

function renderArchive() {
  const list = $('#archive-list');
  list.replaceChildren();
  for (const date of snapshot.availableDates) {
    const button = element('button', 'archive-row');
    button.append(element('span', '', dateLabel(date)), element('small', '', date === snapshot.businessDate ? '当前阅读日 ↗' : '阅读本期 ↗'));
    button.addEventListener('click', () => { requestedDate = date === snapshot.businessDate ? null : date; activeSection = 'all'; search = ''; $('#search').value = ''; $('#archive-dialog').close(); void load(); });
    list.append(button);
  }
  if (!snapshot.availableDates.length) list.append(element('p', 'dialog-description', '暂无可用归档。'));
}

$('#refresh-button').addEventListener('click', () => { void load({ refresh: true }); });
$('#search').addEventListener('input', event => { search = event.target.value; if (snapshot) renderArticles(); });
$('#archive-button').addEventListener('click', () => $('#archive-dialog').showModal());
$('#schedule-button').addEventListener('click', () => $('#schedule-dialog').showModal());
$('#return-today').addEventListener('click', () => { requestedDate = null; activeSection = 'all'; search = ''; $('#search').value = ''; $('#archive-dialog').close(); void load(); });
document.querySelectorAll('.close-dialog').forEach(button => button.addEventListener('click', () => button.closest('dialog').close()));
document.querySelectorAll('dialog').forEach(dialog => dialog.addEventListener('click', event => { if (event.target === dialog) { const rect = dialog.getBoundingClientRect(); if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) dialog.close(); } }));
document.addEventListener('keydown', event => { if (event.key === '/' && !['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName) && !document.querySelector('dialog[open]')) { event.preventDefault(); $('#search').focus(); } });
document.addEventListener('visibilitychange', () => { if (!document.hidden) void load({ quiet: true }); });
// Keep an open window's reading date correct across 04:00, without opening a new window.
setInterval(() => { if (!document.hidden && !$('#refresh-button').disabled && !document.querySelector('dialog[open]') && document.activeElement !== $('#search')) void load({ quiet: true }); }, 60000);
await load();
