import { filterFields, fieldLabel, filterTimeline, timelineFacets, monthLabel, timelineDate, modelDetailIds, foldModelTimeline } from './timeline-data.mjs';
import { TimelineAxis } from './axis-chart.mjs';
import { timelineRange, timelineGroups } from './axis-layout.mjs';

const $ = selector => document.querySelector(selector);
const kind = location.pathname.endsWith('/models') ? 'models' : 'events';
const pageTitle = kind === 'models' ? '模型时间线' : 'AI 大事记';
const filters = { year: '', month: '', query: '', order: 'asc' };
let snapshot;
let loading = false;
let toastTimer;
let axisView = null;
let detailIds = new Set();
const expandedCompanies = new Set();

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

function toast(message) {
  $('#toast').textContent = message;
  $('#toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('#toast').hidden = true; }, 4500);
}

async function load(refresh = false) {
  if (loading) return;
  loading = true;
  $('#timeline-refresh').disabled = true;
  $('#timeline-refresh').classList.add('busy');
  try {
    const response = await fetch(refresh ? '/api/refresh' : `/api/timeline?kind=${kind}`, refresh ? {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-DailyPopup-Request': '1' },
      body: JSON.stringify({ kind }), signal: AbortSignal.timeout(75000)
    } : { cache: 'no-store', signal: AbortSignal.timeout(12000) });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error ?? '无法读取历史资料');
    snapshot = result;
    render();
    if (refresh) toast(result.sync.state === 'online' ? '历史资料已同步' : result.sync.message);
  } catch (error) {
    $('#timeline-notice').textContent = '本地服务暂时无法响应，请点击“同步”重试，或重新打开 DailyPopup。';
    $('#timeline-notice').hidden = false;
    if (!snapshot) {
      renderEmpty('历史时间线暂时无法打开', '请稍后重试。');
      $('#timeline-results').textContent = '资料尚未加载';
      $('#sync-time').textContent = '连接暂时中断';
    }
    toast(error.message);
  } finally {
    loading = false;
    $('#timeline-refresh').disabled = false;
    $('#timeline-refresh').classList.remove('busy');
  }
}

function renderEmpty(title, message) {
  axisView?.destroy();
  axisView = null;
  const empty = element('div', 'empty-state');
  empty.append(icon('search'), element('h3', '', title), element('p', '', message));
  $('#timeline-content').replaceChildren(empty);
}

function render() {
  const { timeline, source, sync, dataErrors } = snapshot;
  const notices = [];
  if (sync.state === 'offline') notices.push('同步未完成，正在使用本地保存的历史资料。');
  if (source === 'cache') notices.push('当前显示最近一次成功保存的历史快照。');
  notices.push(...dataErrors);
  $('#timeline-notice').textContent = notices.join(' ');
  $('#timeline-notice').hidden = !notices.length;
  $('#timeline-notes').hidden = !timeline;
  $('#timeline-filters').hidden = !timeline;
  if (!timeline) {
    $('#timeline-overview').replaceChildren();
    $('#year-tabs').replaceChildren();
    $('#sync-time').textContent = '历史资料尚未收录';


    $('#timeline-results').textContent = '暂无可用资料';

    renderEmpty('这份历史资料尚未准备好', '请点击“同步”获取 DailyAI 的最新版本。每日晨报仍可正常阅读。');
    return;
  }
  const items = timeline.months.flatMap(group => group.items);
  detailIds = kind === 'models' ? modelDetailIds(items) : new Set();
  $('#history-subtitle').textContent = timeline.title;
  $('#sync-time').textContent = `资料截止 ${timeline.as_of}`;


  $('#timeline-scope').textContent = timeline.coverage.scope;
  $('#timeline-notes-list').replaceChildren(...(timeline.notes ?? []).map(note => element('li', '', note)));
  const overview = $('#timeline-overview');
  overview.replaceChildren();
  const metrics = [[items.length, kind === 'models' ? '个发布节点' : '条历史大事'], [timeline.months.length, '个月份']];
  for (const [number, label] of metrics) {
    const block = element('div');
    block.append(element('span', 'overview-number', number), element('span', '', label));
    overview.append(block);
  }
  const status = element('div', 'overview-status');
  status.append(element('span', 'status-dot'), element('span', '', source === 'cache' ? '缓存可读 · 历史快照' : sync.state === 'online' ? '已同步资料 · 历史快照' : '本地可读 · 历史快照'));
  overview.append(status);
  const years = [...new Set(timeline.months.map(group => group.month.slice(0, 4)))];
  if (filters.year && !years.includes(filters.year)) filters.year = '';
  if (filters.month && !timeline.months.some(group => group.month === filters.month)) filters.month = '';
  renderYearTabs();
  renderFilters();
  renderResults();
}

