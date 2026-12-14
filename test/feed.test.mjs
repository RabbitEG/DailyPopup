import test from 'node:test';
import assert from 'node:assert/strict';
import { editionPosts, filterPosts, imagePath } from '../public/feed.mjs';
import { validateBriefing } from '../app/briefing.mjs';

function issue() {
  const date = '2026-12-14';
  const time = date + 'T06:00:00+08:00';
  const article = (id, day, host) => ({
    id, headline: id, summary: '', why_it_matters: '', event_date: day,
    sources: [{ title: '公开来源', url: 'https://' + host + '/' + id }]
  });
  const paper = article('paper', '2026-12-12', 'arxiv.org');
  const update = article('update', date, 'github.com');
  return {
    schema_version: '1.0', date, generated_at: time, timezone: 'Asia/Shanghai', title: 'AI 动态',
    coverage: { start: null, end: time, note: '' },
    sections: [
      { id: 'papers', title: '论文', items: [paper] },
      { id: 'industry', title: '行业', items: [update] }
    ]
  };
}

test('editorial order crosses desks, date order is independent, and technical notes are searchable', () => {
  const data = issue();
  data.sections[0].items[0].feed = {
    rank: 2, channel: 'research', status: 'preprint', publisher: 'arXiv', tags: ['推理']
  };
  data.sections[1].items[0].feed = {
    rank: 1, channel: 'community', status: 'rumor', publisher: '项目作者', detail: 'MLX backend', tags: ['kv cache']
  };
  data.sections[1].items[0].caveat = '仅有个人报告。';
  data.sections[1].items[0].event_date = '2026-12-11';
  const posts = editionPosts(validateBriefing(data));
  assert.deepEqual(posts.map(post => post.item.id), ['update', 'paper']);
  assert.deepEqual(filterPosts(posts, 'latest', '').map(post => post.item.id), ['paper', 'update']);
  assert.equal(posts[0].statusLabel, '未证实');
  assert.deepEqual(filterPosts(posts, 'community', '项目 mlx KV'), [posts[0]]);
  assert.deepEqual(filterPosts(posts, 'research', 'mlx'), []);
});

test('legacy and local editions preserve translations and interleave sources without losing entries', () => {
  const data = issue();
  const update = data.sections[1].items[0];
  update.translation = { original: { headline: 'Original English title' } };
  const posts = editionPosts(validateBriefing(data));
  assert.deepEqual(posts.map(post => post.channel), ['open', 'research']);
  assert.deepEqual(filterPosts(posts, 'all', 'English'), [posts[0]]);
  assert.deepEqual(editionPosts(null), []);
});

test('an image must be a supported file in the edition media directory', () => {
  const day = '2026-12-14';
  const file = 'media/' + day + '/sample_1.webp';
  assert.equal(imagePath(file, day), file);
  for (const invalid of ['https://example.org/a.jpg', 'media/2026-12-13/a.jpg', file + '/a.png',
    'media/' + day + '/../a.png', 'media/' + day + '/file.svg', 'media/' + day + '/file%2fsecret.png']) {
    assert.equal(imagePath(invalid, day), null);
  }
});
