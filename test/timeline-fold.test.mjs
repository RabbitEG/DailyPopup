import test from 'node:test';
import assert from 'node:assert/strict';
import { modelDetailIds, foldModelTimeline, filterTimeline } from '../public/timeline-data.mjs';

function model(id, organization, model_name, date, milestone = 'api_release') {
  return { id, organization, model_name, date, milestone, date_precision: 'day', summary: model_name,
    sources: [{ title: 'Official release', url: `https://example.com/${id}` }] };
}

const items = [
  model('preview', 'Google', 'Gemini 2.5 Pro Experimental', '2025-03-25', 'preview'),
  model('flash-preview', 'Google', 'Gemini 2.5 Flash Preview', '2025-04-17', 'preview'),
  model('stable', 'Google', 'Gemini 2.5 Pro / Flash', '2025-06-17'),
  model('lite', 'Google', 'Gemini 2.5 Flash-Lite', '2025-07-22'),
  model('product', 'OpenAI', 'GPT-5.5', '2026-04-23', 'product_release'),
  model('api', 'OpenAI', 'GPT-5.5 / Pro', '2026-04-24'),
  model('small', 'OpenAI', 'GPT-5.4 mini / nano', '2026-03-17'),
  model('sol', 'OpenAI', 'GPT-6.1 Sol', '2026-09-29'),
  model('terra', 'OpenAI', 'GPT-6.1 Terra', '2026-10-26'),
  model('preview-only', 'Alibaba Qwen', 'Qwen3.6-Max-Preview', '2026-04-18', 'preview'),
  model('new', 'New company', 'Brand New Model', '2026-11-17')
];

test('default view folds variants and duplicate stages without losing distinct primary releases', () => {
  const original = structuredClone(items);
  const fold = foldModelTimeline(items);
  assert.deepEqual(new Set(fold.items.map(item => item.id)), new Set(['stable', 'product', 'sol', 'terra', 'preview-only', 'new']));
  assert.equal(fold.hidden, 5);
  assert.equal(fold.details, 5);
  assert.deepEqual(items, original, 'source dates, stages, sources and order remain untouched');
  assert.equal(modelDetailIds([...items].reverse()).size, fold.details);
  const mixedBundle = model('mixed', 'Google', 'Gemini 3.6 Flash / 3.5 Flash-Lite', '2026-07-21');
  assert.deepEqual(foldModelTimeline([mixedBundle]).items, [mixedBundle]);
});

test('companies expand independently and expanding all restores every original record in order', () => {
  const expanded = new Set(['OpenAI']);
  const fold = foldModelTimeline(items, { expanded });
  assert.equal(fold.items.length, 8);
  assert.equal(fold.companies.find(company => company.key === 'OpenAI').hidden, 0);
  assert.equal(fold.companies.find(company => company.key === 'Google').hidden, 3);
  assert.deepEqual([...expanded], ['OpenAI']);
  const all = foldModelTimeline(items, { expanded: new Set(items.map(item => item.organization)) });
  assert.deepEqual(all.items, items);
  assert.equal(all.hidden, 0);
  expanded.clear();
  assert.equal(foldModelTimeline(items, { expanded }).hidden, 5);
});

test('search and specific filters reveal folded matches and clearing them restores the prior view', () => {
  const timeline = { kind: 'models', months: [{ month: '2026-03', items: [items.find(item => item.id === 'small')] }] };
  const detailIds = modelDetailIds(items);
  const expanded = new Set(['Google']);
  const filters = { query: 'nano' };
  const matches = filterTimeline(timeline, filters).flatMap(group => group.items);
  assert.deepEqual(foldModelTimeline(matches, { detailIds, expanded, filters }).items, matches);
  for (const key of ['model_name', 'family', 'milestone', 'access', 'license']) {
    assert.equal(foldModelTimeline(matches, { detailIds, filters: { [key]: '"value"' } }).hidden, 0);
  }
  const reset = foldModelTimeline(items, { detailIds, expanded });
  assert.equal(reset.companies.find(company => company.key === 'Google').hidden, 0);
  assert.equal(reset.companies.find(company => company.key === 'OpenAI').hidden, 2);
});

