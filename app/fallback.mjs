import { businessHeadline } from '../public/business.mjs';
import { createHash } from 'node:crypto';
import { readFeed } from './feed-reader.mjs';
import { isDate } from './time.mjs';

const DAY = 24 * 60 * 60 * 1000;
const sectionTitles = { papers: '论文与研究', industry: '行业与开源动态' };

const feeds = [
  { name: '雷峰网', url: 'https://www.leiphone.com/feed', section: 'industry', businessOnly: true, limit: 2 },
  { name: 'IT之家', url: 'https://www.ithome.com/rss/', section: 'industry', businessOnly: true, limit: 2 },
  { name: 'CNBC 科技', url: 'https://www.cnbc.com/id/19854910/device/rss/rss.html', section: 'industry', businessOnly: true, limit: 2 },
  { name: 'The Verge', url: 'https://www.theverge.com/rss/ai-artificial-intelligence/index.xml', section: 'industry', businessOnly: true, limit: 2 },
  { name: '三星电子', url: 'https://news.samsung.com/global/feed', section: 'industry', businessOnly: true, limit: 1 },
  { name: 'arXiv cs.AI', url: 'https://rss.arxiv.org/rss/cs.AI', section: 'papers', limit: 4 },
  { name: 'Google DeepMind', url: 'https://blog.google/innovation-and-ai/models-and-research/google-deepmind/rss/', section: 'industry', limit: 3 },
  { name: 'OpenAI News', url: 'https://openai.com/news/rss.xml', section: 'industry', limit: 3 },
  { name: 'Hugging Face Blog', url: 'https://huggingface.co/blog/feed.xml', section: 'industry', limit: 2 },
  { name: 'vLLM', url: 'https://github.com/vllm-project/vllm/releases.atom', section: 'industry', limit: 2, release: true },
  { name: 'llama.cpp', url: 'https://github.com/ggml-org/llama.cpp/releases.atom', section: 'industry', limit: 1, release: true }
];

function canonicalUrl(value) {
  const url = new URL(value);
  if (['arxiv.org', 'www.arxiv.org', 'export.arxiv.org'].includes(url.hostname)) {
    const paper = url.pathname.match(/^\/(?:abs|pdf|html)\/(.+?)(?:v\d+)?(?:\.pdf)?\/?$/i);
    if (paper) return `arxiv:${paper[1]}`;
  }
  url.hash = '';
  for (const key of [...url.searchParams.keys()]) {
    if (/^(?:utm_.+|trk|fbclid|gclid)$/i.test(key)) url.searchParams.delete(key);
  }
  return `${url.host.replace(/^www\./, '')}${url.pathname.replace(/\/$/, '')}${url.search}`;
}

function fetchWindow(priorBriefings, now) {
  const since = priorBriefings.map(briefing => Date.parse(briefing.coverage.end))
    .filter(end => end <= now).reduce((latest, end) => Math.max(latest, end), now - 3 * DAY);
  return [since, now];
}

function withinWindow(entry, since, until) {
  if (isDate(entry.publishedAt)) {
    const midnight = Date.parse(`${entry.publishedAt}T00:00:00+08:00`);
    return midnight <= until && midnight + DAY > since;
  }
  const timestamp = Date.parse(entry.publishedAt);
  return timestamp > since && timestamp <= until;
}

function excerpt(text) {
  const words = text.match(/\S+/g) ?? [];
  const shortened = [...words.slice(0, 25).join(' ')].slice(0, 150).join('');
  return shortened.length < text.length ? `${shortened.trimEnd()}…` : shortened;
}

function toItem(entry, feed, key) {
  let caveat;
  const commercial = feed.section === 'industry' && !feed.release
    && (feed.businessOnly || businessHeadline(entry.title, feed.name + ' ' + (entry.summary ?? '').slice(0, 180)));
  if (feed.section === 'papers') caveat = 'arXiv 预印本，日期为订阅源公告日，提交日期见原文。';
  else if (entry.dateKind === 'updated') caveat = '日期为官方发布订阅源的记录更新时间。';
  return {
    id: `local-${createHash('sha256').update(key).digest('hex').slice(0, 20)}`,
    headline: entry.title,
    summary: excerpt(entry.summary ?? ''),
    why_it_matters: '',
    event_date: entry.eventDate ?? entry.publishedAt.slice(0, 10),
    ...(caveat ? { caveat } : {}),
    ...(commercial ? { feed: { publisher: feed.name, channel: 'business', status: 'report' } } : {}),
    sources: [{ title: `${feed.name} · 原文`, url: entry.url, published_at: entry.publishedAt }]
  };
}

export async function generateFallback({ day, now, priorBriefings, onSourceError = () => {} }, {
  sources = feeds, read = readFeed
} = {}) {
  const [since, until] = fetchWindow(priorBriefings, now.getTime());
  const signal = AbortSignal.timeout(8000);
  const results = await Promise.allSettled(sources.map(async feed =>
    read(feed.url, { signal, allowUpdated: feed.release === true })));

  const seen = new Set(priorBriefings.flatMap(briefing => briefing.sections.flatMap(section =>
    section.items.flatMap(item => item.sources.map(source => canonicalUrl(source.url))))));
  const selected = new Map();
  const checked = [];
  const failed = [];
  let businessCount = 0;
  const businessTitles = new Set();
  for (const [index, feed] of sources.entries()) {
    const result = results[index];
    if (result.status === 'rejected') {
      failed.push(feed.name);
      await onSourceError(feed.name, result.reason);
      continue;
    }
    checked.push(feed.name);
    let added = 0;
    const entries = result.value.filter(entry => withinWindow(entry, since, until))
      .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
    for (const entry of entries) {
      // GitHub release feeds also include release candidates and nightly builds.
      if (feed.release && /(?:rc\d*|alpha\d*|beta\d*|nightly|dev\d*)$/i.test(new URL(entry.url).pathname)) continue;
      if (entry.announceType && !['new', 'cross'].includes(entry.announceType.toLowerCase())) continue;
      const key = canonicalUrl(entry.url);
      if (seen.has(key)) continue;
      if (feed.businessOnly) {
        if (businessCount >= 3) break;
        if (!businessHeadline(entry.title, (entry.summary ?? '').slice(0, 180))) continue;
        const title = entry.title.toLowerCase().replace(/[\p{P}\s]/gu, '');
        if (businessTitles.has(title)) continue;
        businessTitles.add(title);
        businessCount++;
      }
      seen.add(key);
      if (!selected.has(feed.section)) selected.set(feed.section, []);
      selected.get(feed.section).push({ entry, item: toItem(entry, feed, key) });
      if (++added >= feed.limit) break;
    }
  }

  if (selected.size === 0) return null;
  const show = timestamp => new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai', dateStyle: 'short', timeStyle: 'short', hourCycle: 'h23'
  }).format(timestamp);
  return {
    schema_version: '1.0', date: day, timezone: 'Asia/Shanghai',
    generated_at: now.toISOString(), title: `DailyPopup 本机备刊｜${day}`,
    coverage: {
      start: new Date(since).toISOString(), end: now.toISOString(),
      note: `本机按北京时间 ${show(since)} 至 ${show(until)} 的公开订阅记录选取条目，保留来源和摘要节选。已检查 ${checked.join('、')}。${failed.length ? `暂未读到 ${failed.join('、')}。` : ''}`
    },
    sections: Object.entries(sectionTitles).filter(([id]) => selected.has(id)).map(([id, title]) => ({
      id, title, items: selected.get(id).sort((a, b) => b.entry.publishedAt.localeCompare(a.entry.publishedAt)).map(({ item }) => item)
    }))
  };
}
