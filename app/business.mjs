import { editionPosts } from '../public/feed.mjs';

// Dated background for the archive only. This never changes an issue or its popularity.
const background = [
  {
    date: '2026-12-14', publisher: '雷峰网', status: 'report', tags: ['元材新界', '材料大模型', '融资'],
    headline: '做材料大模型的元材新界，两个月内又融了一轮',
    summary: '据雷峰网报道，鼎晖 VGC 和耀途资本联合领投了这轮种子+融资。公司计划用这笔钱迭代材料模型、开发研发平台，并在工厂试点。',
    caveat: '本轮接近 1 亿元人民币，两轮累计超过 1 亿元。金额来自媒体报道。',
    watch: '从复合材料试点走向量产，先看客户能否公开验证试验次数、良率或研发周期的变化。',
    sources: [['雷峰网 · 元材新界种子+轮融资', 'https://www.leiphone.com/category/industrynews/MF1JsriRmRwVBtm9.html']]
  },
  {
    date: '2026-12-11', publisher: '路透社', status: 'report', tags: ['OpenAI', '上海', '硬件供应链'],
    headline: 'OpenAI 在上海开了家公司，先要解决的是零部件采购',
    summary: '奥链（上海）供应链管理有限公司在 10 月 12 日注册。12 月 11 日，OpenAI 发言人向路透社确认，这家子公司负责支持供应链业务，部分专用零部件需要向中国供应商采购。',
    caveat: '这次回应没有宣布 ChatGPT 在中国大陆开放服务。',
    analysis: '这给 OpenAI 做消费硬件的计划补上了一条采购线索，具体产品和供应商还没披露。',
    watch: '留意供应商公告里有没有明确的零件、订单或交付时间。',
    sources: [
      ['路透社 · OpenAI 发言人回应', 'https://www.investing.com/news/stock-market-news/openai-sets-up-first-mainland-china-subsidiary-5081419'],
      ['上海证券报 · 工商登记和股权信息', 'https://finance.eastmoney.com/a/202612113953915082.html']
    ]
  },
  {
    date: '2026-12-10', publisher: '路透社', status: 'report', tags: ['DeepSeek', 'IPO'],
    headline: '路透称 DeepSeek 考虑在上海上市，2500 亿美元是消息人士提到的目标估值',
    summary: '两位知情人士称，公司争取在 2027 年 2 月初前提交申请。报道刊发时，DeepSeek 没有回应置评请求。',
    caveat: '申报时间和目标估值均未获公司确认，实际发行定价还无从谈起。',
    watch: '下一步看交易所是否披露申请文件，届时才有公开的财务数据可对照。',
    sources: [['路透社 · DeepSeek 上市计划', 'https://www.investing.com/news/stock-market-news/exclusivedeepseek-weighs-250-billion-ipo-valuation-filing-by-early-february-people-say-5078482']]
  },
  {
    date: '2026-12-09', publisher: '三星电子', status: 'confirmed', tags: ['三星', '数据中心', '并购'],
    headline: '三星打算花约 145 亿美元买下一家做数据中心散热的公司',
    summary: '三星已签约收购 Modexus 的全部股权。双方董事会已批准，交易还需要股东和监管机构放行。',
    analysis: '这笔交易透露了三星对 AI 机房的判断。除了供应芯片，它还想接下把机房热量带走的生意。',
    watch: '三星预计 2027 年年中交割，后续看审批结果。',
    sources: [['三星电子 · 收购协议公告', 'https://news.samsung.com/global/samsung-electronics-to-acquire-modexus-solutions-expanding-ai-data-center-cooling-solutions-for-future-growth']]
  }
];

function sourceKey(value) {
  const url = new URL(value);
  for (const name of [...url.searchParams.keys()]) {
    if (/^(utm_|gclid$|fbclid$|trk$)/i.test(name)) url.searchParams.delete(name);
  }
  url.searchParams.sort();
  return url.href;
}

export function businessDigest(issues, day) {
  const within = date => date <= day && Date.parse(day) - Date.parse(date) < 30 * 86400000;
  const posts = [];
  const seen = new Set();
  for (const issue of issues.filter(b => within(b.date)).sort((a,b) => b.date.localeCompare(a.date))) {
    for (const post of editionPosts(issue)) {
      if (post.channel !== 'business') continue;
      const key = sourceKey(post.item.sources[0].url);
      if (seen.has(key)) continue;
      seen.add(key);
      posts.push(post);
    }
  }
  for (const entry of background) {
    if (!within(entry.date) || entry.sources.some(([,url]) => seen.has(sourceKey(url)))) continue;
    const { date, publisher, status, tags, analysis, watch, sources, ...text } = entry;
    const item = {
      ...text, sources: sources.map(([title, url]) => ({ title, url, published_at: date })),
      feed: { publisher, status, tags, channel: 'business', business: { analysis, watch } }
    };
    const [post] = editionPosts({ date, sections: [{ id: 'background', title: '商业补录', items: [item] }] });
    posts.push({ ...post, background: true });
  }
  return { day, posts: posts.sort((a,b) => b.date.localeCompare(a.date)) };
}
