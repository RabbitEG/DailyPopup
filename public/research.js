import { rankResearch } from '/research-metrics.mjs';

const $ = selector => document.querySelector(selector);
const stateLabels = { rising: '升温', falling: '降温', emerging: '起步', steady: '待判定' };
const trendColors = { rising: '#51f5e1', falling: '#ff839f', emerging: '#ffdc59', steady: '#b6c5ea' };
const integer = new Intl.NumberFormat('zh-CN');
const average = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 1 });
const timestamp = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', dateStyle: 'medium' });
const pageSize = 18;
const commonAliases = {
  'large-language-models': 'LLM 大语言模型 大模型',
  'language-models': '语言模型',
  'llm-agents': '语言模型智能体 大模型智能体',
  'llm-based-agents': 'LLM agents 语言模型智能体 大模型智能体',
  'language-model-agents': '语言模型智能体',
  'ai-agents': '人工智能体 AI智能体',
  'agentic-ai': '智能体人工智能',
  'multi-agent-systems': 'MAS 多智能体系统',
  'world-models': '世界模型',
  'vision-language-models': 'VLM 视觉语言模型',
  'multimodal-large-language-models': 'MLLM 多模态大语言模型 多模态大模型',
  'vision-language-action-models': 'VLA 视觉语言动作模型',
  'vision-language-action-policies': 'VLA 视觉语言动作策略',
  'reinforcement-learning': 'RL 强化学习',
  'deep-reinforcement-learning': 'DRL 深度强化学习',
  'retrieval-augmented-generation': 'RAG 检索增强生成',
  'model-context-protocol': 'MCP 模型上下文协议',
  'speculative-decoding': '推测解码 投机解码',
  'test-time-compute': '推理时计算 测试时计算',
  'natural-language-processing': 'NLP 自然语言处理',
  'computer-vision': 'CV 计算机视觉',
  'machine-learning': 'ML 机器学习',
  'artificial-intelligence': 'AI 人工智能',
  'artificial-general-intelligence': 'AGI 通用人工智能',
  'generative-ai': '生成式人工智能 生成式AI',
  'diffusion-models': '扩散模型',
  'diffusion-language-models': '扩散语言模型',
  'robotic-manipulation': '机器人操作',
  'knowledge-distillation': '知识蒸馏',
  'on-policy-distillation': '同策略蒸馏',
  'model-compression': '模型压缩',
  'post-training-quantization': 'PTQ 训练后量化',
  'low-rank-adaptation': 'LoRA 低秩适配',
  'mixture-of-experts': 'MoE 混合专家',
  'federated-learning': '联邦学习',
  'graph-neural-networks': 'GNN 图神经网络',
  'convolutional-neural-networks': 'CNN 卷积神经网络',
  'support-vector-machine': 'SVM 支持向量机'
};
let snapshot;
let rankingView;
let stateFilter = 'all';
let page = 0;
let paperRequest;

function element(tag, className, value) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (value !== undefined) node.textContent = value;
  return node;
}

function safeLink(text, value) {
  try {
    const url = new URL(value);
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return null;
    const anchor = element('a', 'research-detail-link', text);
    anchor.href = url.href;
    anchor.target = '_blank';
    anchor.rel = 'noopener noreferrer';
    return anchor;
  } catch { return null; }
}

function percent(value) { return `${(value * 100).toFixed(2)}%`; }
function signed(value, digits, unit) { return `${value > 0 ? '+' : ''}${value.toFixed(digits)}${unit}`; }
function percentagePoints(delta) { return signed(delta * 100, 2, ' 个百分点'); }
function monthLabel(value) { return value?.slice(0, 7).replace('-', '.') ?? '—'; }

function periodLabel(period) {
  const from = monthLabel(period.from);
  const to = monthLabel(period.to);
  return from === to ? from : `${from} – ${to}`;
}

function boundedLabel(exact, lower, upper, formatter) {
  return Number.isFinite(exact) ? formatter(exact) : `${formatter(lower)}–${formatter(upper)}`;
}

function monthSeries(points) {
  if (!points.length) return [];
  const byMonth = new Map(points.map(point => [point.month, point]));
  const date = new Date(`${points[0].month}-01T00:00:00Z`);
  const last = points.at(-1).month;
  const months = [];
  for (let month = points[0].month; month <= last; month = date.toISOString().slice(0, 7)) {
    months.push(byMonth.get(month) ?? { month, gap: true, share: null, count: null });
    date.setUTCMonth(date.getUTCMonth() + 1);
  }
  return months;
}