function renderYearTabs() {
  const years = [...new Set(snapshot.timeline.months.map(group => group.month.slice(0, 4)))].sort().reverse();
  const tabs = $('#year-tabs');
  tabs.replaceChildren();
  for (const year of ['', ...years]) {
    const button = element('button', `filter-tab${filters.year === year ? ' active' : ''}`, year || '全部年份');
    button.setAttribute('aria-pressed', String(filters.year === year));
    const count = snapshot.timeline.months.filter(group => !year || group.month.startsWith(year)).reduce((sum, group) => sum + group.items.length, 0);
    button.append(element('span', '', count));
    button.addEventListener('click', () => {
      filters.year = year;
      if (filters.month && year && !filters.month.startsWith(year)) filters.month = '';
      renderYearTabs(); renderFilters(); renderResults();
    });
    tabs.append(button);
  }
}

function renderFilters() {
  const controls = $('#timeline-filters');
  controls.replaceChildren();
  const months = snapshot.timeline.months.filter(group => !filters.year || group.month.startsWith(filters.year)).map(group => group.month).sort().reverse();
  const fields = [
    { key: 'month', title: '月份', options: [{ value: '', label: '全部月份' }, ...months.map(month => ({ value: month, label: monthLabel(month) }))] },
    ...filterFields[kind].map(field => ({ ...field, options: [{ value: '', label: '全部' }, ...timelineFacets(snapshot.timeline, field.key)] }))
  ];
  for (const field of fields) {
    const label = element('label', 'timeline-filter');
    label.append(element('span', '', field.title));
    const select = element('select');
    select.id = `filter-${field.key}`;
    select.name = field.key;
    for (const option of field.options) {
      const node = element('option', '', option.label);
      node.value = option.value;
      select.append(node);
    }
    if (!field.options.some(option => option.value === filters[field.key])) filters[field.key] = field.options[0].value;
    select.value = filters[field.key];
    select.addEventListener('change', () => { filters[field.key] = select.value; renderResults(); });
    label.append(select);
    controls.append(label);
  }
}

