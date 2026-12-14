import { isDate } from './time.mjs';

const maxFeedBytes = 4 * 1024 * 1024;
const redirects = new Set([301, 302, 303, 307, 308]);
const blockTags = new Set(['p', 'div', 'li', 'br', 'ul', 'ol', 'blockquote', 'pre', 'hr']);
const entities = new Map(Object.entries({
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  ndash: '–', mdash: '—', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', hellip: '…'
}));

function decodeEntities(text) {
  return text.replace(/&(#\d+|#x[\da-f]+|[a-z]+);/gi, (reference, name) => {
    if (!name.startsWith('#')) return entities.get(name) ?? reference;
    const hex = name[1].toLowerCase() === 'x';
    const code = Number.parseInt(name.slice(hex ? 2 : 1), hex ? 16 : 10);
    if (code < 1 || code > 0x10FFFF || (code >= 0xD800 && code <= 0xDFFF)) return '\uFFFD';
    return String.fromCodePoint(code);
  });
}

// A small reader for the XML used by RSS and Atom. Document types and custom
// entities are deliberately unsupported, and embedded HTML remains text.
function parseXml(xml) {
  const document = { children: [] };
  const stack = [document];
  const tokenizer = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<\/?[a-z_][\w.:-]*(?:[^"'<>]|"[^"]*"|'[^']*')*>|[^<]+|</gi;
  for (const [token] of xml.matchAll(tokenizer)) {
    const parent = stack.at(-1);
    if (token.startsWith('<!--') || token.startsWith('<?')) continue;
    if (token.startsWith('<![CDATA[')) {
      parent.children.push(token.slice(9, -3));
    } else if (!token.startsWith('<')) {
      parent.children.push(decodeEntities(token));
    } else if (token.startsWith('</')) {
      if (stack.length === 1 || token.slice(2, -1).trim() !== parent.name) throw new Error('资讯源 XML 标签未正确闭合');
      stack.pop();
    } else {
      const name = token.match(/^<([a-z_][\w.:-]*)/i)?.[1];
      if (!name || stack.length >= 64) throw new Error('资讯源 XML 不受支持');
      const attrs = new Map();
      for (const [, key, , value] of token.slice(name.length + 1).matchAll(/\s+([a-z_][\w.:-]*)\s*=\s*(["'])([\s\S]*?)\2/gi)) {
        attrs.set(key, decodeEntities(value));
      }
      const child = { name, attrs, children: [] };
      parent.children.push(child);
      if (!token.endsWith('/>')) stack.push(child);
    }
  }
  const roots = document.children.filter(child => typeof child !== 'string');
  if (stack.length !== 1 || roots.length !== 1 || document.children.some(child => typeof child === 'string' && child.trim())) {
    throw new Error('资讯源不是完整的 XML 文档');
  }
  return roots[0];
}

function localName(node) { return node.name?.split(':').at(-1).toLowerCase(); }

function children(node, name) { return node.children.filter(child => localName(child) === name); }

function rawText(node) {
  if (typeof node === 'string') return node;
  if (!node || ['script', 'style'].includes(localName(node))) return '';
  const value = node.children.map(rawText).join('');
  return blockTags.has(localName(node)) ? ` ${value} ` : value;
}

function plainText(node) {
  return decodeEntities(rawText(node)
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<\/?([a-z][\w:-]*)(?:\s+[^<>]*?)?\s*\/?>/gi, (_, tag) => blockTags.has(tag.toLowerCase()) ? ' ' : ''))
    .replace(/\s+/g, ' ').trim();
}

function field(node, name) { return plainText(children(node, name)[0]); }

function webUrl(value, base) {
  if (!value?.trim()) return null;
  try {
    const url = new URL(value.trim(), base);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url : null;
  } catch { return null; }
}

function baseUrl(node, inherited) {
  return webUrl(node.attrs.get('xml:base'), inherited)?.href ?? inherited;
}

function entryUrl(entry, base, atom) {
  const links = children(entry, 'link');
  const entryBase = baseUrl(entry, base);
  for (const link of links) {
    const relation = link.attrs.get('rel');
    if (relation && relation !== 'alternate') continue;
    const value = link.attrs.get('href') ?? (atom ? null : rawText(link));
    const url = webUrl(value, baseUrl(link, entryBase));
    if (url) return url.href;
  }
  return null;
}

function normalizeDate(value) {
  if (isDate(value)) return value;
  const isoTimestamp = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})$/i;
  const rssTimestamp = /^(?:[a-z]{3},? )?\d{1,2} [a-z]{3} \d{4} \d{2}:\d{2}(?::\d{2})? (?:[+-]\d{4}|UT|UTC|GMT|[ECMP][SD]T)$/i;
  if (!isoTimestamp.test(value) && !rssTimestamp.test(value)) return null;
  if (isoTimestamp.test(value) && !isDate(value.slice(0, 10))) return null;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : null;
}

export function parseFeed(xml, feedUrl, { allowUpdated = false } = {}) {
  if (typeof xml !== 'string' || Buffer.byteLength(xml) > maxFeedBytes) throw new Error('资讯源超出大小限制');
  const root = parseXml(xml);
  const type = localName(root);
  if (!['rss', 'rdf', 'feed'].includes(type)) throw new Error('资讯源不是 RSS 或 Atom');
  const atom = type === 'feed';
  const container = type === 'rss' ? children(root, 'channel')[0] : root;
  if (!container) throw new Error('RSS 缺少频道');
  const rootBase = baseUrl(root, feedUrl);
  const inheritedBase = container === root ? rootBase : baseUrl(container, rootBase);
  const results = [];
  for (const entry of children(container, atom ? 'entry' : 'item')) {
    const title = field(entry, 'title');
    const url = entryUrl(entry, inheritedBase, atom);
    const published = field(entry, atom ? 'published' : 'pubdate') || (!atom ? field(entry, 'date') : '');
    const updated = !published && atom && allowUpdated ? field(entry, 'updated') : '';
    const publishedAt = normalizeDate(published || updated);
    if (!title || !url || !publishedAt) continue;
    const announceType = field(entry, 'announce_type');
    const summary = field(entry, 'summary') || field(entry, 'description') || field(entry, 'encoded') || field(entry, 'content');
    results.push({ title, url, publishedAt,
      summary: announceType ? summary.replace(/^arXiv:\S+\s+Announce Type:\s*.+?\s+Abstract:\s*/i, '') : summary,
      ...(updated ? { dateKind: 'updated' } : {}),
      ...(announceType ? { announceType } : {})
    });
  }
  return results;
}

function requireHttps(value, base) {
  const url = webUrl(value, base);
  if (url?.protocol !== 'https:') throw new Error('资讯源必须使用 HTTPS');
  return url.href;
}

export async function readFeed(feedUrl, { fetchImpl = globalThis.fetch, signal = AbortSignal.timeout(8000), allowUpdated = false } = {}) {
  let url = requireHttps(feedUrl);
  for (let attempt = 0; attempt <= 4; attempt++) {
    const response = await fetchImpl(url, {
      signal, redirect: 'manual',
      headers: { Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml' }
    });
    if (redirects.has(response.status)) {
      await response.body?.cancel();
      url = requireHttps(response.headers.get('location'), url);
      continue;
    }
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      throw new Error(`读取资讯源失败（HTTP ${response.status}）`);
    }
    if (Number(response.headers.get('content-length')) > maxFeedBytes) {
      await response.body.cancel();
      throw new Error('资讯源超出大小限制');
    }
    const decoder = new TextDecoder();
    let xml = '';
    let bytes = 0;
    for await (const chunk of response.body) {
      bytes += chunk.byteLength;
      if (bytes > maxFeedBytes) throw new Error('资讯源超出大小限制');
      xml += decoder.decode(chunk, { stream: true });
    }
    return parseFeed(xml + decoder.decode(), requireHttps(response.url || url), { allowUpdated });
  }
  throw new Error('资讯源重定向次数过多');
}
