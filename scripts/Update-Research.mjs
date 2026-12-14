import http from 'node:http';
import { readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { RESEARCH_START, getResearchWorks, researchWorksUrl } from '../app/research.mjs';
import { isDate } from '../app/time.mjs';

const output = new URL('../public/research-data.json', import.meta.url);
const saved = await readFile(output, 'utf8').then(JSON.parse).catch(error => {
  if (error.code === 'ENOENT') return null;
  throw error;
});
const [dateOrMode, ...extraArgs] = process.argv.slice(2);
const expand = dateOrMode === '--expand';
const backfill = dateOrMode === '--backfill';
if (extraArgs.length) throw new Error('请只指定截止日期、--expand 或 --backfill');
if (expand && (saved?.schema !== 1 || saved.start !== RESEARCH_START)) {
  throw new Error('请先运行 npm run research:update 建立可扩充的研究云快照');
}
const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(new Date());
const through = expand || backfill ? saved?.through : dateOrMode ?? today;
if (!isDate(through) || through < RESEARCH_START) throw new Error(`请输入不早于 ${RESEARCH_START} 的有效截止日期`);
if (http.setGlobalProxyFromEnv && (process.env.https_proxy || process.env.HTTPS_PROXY)) http.setGlobalProxyFromEnv(process.env);

const domains = [
  { id: 'ai', label: '人工智能', scope: 'OpenAlex 人工智能子领域（1702）。', filter: 'primary_topic.subfield.id:1702' },
  { id: 'ml', label: '机器学习', scope: '19 个 OpenAlex 主题，涵盖深度学习、强化学习、图学习、联邦学习和数据挖掘等。', filter: 'primary_topic.id:T10320|T10462|T10637|T11689|T11307|T11303|T11512|T11273|T12535|T11652|T12072|T11901|T11612|T12611|T12814|T12676|T12761|T13373|T10538' },
  { id: 'language', label: '自然语言处理', scope: '9 个 OpenAlex 主题，涵盖语言模型、文本处理、翻译、检索与问答等。', filter: 'primary_topic.id:T10181|T10028|T10201|T10664|T12031|T11550|T13083|T12262|T12380' },
  { id: 'vision', label: '计算机视觉', scope: 'OpenAlex 计算机视觉与模式识别子领域（1707）。', filter: 'primary_topic.subfield.id:1707' }
];

function monthWindows() {
  const months = [];
  const cursor = new Date(`${RESEARCH_START}T00:00:00Z`);
  while (cursor.toISOString().slice(0, 10) <= through) {
    const from = cursor.toISOString().slice(0, 10);
    const monthEnd = new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth() + 1, 0)).toISOString().slice(0, 10);
    const partial = through < monthEnd;
    months.push({ month: from.slice(0, 7), from, to: partial ? through : monthEnd, partial });
    cursor.setUTCMonth(cursor.getUTCMonth() + 1);
  }
  return months;
}

const limit = 200;
const expandedLimit = 500;
const expandedMonths = 12;
const terms = Object.assign(Object.create(null), saved?.terms);

async function retry(operation, label) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    try { return await operation(); }
    catch (error) {
      if (attempt === 3 || (error.status >= 400 && error.status < 500 && error.status !== 429)) {
        throw new Error(`${label}: ${error.message}`);
      }
      await delay(2000 * attempt);
    }
  }
}

function collectTerms(buckets, total, label) {
  const counted = [];
  for (const bucket of buckets) {
    if (!Number.isSafeInteger(bucket.count) || bucket.count < 0 || bucket.count > total) {
      throw new Error(`${label}: 无效的关键词计数`);
    }
    const id = /^https:\/\/openalex\.org\/keywords\/([a-z\d-]+)$/i.exec(bucket.key)?.[1];
    if (!id) continue;
    if (typeof bucket.key_display_name !== 'string' || !bucket.key_display_name.trim()) {
      throw new Error(`${label}: 关键词名称为空`);
    }
    terms[id] = bucket.key_display_name;
    counted.push([id, bucket.count]);
  }
  return counted;
}

async function collect(domain, window) {
  const { month, from, to, partial } = window;
  const url = researchWorksUrl(domain.filter, from, to, {
    precision: partial ? 'day' : 'day|month', group_by: 'keywords.id', per_page: limit
  });
  const label = `${domain.id} ${month}`;
  const data = await retry(() => getResearchWorks(url, { timeout: 24000 }), label);
  const total = data.meta?.count;
  const buckets = data.group_by;
  if (!Number.isSafeInteger(total) || total < 0 || !Array.isArray(buckets) || buckets.length > limit) {
    throw new Error(`${domain.id} ${month}: 无效的聚合结果`);
  }
  // A missing keyword is at most as frequent as the last included bucket.
  const cutoff = buckets.length === limit ? Math.min(...buckets.map(bucket => bucket.count)) : 0;
  return { month, partial, total, cutoff, groupLimit: limit, terms: collectTerms(buckets, total, label) };
}

function groupedQuery(domain, window) {
  const classic = researchWorksUrl(domain.filter, window.from, window.to, {
    precision: window.partial ? 'day' : 'day|month'
  });
  const filterRows = classic.searchParams.get('filter').split(',').map(filter => {
    const [column_id, expression] = filter.split(':');
    const values = expression.split('|').map(value => ({ column_id, value }));
    return values.length === 1 ? values[0] : { join: 'or', filters: values };
  });
  return { get_rows: 'works', filter_rows: filterRows,
    group_by: [{ column_id: 'keywords.id' }], calculate: [{ measure: 'count' }] };
}