function pointLabel(point) {
  if (point.gap) return '该月未采集';
  if (point.count === null) return `未进月榜（至多 ${integer.format(point.upper)} 篇）`;
  return `${integer.format(point.count)} 篇${point.share === null ? '' : `，占比 ${percent(point.share)}`}`;
}

function sparkline(row) {
  const points = monthSeries(row.series);
  const canvas = element('canvas', 'research-sparkline');
  canvas.width = 256;
  canvas.height = 72;
  canvas.setAttribute('role', 'img');
  const summary = points.map(point => `${point.month}${point.partial ? '（未完月）' : ''}：${pointLabel(point)}`).join('；');
  const guidance = '虚线跨过缺数据的月份，空心点表示未完月。';
  canvas.title = summary ? `${guidance}\n${summary}` : '暂无月度趋势';
  canvas.setAttribute('aria-label', summary ? `月度趋势。${guidance}${summary}` : '暂无月度趋势');
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;
  const values = points.filter(point => Number.isFinite(point.share)).map(point => point.share);
  const max = Math.max(.001, ...values);
  const step = (canvas.width - 14) / Math.max(1, points.length - 1);
  const project = (point, index) => [7 + index * step, canvas.height - 9 - point.share / max * (canvas.height - 18)];
  ctx.strokeStyle = '#46516a';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(7, canvas.height - 7);
  ctx.lineTo(canvas.width - 7, canvas.height - 7);
  ctx.stroke();
  ctx.strokeStyle = trendColors[row.state];
  ctx.fillStyle = trendColors[row.state];
  ctx.lineWidth = 4;
  ctx.lineJoin = 'round';
  let previous = null;
  for (const [index, point] of points.entries()) {
    if (!Number.isFinite(point.share)) continue;
    const [x, y] = project(point, index);
    if (previous) {
      const missingBetween = index - previous.index > 1;
      ctx.lineCap = missingBetween ? 'butt' : 'round';
      ctx.setLineDash(missingBetween ? [7, 7] : []);
      ctx.globalAlpha = previous.partial || point.partial ? 0.66 : 1;
      ctx.beginPath();
      ctx.moveTo(previous.x, previous.y);
      ctx.lineTo(x, y);
      ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;
    ctx.beginPath();
    ctx.arc(x, y, point.partial ? 4.5 : 3, 0, 2 * Math.PI);
    if (point.partial) ctx.stroke();
    else ctx.fill();
    previous = { index, x, y, partial: point.partial };
  }
  return canvas;
}

function metricPeriod(row, period, key) {
  const count = row[`${key}Count`];
  const lower = row[`${key}Lower`];
  const upper = row[`${key}Upper`];
  return {
    count: boundedLabel(count, lower, upper, integer.format),
    share: boundedLabel(row[`${key}Share`], lower / period.total, upper / period.total, percent),
    perMonth: boundedLabel(Number.isFinite(count) ? count / period.months.length : null,
      lower / period.months.length, upper / period.months.length, average.format)
  };
}

function changeLabel(row) {
  if (Number.isFinite(row.ratio)) return `相对 ${signed((row.ratio - 1) * 100, 0, '%')}`;
  if (Number.isFinite(row.delta)) return percentagePoints(row.delta);
  if (row.state === 'rising' || row.state === 'emerging') return `至少 ${percentagePoints(row.deltaLower)}`;
  if (row.state === 'falling') return `至少降 ${(-row.deltaUpper * 100).toFixed(2)} 个百分点`;
  return '仅知范围';
}

function trendLabel(row) {
  return row.state === 'steady' && row.windowObserved === false ? '两期均未入榜' : stateLabels[row.state];
}

function topicCard(row, index, ranking, domain) {
  const item = element('li');
  const action = element('button', 'research-card');
  action.type = 'button';
  action.dataset.trend = row.state;
  action.setAttribute('aria-haspopup', 'dialog');
  const number = element('span', 'research-rank-number', index + 1);
  number.setAttribute('aria-label', `第 ${index + 1} 名`);
  const title = element('span', 'research-topic');
  const trend = element('span', 'research-trend');
  trend.append(sparkline(row));
  title.append(element('span', 'research-topic-name', row.name), element('span', 'research-badge', trendLabel(row)), trend);

  const metrics = element('span', 'research-card-metrics');
  const current = metricPeriod(row, ranking.recent, 'recent');
  const share = element('span', 'research-share', current.share);
  share.title = '近期论文占比';
  const count = element('span', 'research-count', `${current.perMonth} 篇/月`);
  count.title = `近期共 ${current.count} 篇`;
  const change = element('span', 'research-delta', changeLabel(row));
  if (Number.isFinite(row.delta) && Number.isFinite(row.ratio)) change.title = `绝对变化 ${percentagePoints(row.delta)}`;
  action.setAttribute('aria-label', `第 ${index + 1} 名，${row.name}，${trendLabel(row)}，近期占比 ${current.share}，${current.perMonth} 篇每月，${change.textContent}，查看详情`);
  metrics.append(share, count, change);
  action.append(number, title, metrics);
  action.addEventListener('click', () => openTopic(row, ranking, domain));
  item.append(action);
  return item;
}

function showEmpty(message, retry = false) {
  $('#research-empty-message').textContent = message;
  $('#research-empty').hidden = false;
  $('#research-retry').hidden = !retry;
}

function searchWords(value) {
  return value.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}

function getRankingView(domain, months) {
  if (rankingView?.domain === domain && rankingView.months === months) return rankingView;
  const ranking = rankResearch(snapshot, domain.id, months);
  const vocabulary = new Set(domain.months.flatMap(month => month.terms.map(([id]) => id)));
  const index = ranking.rows.map(row => {
    vocabulary.add(row.id);
    const aliases = Object.hasOwn(commonAliases, row.id) ? commonAliases[row.id] : '';
    const words = searchWords(`${row.id} ${row.name} ${aliases}`);
    return { row, words, text: words.join(' ') };
  });
  rankingView = { domain, months, ranking, index, vocabularySize: vocabulary.size };
  return rankingView;
}

function render() {
  if (!snapshot) return;
  const domainId = $('#research-domain').value;
  const domain = snapshot.domains.find(item => item.id === domainId);
  const months = Number($('input[name="window"]:checked')?.value);
  const { ranking, index, vocabularySize } = getRankingView(domain, months);
  const available = Boolean(ranking.baseline.from && ranking.recent.from);
  const query = searchWords($('#research-search').value);
  const matches = available ? index.filter(entry => query.every(word => /^[a-z]{1,2}$/.test(word)
    ? entry.words.includes(word) : entry.text.includes(word))) : [];
  const counts = { all: matches.length, rising: 0, falling: 0, emerging: 0, steady: 0 };
  for (const { row } of matches) {
    if (Object.hasOwn(counts, row.state)) counts[row.state]++;
  }
  for (const button of $('#research-states').querySelectorAll('button')) {
    button.querySelector('[data-count]').textContent = integer.format(counts[button.dataset.state]);
  }
  const rows = matches.filter(({ row }) => stateFilter === 'all' || row.state === stateFilter);
  const pages = Math.max(1, Math.ceil(rows.length / pageSize));
  page = Math.max(0, Math.min(page, pages - 1));
  const start = page * pageSize;
  const end = Math.min(start + pageSize, rows.length);
  $('#research-periods').hidden = !available;
  $('#research-scope').textContent = domain.scope;

  for (const key of ['baseline', 'recent']) {
    const period = ranking[key];
    const range = $(`#research-${key}`);
    range.textContent = periodLabel(period);
    range.title = period.from ? `${period.from} 至 ${period.to}` : '';
    $(`#research-${key}-total`).textContent = `${integer.format(period.total)} 篇`;
  }

  const displayed = rows.length ? ` · 显示 ${integer.format(start + 1)}–${integer.format(end)}` : '';
  $('#research-results').textContent = `${domain.label}全期收录 ${integer.format(vocabularySize)} 词 · 当前 ${integer.format(rows.length)} 词${displayed}`;
  $('#research-empty').hidden = rows.length > 0;
  if (!available) showEmpty(`没有足够的连续完整月份来比较两个 ${months} 个月区间。请缩短区间或切换领域。`);
  else if (!rows.length) {
    if (query.length && !matches.length) showEmpty('当前领域没有匹配的关键词。可试试英文名称、常见缩写或换一个领域。');
    else if (stateFilter === 'all') showEmpty('这个区间暂无可比较的关键词。');
    else showEmpty(`当前没有符合“${stateLabels[stateFilter]}”条件的关键词。可切换到“全部”查看。`);
  }
  const list = $('#research-rankings');
  list.start = start + 1;
  list.replaceChildren(...rows.slice(start, end).map(({ row }, index) => topicCard(row, start + index, ranking, domain)));
  $('#research-pagination').hidden = pages <= 1;
  $('#research-page-number').textContent = `第 ${integer.format(page + 1)} / ${integer.format(pages)} 页`;
  $('#research-prev').disabled = page === 0;
  $('#research-next').disabled = page >= pages - 1;
}

function detailTable(headers, rows) {
  const table = element('table', 'research-detail-table');
  const row = table.createTHead().insertRow();
  for (const header of headers) {
    const cell = element('th', '', header);
    cell.scope = 'col';
    row.append(cell);
  }
  const body = table.createTBody();
  for (const values of rows) {
    const entry = body.insertRow();
    for (const text of values) entry.insertCell().textContent = text;
  }
  return table;
}

function openAlexQuery(domain, row, period) {
  const url = new URL('https://api.openalex.org/works');
  url.searchParams.set('filter', ['type:article|review|preprint', 'is_retracted:false', domain.filter, `publication_date_precision:${period.precision ?? 'day|month'}`, `keywords.id:${row.id}`,
    `from_publication_date:${period.from}`, `to_publication_date:${period.to}`].filter(Boolean).join(','));
  url.searchParams.set('select', 'id,doi,display_name,publication_date,primary_location');
  url.searchParams.set('sort', 'publication_date:desc');
  url.searchParams.set('per_page', '20');
  return url;
}

function representativePeriod(row, recent) {
  if (row.recentLower !== 0) return recent;
  const latestPrior = row.series.findLast(point => point.month < recent.from.slice(0, 7) && point.count > 0);
  if (!latestPrior) return recent;
  const [year, month] = latestPrior.month.split('-').map(Number);
  const monthEnd = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
  return {
    from: `${latestPrior.month}-01`,
    to: monthEnd > snapshot.through ? snapshot.through : monthEnd,
    precision: latestPrior.partial ? 'day' : 'day|month'
  };
}

async function loadPapers(target, domain, row, period, request) {
  if (location.protocol === 'file:') {
    target.textContent = '本地预览可通过下方 OpenAlex 链接查看论文。';
    return;
  }
  const params = new URLSearchParams({ domain: domain.id, term: row.id, from: period.from, to: period.to });
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(10000)]);
  target.textContent = '正在向 OpenAlex 读取论文示例…';
  try {
    const response = await fetch(`/api/research/papers?${params}`, { signal });
    if (!response.ok) throw new Error('论文查询失败');
    const result = await response.json();
    if (result.error) throw new Error('论文查询失败');
    if (request.signal.aborted) return;
    const list = element('ul', 'research-detail-list');
    for (const paper of result.items ?? []) {
      const link = safeLink(paper.title, paper.url);
      if (!link) continue;
      const item = element('li');
      item.append(link);
      const metadata = [paper.date, paper.venue].filter(Boolean).join(' · ');
      if (metadata) item.append(element('small', '', metadata));
      list.append(item);
    }
    target.replaceChildren(list.children.length ? list : element('p', '', '这个区间暂时没有可打开的论文示例。'));
  } catch {
    if (!request.signal.aborted) target.textContent = '暂时无法联网读取示例。以下查询链接可在联网后打开。';
  }
}