function renderCard(item) {
  const card = element('article', 'article-card timeline-card');
  card.dataset.itemId = item.id;
  const top = element('div', 'article-topline');
  const date = element('time', '', timelineDate(item));
  date.dateTime = item.date;
  top.append(date);
  if (kind === 'models') {
    top.append(element('span', 'article-tag', fieldLabel('milestone', item.milestone)));
    const accessClass = ['open_weights', 'proprietary', 'mixed', 'unknown'].includes(item.access) ? item.access : 'unknown';
    top.append(element('span', `article-tag access-${accessClass}`, fieldLabel('access', item.access)));
  } else if (item.category) {
    top.append(element('span', 'article-tag', fieldLabel('category', item.category)));
  }
  card.append(top, element('h4', '', item.title || item.model_name || '历史记录'), element('p', 'article-summary', item.summary));
  if (item.significance) {
    const why = element('div', 'why-block');
    why.append(element('span', 'why-label', '为什么值得关注'), element('p', '', item.significance));
    card.append(why);
  }
  if (kind === 'models') {
    const metadata = element('dl', 'model-metadata');
    for (const [key, label] of [['organization', '发布机构'], ['family', '模型系列'], ['license', '模型许可']]) {
      const pair = element('div');
      pair.append(element('dt', '', label), element('dd', '', fieldLabel(key, item[key])));
      metadata.append(pair);
    }
    card.append(metadata);
  }
  if (item.caveat) card.append(element('p', 'caveat', item.caveat));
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

function renderResults() {
  if (!snapshot?.timeline) return;
  const groups = filterTimeline(snapshot.timeline, filters);
  const total = snapshot.timeline.months.reduce((sum, group) => sum + group.items.length, 0);
  const shown = groups.reduce((sum, group) => sum + group.items.length, 0);

  const items = groups.flatMap(group => group.items);
  const fold = kind === 'models' ? foldModelTimeline(items, { detailIds, expanded: expandedCompanies, filters }) : null;
  $('#timeline-results').textContent = fold?.hidden
    ? `图上 ${fold.items.length} 个节点 · 折叠 ${fold.hidden} 项补充更新 · 共匹配 ${shown} / ${total} 条`
    : `显示 ${shown} / ${total} 个节点 · ${groups.length} 个月份`;
  $('#reset-filters').hidden = !Object.entries(filters).some(([key, value]) => key !== 'order' && Boolean(value));
  const content = $('#timeline-content');
  if (!shown) {
    renderEmpty(groups.length ? '本版未收录该时段的条目' : '没有符合条件的记录', '试试其他关键词或时间范围。精选资料未收录的内容不代表没有发生。');
    return;
  }
  if (!axisView) axisView = new TimelineAxis(content, {
    onSelect: showDetail,
    onSelectItems: showDetails,
    onToggleCompany: key => {
      if (expandedCompanies.has(key)) expandedCompanies.delete(key);
      else expandedCompanies.add(key);
      renderResults();
    },
    onToggleDetails: () => {
      const current = foldModelTimeline(filterTimeline(snapshot.timeline, filters).flatMap(group => group.items), { detailIds, expanded: expandedCompanies, filters });
      const expand = current.hidden > 0;
      for (const company of current.companies.filter(company => company.details)) {
        if (expand) expandedCompanies.add(company.key);
        else expandedCompanies.delete(company.key);
      }
      renderResults();
    }
  });
  const visibleItems = fold?.items ?? items;
  axisView.setData({ items: visibleItems, fold, kind, groups: timelineGroups(snapshot.timeline, visibleItems), range: timelineRange(snapshot.timeline, filters) });
}

function showDetail(item) {
  $('#timeline-item-title').textContent = item.model_name || item.title || '记录详情';
  const card = renderCard(item);
  card.querySelector('h4').remove();
  $('#timeline-item-body').replaceChildren(card);
  $('#timeline-item-dialog').showModal();
}

function showDetails(items) {
  const companies = [...new Set(items.map(item => item.organization || fieldLabel('category', item.category)))];
  $('#timeline-item-title').textContent = `${companies.join(' / ')} · ${items.length} 项进展`;
  const hint = element('p', 'axis-group-hint', '这些记录在当前缩放下合并显示。放大时间轴或增加显示空间后会自动拆分。');
  const cards = items.slice().sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id)).map(renderCard);
  $('#timeline-item-body').replaceChildren(hint, ...cards);
  $('#timeline-item-dialog').showModal();
}

$('#timeline-item-close').addEventListener('click', () => $('#timeline-item-dialog').close());
$('#timeline-item-dialog').addEventListener('click', event => {
  const dialog = event.currentTarget;
  if (event.target === dialog) {
    const rect = dialog.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) dialog.close();
  }
});


$('#history-title').textContent = pageTitle;
$('#filter-description').textContent = kind === 'models' ? '月份 / 公司 / 模型 / 发布阶段' : '月份 / 事件类别';
document.title = `${pageTitle} · DailyPopup`;
$('#timeline-refresh').addEventListener('click', () => { void load(true); });
$('#timeline-search').addEventListener('input', event => { filters.query = event.target.value; renderResults(); });
$('#reset-filters').addEventListener('click', () => {
  for (const key of Object.keys(filters)) filters[key] = key === 'order' ? 'asc' : '';
  $('#timeline-search').value = '';
  if (snapshot?.timeline) { renderYearTabs(); renderFilters(); renderResults(); }
});
await load();
