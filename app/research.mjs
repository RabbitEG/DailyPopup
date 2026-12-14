import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { isDate } from './time.mjs';

export const RESEARCH_START = '2022-12-01';
export const RESEARCH_FILTERS = 'type:article|review|preprint,is_retracted:false';
const cacheTtl = 30 * 60 * 1000;

export function researchWorksUrl(domainFilter, from, to, extra = {}) {
  const { filters = [], precision = 'day|month', ...parameters } = extra;
  const url = new URL('https://api.openalex.org/works');
  url.searchParams.set('filter', [
    RESEARCH_FILTERS, domainFilter, `publication_date_precision:${precision}`,
    `from_publication_date:${from}`, `to_publication_date:${to}`, ...filters
  ].join(','));
  for (const [key, value] of Object.entries(parameters)) url.searchParams.set(key, value);
  return url;
}

export async function getResearchWorks(url, { fetchImpl = fetch, timeout = 16000 } = {}) {
  const requestUrl = new URL(url);
  if (requestUrl.origin !== 'https://api.openalex.org' || requestUrl.pathname !== '/works' || requestUrl.username || requestUrl.password) {
    throw new Error('OpenAlex 论文查询地址无效');
  }
  if (process.env.OPENALEX_API_KEY) requestUrl.searchParams.set('api_key', process.env.OPENALEX_API_KEY);
  const response = await fetchImpl(requestUrl, { redirect: 'error', signal: AbortSignal.timeout(timeout) });
  if (!response.ok) {
    await response.body?.cancel();
    const error = new Error(`OpenAlex HTTP ${response.status}`);
    error.status = response.status;
    throw error;
  }
  return response.json();
}

function httpsLink(value) {
  if (!value) return null;
  try {
    const link = new URL(value);
    return link.protocol === 'https:' && !link.username && !link.password ? link.href : null;
  } catch { return null; }
}

export function createResearchPaperLookup(root, fetchImpl = fetch) {
  const cache = new Map();
  let inFlight = 0;

  return async function lookup(params) {
    const domainId = params.get('domain');
    const term = params.get('term');
    const from = params.get('from');
    const to = params.get('to');
    if (!domainId || !term || !isDate(from) || !isDate(to) || from > to) throw new Error('论文查询参数无效');

    const data = JSON.parse(await readFile(path.join(root, 'public', 'research-data.json'), 'utf8'));
    const domain = data.domains.find(group => group.id === domainId);
    if (!domain || !Object.hasOwn(data.terms, term) || !/^[a-z\d][a-z\d-]*$/i.test(term) || from < data.start || to > data.through) {
      throw new Error('关键词、领域或日期超出研究云的数据范围');
    }

    const key = JSON.stringify([data.updatedAt, domainId, term, from, to]);
    const cached = cache.get(key);
    if (cached?.expires > Date.now()) return cached.result;
    if (inFlight >= 4) return { items: [], error: '当前论文查询较多，请稍后重试。' };

    const url = researchWorksUrl(domain.filter, from, to, {
      filters: [`keywords.id:${term}`], per_page: 6, sort: 'cited_by_count:desc',
      select: 'id,display_name,publication_date,doi,primary_location'
    });
    inFlight++;
    try {
      const result = getResearchWorks(url, { fetchImpl, timeout: 9000 }).then(data => ({
        items: data.results.flatMap(paper => {
          const link = httpsLink(paper.primary_location?.landing_page_url) ?? httpsLink(paper.doi) ?? httpsLink(paper.id);
          if (!link || !paper.display_name || !isDate(paper.publication_date) || paper.publication_date < from || paper.publication_date > to) return [];
          return [{ title: paper.display_name, url: link, date: paper.publication_date, venue: paper.primary_location?.source?.display_name ?? '' }];
        })
      })).catch(() => {
        cache.delete(key);
        return { items: [], error: '暂时无法连接 OpenAlex，请通过原始查询链接查看论文。' };
      });
      cache.set(key, { result, expires: Date.now() + cacheTtl });
      if (cache.size > 96) cache.delete(cache.keys().next().value);
      return await result;
    } finally {
      inFlight--;
    }
  };
}