function openTopic(row, ranking, domain) {
  const dialog = $('#research-dialog');
  const content = $('#research-topic-detail');
  $('#research-topic-name').textContent = row.name;
  const status = $('#research-topic-status');
  status.dataset.trend = row.state;
  status.replaceChildren(element('span', 'research-badge', trendLabel(row)));
  const overview = element('section');
  overview.append(element('h3', '', '占比与篇数'), detailTable(['区间', '关键词篇数', '领域总数', '占比'], ['baseline', 'recent'].map(key => {
    const period = ranking[key];
    const values = metricPeriod(row, period, key);
    return [`${key === 'baseline' ? '前期' : '近期'} ${period.from} 至 ${period.to}`, values.count, integer.format(period.total), values.share];
  })));
  const observation = Number.isFinite(row.delta) ? `占比变化 ${percentagePoints(row.delta)}` :
    `根据月榜截断计算的占比变化范围为 ${percentagePoints(row.deltaLower)} 至 ${percentagePoints(row.deltaUpper)}。`;
  overview.append(element('p', 'research-detail-note', observation + (Number.isFinite(row.ratio) ? `，${changeLabel(row)}。` : '')));

  const papers = element('section');
  const preview = element('div');
  preview.setAttribute('aria-live', 'polite');
  const paperPeriod = representativePeriod(row, ranking.recent);
  const historical = paperPeriod !== ranking.recent;
  const sourceLinks = element('div', 'research-source-links');
  sourceLinks.append(safeLink(historical ? '打开 OpenAlex 历史查询' : '打开 OpenAlex 近期查询', openAlexQuery(domain, row, paperPeriod)),
    safeLink('查看 OpenAlex 关键词页', `https://openalex.org/keywords/${encodeURIComponent(row.id)}`));
  papers.append(element('h3', '', historical ? `${paperPeriod.from.slice(0, 7)} 论文示例` : '近期论文示例'), preview, sourceLinks);

  const monthly = element('details');
  monthly.append(element('summary', '', '逐月篇数与占比'), detailTable(['月份', '关键词篇数', '领域占比'], monthSeries(row.series).map(point => [
    `${point.month}${point.partial ? '（未完月）' : ''}`,
    point.gap ? '未采集' : point.count === null ? `未进月榜（≤${integer.format(point.upper)}）` : integer.format(point.count),
    point.share === null ? '—' : percent(point.share)
  ])));

  const source = element('details');
  source.append(element('summary', '', '统计口径与原始查询'),
    element('p', 'research-detail-note', domain.scope),
    element('code', 'research-detail-filter', openAlexQuery(domain, row, ranking.recent).searchParams.get('filter')),
    safeLink('打开 OpenAlex 前期查询', openAlexQuery(domain, row, ranking.baseline)));
  content.replaceChildren(overview, papers, monthly, source);
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = 0;
  paperRequest?.abort();
  paperRequest = new AbortController();
  void loadPapers(preview, domain, row, paperPeriod, paperRequest);
}

