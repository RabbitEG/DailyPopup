import { businessHeadline, businessNotes } from './business.mjs';

export const channels = new Map([
  ['business', '商业'], ['product', '产品'], ['open', '开源'], ['community', '圈内'],
  ['research', '研究'], ['industry', '行业']
]);

const statuses = new Map([
  ['confirmed', '已证实'], ['testing', '实测观察'], ['discussion', '讨论'],
  ['report', '媒体报道'], ['rumor', '未证实'], ['preprint', '预印本'], ['correction', '更正']
]);

const sources = new Map([
  ['arxiv.org', 'arXiv'], ['github.com', 'GitHub'], ['huggingface.co', 'Hugging Face'],
  ['deepmind.google', 'Google DeepMind'], ['blog.google', 'Google'],
  ['openai.com', 'OpenAI'], ['anthropic.com', 'Anthropic'], ['ai.meta.com', 'Meta AI'],
  ['cas.cn', '中国科学院'], ['gov.uk', '英国政府'], ['nda.gov.cn', '国家数据局'],
  ['ustc.edu.cn', '中国科学技术大学'], ['ai4metascience.org', 'AI for Meta-Science'],
  ['nature.com', 'Nature'], ['nvidia.com', 'NVIDIA'], ['microsoft.com', 'Microsoft'],
  ['reddit.com', 'Reddit'], ['news.ycombinator.com', 'Hacker News'], ['x.com', 'X']
]);

export function imagePath(value, day) {
  return typeof value === 'string' && value.startsWith('media/' + day + '/')
    && /^media\/\d{4}-\d{2}-\d{2}\/[a-z0-9_-]+\.(?:jpg|png|webp)$/.test(value) ? value : null;
}

function legacyChannel(section, hostname) {
  if (hostname === 'github.com' || hostname === 'huggingface.co') return 'open';
  if (section.id === 'papers' || section.id === 'academia' || hostname === 'deepmind.google') return 'research';
  if (section.id === 'policy') return 'industry';
  return section.id === 'industry' ? 'product' : 'industry';
}

function normalize(item, section, date) {
  const source = item.sources[0];
  const url = new URL(source.url);
  const host = url.hostname.replace(/^www\./, '');
  const feed = item.feed ?? {};
  const commercial = ['industry','policy'].includes(section.id)
    && businessHeadline(item.headline, item.summary?.slice(0, 180));
  const channel = channels.has(feed.channel) ? feed.channel : commercial ? 'business' : legacyChannel(section, host);
  const project = host === 'github.com' && url.pathname.split('/')[2];
  const name = project || [...sources].find(([domain]) => host === domain || host.endsWith('.' + domain))?.[1];
  const publisher = typeof feed.publisher === 'string' && feed.publisher.trim()
    ? feed.publisher.trim() : name ?? host;
  const tags = Array.isArray(feed.tags) ? feed.tags.filter(tag => typeof tag === 'string' && tag.trim()).slice(0, 3)
    : [...new Set(item.headline.match(/KV 缓存|自蒸馏|推理|开源|多模态|智能体|深度学习|神经网络|机器人|[A-Za-z][A-Za-z0-9.+-]{2,}/g))].slice(0, 2);
  const status = statuses.has(feed.status) ? feed.status : host === 'arxiv.org' ? 'preprint' : '';
  const rank = Number.isSafeInteger(feed.rank) && feed.rank > 0 ? feed.rank : null;
  const detail = typeof feed.detail === 'string' ? feed.detail : '';
  const image = imagePath(feed.image?.path, date);
  const key = JSON.stringify([date, section.id, item.id || source.url]);
  return {
    key, date, item, host, publisher, channel, rank, tags, detail, status,
    statusLabel: statuses.get(status), section: section.title,
    image: image && typeof feed.image.alt === 'string' ? { path: image, alt: feed.image.alt } : null
  };
}

function newest(a, b) {
  return (b.item.event_date ?? '').localeCompare(a.item.event_date ?? '');
}

export function editionPosts(briefing) {
  if (!briefing) return [];
  const posts = briefing.sections.flatMap(section => section.items.map(item => normalize(item, section, briefing.date)));
  // Older issues group by desk. Interleave desks so the opening screen has more than one source.
  if (!posts.some(post => post.rank)) {
    const groups = new Map([...channels.keys()].map(channel => [channel, []]));
    for (const post of posts) groups.get(post.channel).push(post);
    const mixed = [];
    for (let i = 0; mixed.length < posts.length; i++) {
      for (const group of groups.values()) if (group[i]) mixed.push(group[i]);
    }
    return mixed;
  }
  return posts.sort((a, b) => (a.rank ?? Infinity) - (b.rank ?? Infinity));
}

export function filterPosts(posts, tab, query) {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matches = posts.filter(post => {
    if (channels.has(tab) && tab !== post.channel) return false;
    if (!words.length) return true;
    const { item } = post;
    const original = item.translation?.original;
    const { analysis, watch } = businessNotes(item);
    const text = [analysis, watch, channels.get(post.channel), post.publisher, post.host, post.section, post.detail, ...post.tags, post.statusLabel,
      item.headline, item.summary, item.why_it_matters, item.caveat, original?.headline, original?.summary,
      ...item.sources.map(source => source.title)].join(' ').toLowerCase();
    return words.every(word => text.includes(word));
  });
  return tab === 'latest' ? matches.sort(newest) : matches;
}
