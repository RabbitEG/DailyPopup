import { test } from 'node:test';
import assert from 'node:assert/strict';
import { businessHeadline, businessNotes } from '../public/business.mjs';
import { editionPosts, filterPosts } from '../public/feed.mjs';
import { businessDigest } from '../app/business.mjs';
import { generateFallback } from '../app/fallback.mjs';
import { buildTopics, topicResponse } from '../app/topics.mjs';
import { validateBriefing } from '../app/briefing.mjs';

const day = '2026-12-14';
const issue = (date, ...items) => ({ date, sections: [{ id: 'industry', title: '行业', items }] });
const item = (headline, path, feed) => ({
  headline, feed, summary: '', sources: [{ title: '原文', url: 'https://example.org/' + path }]
});

test('commercial signals require an event and industry context, skipping stock tickers', () => {
  for (const title of ['OpenAI 在上海注册了一家公司', '深度学习芯片公司完成并购', 'AI startup raises $15M',
    'Anthropic reports revenue growth', 'GPU startup secures funding']) assert.ok(businessHeadline(title), title);
  for (const title of ['英伟达股价上涨，市场期待营收创新高', '非科技企业完成并购', 'OpenAI 发布新模型',
    'OpenAI price target raised on revenue outlook']) assert.ok(!businessHeadline(title), title);
  assert.ok(businessHeadline('初创公司融资', '研发大模型'));
});

test('ranked posts remain in the main feed and searchable by analysis and next steps', () => {
  const first = item('合作计划', 'a', { rank: 1, channel: 'business', status: 'report',
    business: { analysis: '采购周期', watch: '交付时间' } });
  const second = item('OpenAI 收购', 'b', { rank: 2, channel: 'community' });
  const posts = editionPosts(issue(day, second, first));
  assert.deepEqual(posts.map(p => p.channel), ['business', 'community']);
  assert.deepEqual(filterPosts(posts, 'business', '采购 交付'), [posts[0]]);
  assert.deepEqual(businessNotes({feed:{business:{analysis:42}}}), {analysis:'', watch:''});
});

test('archive is bounded by 30 reading days, deduplicates and excludes future news', () => {
  const data = [
    issue('2026-11-14', item('OpenAI 融资', 'too-old')),
    issue('2026-11-15', item('AI 公司收购', 'included')),
    issue('2026-12-13', item('OpenAI 融资', 'same?utm_source=old')),
    issue(day, item('OpenAI 融资新消息', 'same')),
    issue('2026-12-15', item('OpenAI 融资', 'future'))
  ];
  const posts = businessDigest(data, day).posts;
  assert.deepEqual(posts.filter(p=>!p.background).map(p=>p.date), [day, '2026-11-15']);
  const shanghai = posts.find(p=>p.item.headline.includes('上海开'));
  assert.equal(shanghai.date, '2026-12-11');
  assert.equal(shanghai.item.sources.length, 2);
  assert.ok(businessDigest([], '2026-12-10').posts.every(p=>p.date <= '2026-12-10'));
  assert.ok(!businessDigest([], '2027-01-15').posts.length);
  assert.equal(businessDigest([issue(day, shanghai.item)], day).posts.filter(p=>p.item.headline.includes('上海开')).length, 1);
  assert.equal(topicResponse(buildTopics(data, day), 'ai-capital').counts[0], 1);
});

test('local commercial subscriptions skip routine headlines, cap three across sources and preserve regular updates', async () => {
  const sources = ['A','B','C'].map(name=>({name,url:name,section:'industry',businessOnly:true,limit:2}));
  sources.push({name:'Vendor',url:'V',section:'industry',limit:1});
  const entry = (title, path) => ({ title, url:'https://example.org/'+path, summary:'', publishedAt: day+'T02:00:00Z' });
  const read = async name=> name==='V' ? [entry('发布新版本','v')] : [
    entry('今日股价上涨',name+'news'),entry('OpenAI 新一轮融资','repeat'+name),
    entry('AI芯片企业收购 '+name,name+'deal')
  ];
  const result = validateBriefing(await generateFallback({day,now:new Date(day+'T04:00:00Z'),priorBriefings:[]},{read,sources}));
  const posts = editionPosts(result);
  assert.equal(posts.length,4);
  assert.equal(posts.filter(p=>p.channel==='business').length,3);
  assert.equal(posts.filter(p=>p.item.headline.includes('新一轮')).length,1);
  assert.ok(posts.some(p=>p.item.headline==='发布新版本'));
});