test('a period containing only folded updates still exposes its companies and expansion counts', () => {
  const detailIds = modelDetailIds(items);
  const matches = items.filter(item => item.id === 'api');
  const filters = { year: '2026', month: '2026-04', organization: '"OpenAI"' };
  const fold = foldModelTimeline(matches, { detailIds, filters });
  assert.equal(fold.items.length, 0);
  assert.equal(fold.hidden, 1);
  assert.equal(fold.companies[0].key, 'OpenAI');
  assert.equal(fold.companies[0].details, 1);
  assert.deepEqual(foldModelTimeline(matches, { detailIds, filters, expanded: new Set(['OpenAI']) }).items, matches);
});

test('Moonshot and Hunyuan retain main generations while folding variants and repeat stages', () => {
  const releases = [
    model('k2', 'Moonshot AI', 'Kimi K2', '2025-07-11', 'weights_release'),
    model('k2-turbo', 'Moonshot AI', 'Kimi K2 Turbo', '2025-08-01'),
    model('k2-snapshot', 'Moonshot AI', 'Kimi-K2-Instruct-0905', '2025-09-05', 'weights_release'),
    model('k2-thinking', 'Moonshot AI', 'Kimi K2 Thinking', '2025-11-06', 'weights_release'),
    model('k31', 'Moonshot AI', 'Kimi K3.1 Pro / Highspeed', '2026-10-23', 'product_release'),
    { ...model('k31-weights', 'Moonshot AI', 'Kimi K3.1 Pro', '2026-11', 'weights_release'), date_precision: 'month' },
    model('t1', 'Tencent HY', 'Hunyuan-T1', '2025-03-21'),
    model('dense', 'Tencent HY', 'Hunyuan Dense 0.5B / 1.8B / 4B / 7B', '2025-07-30', 'weights_release'),
    model('hy2-think', 'Tencent HY', 'HY 2.0 Think', '2025-11-09'),
    model('hy2-instruct', 'Tencent HY', 'HY 2.0 Instruct', '2025-11-11'),
    model('hy3-preview', 'Tencent HY', 'HY3 Preview', '2026-04-23', 'preview'),
    model('hy3', 'Tencent HY', 'HY3', '2026-07-06', 'weights_release')
  ];
  const folded = foldModelTimeline(releases);
  assert.deepEqual(folded.items.map(item => item.id), ['k2', 'k2-thinking', 'k31', 't1', 'hy2-think', 'hy2-instruct', 'hy3']);
  assert.equal(folded.companies.find(company => company.key === 'Moonshot AI').hidden, 3);
  assert.equal(folded.companies.find(company => company.key === 'Tencent HY').hidden, 2);
  assert.deepEqual(foldModelTimeline(releases, { expanded: new Set(['Moonshot AI', 'Tencent HY']) }).items, releases);
});

test('Chinese and English company aliases find and reveal the complete matching company', () => {
  const releases = [
    model('moonshot', 'Moonshot AI', 'Kimi-K2-Instruct-0905', '2025-09-05', 'weights_release'),
    model('hunyuan', 'Tencent HY', 'Hunyuan-T1-Vision-20250916', '2025-09-16'),
    model('unrelated', 'OpenAI', 'GPT-5', '2025-08-07')
  ];
  const timeline = { kind: 'models', months: [{ month: '2025-09', items: releases }] };
  const detailIds = modelDetailIds(releases);
  for (const [id, names] of [['moonshot', ['Moonshot', '月之暗面', 'Kimi']], ['hunyuan', ['Tencent', '腾讯', '腾讯混元', '混元', 'Hunyuan', 'HY']]]) {
    for (const query of names) {
      const filters = { query };
      const matches = filterTimeline(timeline, filters).flatMap(group => group.items);
      assert.deepEqual(matches.map(item => item.id), [id], query);
      assert.deepEqual(foldModelTimeline(matches, { detailIds, filters }).items, matches);
    }
  }
});
