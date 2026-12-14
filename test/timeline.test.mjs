import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { TimelineRepository, validateTimeline } from '../app/timeline.mjs';
import { createApplication } from '../app/server.mjs';
import { root } from '../app/config.mjs';
import { filterTimeline, fieldLabel, timelineFacets, timelineDate } from '../public/timeline-data.mjs';

function fixture(kind = 'models') {
  return {
    schema_version: '1.0', kind, title: '历史精选', as_of: '2025-01-31',
    coverage: { start: '2024-11-17', end: '2025-01-31', scope: '精选非完整目录' },
    notes: ['开放权重不等于完整开源。'],
    months: [
      { month: '2024-11', items: [{
        id: 'preview', date: '2024-11-20', date_precision: 'day', title: '模型预览', summary: '预览版本',
        category: 'research', organization: '组织 A', family: '模型 A', model_name: 'A Preview',
        milestone: 'preview', access: 'proprietary', license: null,
        sources: [{ title: '官方来源', url: 'https://example.com/preview' }]
      }] },
      { month: '2024-12', items: [] },
      { month: '2025-01', items: [
        { id: 'month-only', date: '2025-01', date_precision: 'month', summary: '精确到月的记录', organization: null, family: null, license: null, sources: [{ title: '来源', url: 'https://example.com/month' }] },
        { id: 'weights', date: '2025-01-05', date_precision: 'day', summary: '权重发布', category: 'ecosystem', organization: '组织 A', family: '模型 A', model_name: 'A', milestone: 'weights_release', access: 'open_weights', license: 'Apache-2.0', sources: [{ title: '官方模型卡', url: 'https://example.com/weights' }] }
      ] }
    ]
  };
}

async function config() {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'dailypopup-timeline-test-'));
  const repositoryPath = path.join(directory, 'repo');
  await mkdir(path.join(repositoryPath, 'history'), { recursive: true });
  return { root, host: '127.0.0.1', port: 0, repositoryPath, dataDirectory: path.join(directory, 'state'), gitPath: path.join(directory, 'missing-git.exe'), syncTimeoutMs: 1000 };
}

test('timeline validation supports month precision, empty months, nullable metadata and future fields', () => {
  const data = fixture();
  data.schema_version = '1.4';
  data.future_field = { anything: true };
  data.months[2].items[0].future_field = ['untouched'];
  assert.equal(validateTimeline(data, 'models'), data);
  assert.equal(data.months[1].items.length, 0);
  assert.equal(timelineDate(data.months[2].items[0]), '2025 年 1 月（日期精确到月）');
  assert.equal(timelineDate(data.months[0].items[0]), '2024-11-20');
  assert.equal(fieldLabel('license', null), '未核验');
  assert.equal(fieldLabel('milestone', 'future_release'), 'future_release');
});

test('timeline validation rejects major version changes, mismatched kind/month/precision and unsafe sources', () => {
  const mutations = [
    data => { data.schema_version = '2.0'; },
    data => { data.kind = 'events'; },
    data => { data.months[0].items[0].date = '2024-12-20'; },
    data => { data.months[0].items[0].date_precision = 'month'; },
    data => { data.months[0].items[0].date = '2024-11-31'; },
    data => { data.months[2].items[0].id = 'preview'; },
    data => { data.months[0].items[0].sources[0].url = 'javascript:alert(1)'; }
  ];
  for (const mutate of mutations) {
    const data = fixture(); mutate(data);
    assert.throws(() => validateTimeline(data, 'models'));
  }
});