async function load() {
  $('#research-refresh').disabled = true;
  const selectedDomain = $('#research-domain').value;
  $('#research-results').textContent = '正在读取本地研究数据…';
  $('#research-empty').hidden = true;
  try {
    const embedded = $('#research-snapshot-json');
    const data = embedded ? JSON.parse(embedded.textContent) : await fetch('/research-data.json', {
      signal: AbortSignal.timeout(9000)
    }).then(response => {
      if (!response.ok) throw new Error('读取失败');
      return response.json();
    });
    if (data.schema !== 1 || !data.terms || !Array.isArray(data.domains) || !data.domains.length) throw new Error('数据格式无效');
    snapshot = data;
    rankingView = null;
    page = 0;
    $('#research-coverage').textContent = `${data.start.replaceAll('-', '.')} – ${data.through.replaceAll('-', '.')}`;
    const updated = Date.parse(data.updatedAt);
    $('#research-updated').textContent = Number.isFinite(updated) ? `${timestamp.format(updated)} 采集` : '';
    $('#research-domain').replaceChildren(...data.domains.map(domain => {
      const option = element('option', '', domain.label);
      option.value = domain.id;
      return option;
    }));
    if (data.domains.some(d => d.id === selectedDomain)) $('#research-domain').value = selectedDomain;
    $('#sync-time').textContent = '本地快照';
    render();
    $('#research-domain').disabled = false;
    $('#research-window').disabled = false;
    $('#research-search').disabled = false;
    $('#research-states').hidden = false;
  } catch {
    $('#research-coverage').textContent = '快照不可用';
    $('#research-results').textContent = '本地研究数据暂时无法读取';
    showEmpty('当前没有可用的研究快照。可重新读取，也可以返回每日晨报。', true);
  } finally {
    $('#research-refresh').disabled = false;
  }
}

function applyFilters() {
  page = 0;
  render();
}

function changePage(offset) {
  page += offset;
  render();
  $('#research-rankings').querySelector('button')?.focus();
}

$('#research-domain').addEventListener('change', applyFilters);
$('#research-window').addEventListener('change', applyFilters);
$('#research-search').addEventListener('input', applyFilters);
$('#research-states').addEventListener('click', event => {
  const button = event.target.closest('button[data-state]');
  if (!button) return;
  stateFilter = button.dataset.state;
  for (const candidate of $('#research-states').querySelectorAll('button')) candidate.setAttribute('aria-pressed', String(candidate === button));
  applyFilters();
});
$('#research-prev').addEventListener('click', () => changePage(-1));
$('#research-next').addEventListener('click', () => changePage(1));
$('#research-dialog').addEventListener('close', () => paperRequest?.abort());
$('#research-refresh').addEventListener('click', () => void load());
$('#research-retry').addEventListener('click', () => void load());
void load();