async function queryGroupedPage(query, page, size) {
  const url = new URL('https://api.openalex.org/');
  url.search = new URLSearchParams({ oqo: JSON.stringify(query), page, per_page: size });
  const headers = process.env.OPENALEX_API_KEY ? { Authorization: `Bearer ${process.env.OPENALEX_API_KEY}` } : {};
  const response = await fetch(url, { headers, redirect: 'error', signal: AbortSignal.timeout(20000) });
  if (!response.ok) {
    await response.body?.cancel();
    const error = new Error(`OpenAlex HTTP ${response.status}`);
    error.status = response.status;
    throw error;
  }
  return response.json();
}

async function collectExpanded(domain, window) {
  const label = `${domain.id} ${window.month}`;
  const query = groupedQuery(domain, window);
  const largeFilter = domain.filter.split('|').length > 10;
  return retry(async () => {
    let size = 200;
    let total;
    let groupCount;
    const buckets = [];
    const seen = new Set();
    for (let page = 1; buckets.length < expandedLimit; page++) {
      if (largeFilter && page > 1) await delay(1100);
      let data;
      try { data = await queryGroupedPage(query, page, size); }
      catch (error) {
        // OpenAlex still accepts 200 rows today; support its documented 100-row size as well.
        if (page !== 1 || error.status !== 400) throw error;
        size = 100;
        if (largeFilter) await delay(1100);
        data = await queryGroupedPage(query, page, size);
      }
      const meta = data.meta ?? {};
      if (page === 1) { total = meta.count; groupCount = meta.groups_count; }
      const expectedRows = Math.min(size, Math.max(0, groupCount - (page - 1) * size));
      if (!Number.isSafeInteger(total) || total < 0 || !Number.isSafeInteger(groupCount) || groupCount < 0
        || meta.count !== total || meta.groups_count !== groupCount || meta.page !== page || meta.per_page !== size
        || !Array.isArray(data.group_by) || data.group_by.length !== expectedRows) {
        throw new Error('分页结果发生变化或缺页，请重试');
      }
      for (const bucket of data.group_by) {
        if (seen.has(bucket.key) || (buckets.length && bucket.count > buckets.at(-1).count)) {
          throw new Error('关键词排名出现重复或排序错误，请重试');
        }
        seen.add(bucket.key);
        buckets.push(bucket);
      }
      if (buckets.length >= groupCount) break;
    }
    const selected = buckets.slice(0, expandedLimit);
    const cutoff = groupCount > selected.length ? selected.at(-1).count : 0;
    return { month: window.month, partial: window.partial, total, cutoff, groupLimit: expandedLimit,
      terms: collectTerms(selected, total, label) };
  }, label);
}

const windows = monthWindows();
const expandSet = new Set(windows.filter(window => !window.partial).slice(-expandedMonths).map(window => window.month));
if (expand && !expandSet.size) throw new Error('当前快照尚未包含完整月份');
for (const domain of domains) {
  const previousDomain = saved?.domains?.find(value => value.id === domain.id && value.filter === domain.filter);
  const previousMonths = new Map(previousDomain?.months.map(month => [month.month, month]));
  if (expand && (!previousDomain || windows.some(window => !previousMonths.has(window.month)))) {
    throw new Error(`${domain.label} 快照与当前统计口径不一致，请先运行 npm run research:update`);
  }
  const toCollect = windows.filter(window => {
    if (expand) return expandSet.has(window.month);
    const previous = previousMonths.get(window.month);
    return !previous || (!backfill && (window.partial || previous.partial || (previous.groupLimit ?? 0) <= limit));
  });
  // OpenAlex limits filters with more than ten OR values to one request per second.
  const largeFilter = domain.filter.split('|').length > 10;
  const batchSize = largeFilter ? 1 : 2;
  const collected = new Map();
  const collector = expand ? collectExpanded : collect;
  for (let index = 0; index < toCollect.length; index += batchSize) {
    const rows = await Promise.all(toCollect.slice(index, index + batchSize).map(window => collector(domain, window)));
    for (const month of rows) collected.set(month.month, month);
    if (index % 4 === 0 || collected.size === toCollect.length) console.log(`${domain.label} ${collected.size}/${toCollect.length} 个月`);
    if (largeFilter && collected.size < toCollect.length) await delay(1100);
  }
  domain.months = windows.map(window => collected.get(window.month) ?? previousMonths.get(window.month));
}

const used = new Set(domains.flatMap(domain => domain.months.flatMap(month => month.terms.map(([id]) => id))));
const usedTerms = Object.fromEntries([...used].map(id => [id, terms[id]]));
const result = { schema: 1, updatedAt: new Date().toISOString(), start: RESEARCH_START, through, terms: usedTerms, domains };
const temporary = new URL(`${output.href}.${randomUUID()}.tmp`);
try {
  await writeFile(temporary, `${JSON.stringify(result)}\n`, 'utf8');
  await rename(temporary, output);
} finally {
  await unlink(temporary).catch(error => { if (error.code !== 'ENOENT') throw error; });
}
for (const domain of domains) {
  console.log(`${domain.label}: ${domain.months.reduce((sum, month) => sum + month.total, 0)} 篇`);
}
