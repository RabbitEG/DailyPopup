import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildTopics, topicResponse } from '../app/topics.mjs';

const item = (headline, url, topics) => ({
  headline, feed: { topics }, sources: [{ url: 'https://example.org/' + url, title: headline }]
});
const issue = (date, ...items) => ({ date, sections: [{ id: 'papers', title: '论文', items }] });
const day = '2026-12-14';

test('background is dated, linked, and never counted as daily reporting', () => {
  const data = buildTopics([], day);
  assert.equal(data.list.length, 2);
  for (const topic of data.list) {
    assert.deepEqual(topic.counts, [0, 0, 0]);
    assert.ok(topic.entries.every(entry => entry.sources[0].url.startsWith('https://')));
  }
  const archive = buildTopics([issue(day, item('Jev', 'later'))], '2026-09-20');
  assert.equal(topicResponse(archive, 'jev').entries.length, 1);
  assert.equal(topicResponse(archive, 'ai-math'), null);
  assert.equal(topicResponse(archive).list[0].latest.date, '2026-09-15');
});

test('one primary URL per topic, exact calendar windows and no fake trend for partial coverage', () => {
  const dates = Array.from({ length: 14 }, (_, i) => '2026-12-' + String(i + 1).padStart(2,'0'));
  const issues = dates.map(d => issue(d));
  issues[0] = issue(dates[0], item('vLLM', 'a'));
  issues[6] = issue(dates[6], item('vLLM', 'b'));
  issues[7] = issue(dates[7], item('vLLM', 'c'));
  issues[9] = issue(dates[9], item('vLLM', 'd?utm_source=old'));
  issues[13] = issue(day, item('vLLM', 'd'));
  const result = buildTopics(issues, day);
  const inference = topicResponse(result, 'inference');
  assert.deepEqual(inference.counts, [1, 2, 4]);
  assert.deepEqual(inference.changes, [1, 0, null]);
  assert.deepEqual(result.coverage, [1, 7, 14]);
  assert.equal(inference.entries[0].day, day);
  assert.ok(!('entries' in topicResponse(result).list[0]));
});

test('new editorial threads, explicit exclusions and legacy fallback coexist', () => {
  const topic = { id: 'example-model', name: '新模型', stage: '发布', update: '开放试用' };
  const result = buildTopics([issue(day, item('推理引擎', 'x', [topic, topic]), item('智能体', 'y', []),
    item('新定理证明', 'z', [null, { id: '../etc' }]), item('JevBench', 'b'),
    item('GSM8K 跑分', 'math'))], day);
  assert.equal(topicResponse(result, 'example-model').entries.length, 1);
  assert.equal(topicResponse(result, 'example-model').entries[0].update, '开放试用');
  assert.equal(topicResponse(result, 'agents'), null);
  assert.equal(topicResponse(result, 'inference'), null);
  assert.equal(topicResponse(result, 'ai-math').counts[0], 1);
  assert.equal(topicResponse(result, 'jev').counts[0], 1);
});

test('topics leave recommendations when quiet, return on new coverage and retain their archive', () => {
  const issues = [issue('2026-12-02', item('Jev', 'first')), issue(day, item('Jev', 'second'))];
  const state = date => topicResponse(buildTopics(issues, date), 'jev').activity;
  assert.equal(state('2026-12-01'), 'archived'); // only a background reading
  assert.equal(state('2026-12-04'), 'active');
  assert.equal(state('2026-12-05'), 'cooling');
  assert.equal(state('2026-12-08'), 'cooling');
  assert.equal(state('2026-12-09'), 'archived');
  assert.equal(state(day), 'active');
  const past = buildTopics(issues, '2026-12-13');
  assert.equal(topicResponse(past).list.find(t => t.id === 'jev').activity, 'archived');
  assert.ok(topicResponse(past, 'jev').entries.some(e => e.day === '2026-12-02'));
});

test('a halving in weekly coverage cools a topic only when both periods are complete', () => {
  const issues = Array.from({length: 14}, (_, i) => {
    const date = '2026-12-' + String(i + 1).padStart(2, '0');
    return [0,1,2,3,8,12].includes(i) ? issue(date, item('AI 编程', String(i))) : issue(date);
  });
  const activity = data => topicResponse(buildTopics(data, day), 'coding').activity;
  assert.equal(activity(issues), 'cooling');
  assert.equal(activity(issues.filter((_, i) => i !== 5)), 'active');
  issues[3] = issue('2026-12-04');
  assert.equal(activity(issues), 'active');
});

test('a comparison with a related product cannot revive an archived series', () => {
  const copilot = item('Copilot CLI 公测决策模型', 'copilot', [
    { id: 'jev', name: 'Jev', stage: '同类入口公测', update: '只是接口类似。' }
  ]);
  copilot.feed.tags = ['Jev', 'Copilot'];
  const data = buildTopics([issue(day, copilot, item('New typed-decision model', 'other'))], day);
  assert.equal(topicResponse(data, 'jev').activity, 'archived');
  assert.equal(topicResponse(data, 'coding').counts[0], 1);
});