test('filters preserve empty months without inventing dates and combine period, metadata, search and ordering', () => {
  const data = fixture();
  assert.deepEqual(filterTimeline(data).map(group => group.month), ['2025-01', '2024-12', '2024-11']);
  assert.deepEqual(filterTimeline(data, { order: 'asc' }).map(group => group.month), ['2024-11', '2024-12', '2025-01']);
  assert.equal(filterTimeline(data, { year: '2024' }).length, 2);
  assert.equal(filterTimeline(data, { month: '2024-12' })[0].items.length, 0);
  const filters = { year: '2025', organization: JSON.stringify('组织 A'), family: JSON.stringify('模型 A'), model_name: JSON.stringify('A'), milestone: JSON.stringify('weights_release'), access: JSON.stringify('open_weights'), license: JSON.stringify('Apache-2.0'), query: '模型卡' };
  assert.equal(filterTimeline(data, filters)[0].items[0].id, 'weights');
  assert.equal(filterTimeline(data, { query: '开放权重' })[0].items[0].id, 'weights');
  assert.equal(filterTimeline(data, { query: 'not present' }).length, 0);
  assert.equal(filterTimeline(data, { license: 'null' }).flatMap(group => group.items).length, 2);
  assert.equal(filterTimeline(fixture('events'), { category: JSON.stringify('ecosystem') })[0].items[0].id, 'weights');
  assert.equal(data.months[0].month, '2024-11', 'sorting must not mutate source data');
});

test('filter facets distinguish unknown licenses and retain exact source strings', () => {
  const data = fixture();
  assert.deepEqual(timelineFacets(data, 'license').find(option => option.value === 'null'), { value: 'null', label: '未核验' });
  assert.ok(timelineFacets(data, 'milestone').some(option => option.label === '权重发布'));
  assert.ok(timelineFacets(data, 'model_name').some(option => option.value === JSON.stringify('A Preview')));
});

test('each history snapshot independently falls back to its last valid cache', async () => {
  const settings = await config();
  const eventsFile = path.join(settings.repositoryPath, 'history', 'events.json');
  const modelsFile = path.join(settings.repositoryPath, 'history', 'models.json');
  await writeFile(eventsFile, JSON.stringify(fixture('events')));
  const repository = new TimelineRepository(settings);
  await repository.load();
  assert.equal(repository.snapshot('events').source, 'repository');
  assert.equal(repository.snapshot('models').status, 'unavailable');
  await writeFile(eventsFile, '{bad json');
  await writeFile(modelsFile, JSON.stringify(fixture('models')));
  await repository.load();
  assert.equal(repository.snapshot('events').source, 'cache');
  assert.equal(repository.snapshot('events').dataErrors.length, 1);
  assert.equal(repository.snapshot('models').source, 'repository');
  assert.equal(repository.snapshot('models').dataErrors.length, 0);
  assert.throws(() => repository.snapshot('../../etc'), /类型/);
  const saved = JSON.parse(await readFile(path.join(settings.dataDirectory, 'cache', 'history', 'events.json'), 'utf8'));
  assert.equal(saved.months[0].items[0].id, 'preview');
});

test('history pages and APIs serve both kinds, sync snapshots, and do not consume the daily popup', async t => {
  const settings = await config();
  for (const kind of ['events', 'models']) await writeFile(path.join(settings.repositoryPath, 'history', `${kind}.json`), JSON.stringify(fixture(kind)));
  const app = await createApplication({ ...settings, fallbackEnabled: false });
  const base = await app.listen();
  t.after(() => app.close());
  for (const kind of ['events', 'models']) {
    assert.equal((await fetch(`${base}/history/${kind}`)).status, 200);
    const result = await (await fetch(`${base}/api/timeline?kind=${kind}`)).json();
    assert.equal(result.timeline.kind, kind);
    assert.equal(result.timeline.months.length, 3);
    assert.equal(result.timeline.as_of, '2025-01-31');
    assert.deepEqual(result.dataErrors, []);
  }
  for (const file of ['timeline.js', 'timeline.css', 'timeline-data.mjs', 'axis-chart.mjs', 'axis-layout.mjs', 'axis.css']) assert.equal((await fetch(`${base}/${file}`)).status, 200);
  assert.equal((await fetch(`${base}/api/timeline?kind=invalid`)).status, 400);
  const refresh = await fetch(`${base}/api/refresh`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-DailyPopup-Request': '1' }, body: JSON.stringify({ kind: 'models' })
  });
  const result = await refresh.json();
  assert.equal(result.timeline.kind, 'models');
  assert.equal(result.sync.state, 'offline');
  assert.deepEqual(await app.gate.state(), {});
  assert.equal((await (await fetch(`${base}/api/briefing`)).json()).status, 'unavailable');
});
