import assert from 'node:assert/strict';
import test from 'node:test';
import { rankResearch } from '../public/research-metrics.mjs';

function month(month, terms, { cutoff = 0, total = 10000, partial = false } = {}) {
  return { month, partial, total, cutoff, terms: Object.entries(terms) };
}

function snapshot(months) {
  return { schema: 1, terms: { a: 'A', b: 'B' }, domains: [{ id: 'ai', label: 'AI', months }] };
}

function rowsById(result) {
  return Object.fromEntries(result.rows.map(row => [row.id, row]));
}

test('ranks adjacent complete periods by document share and preserves partial chart data', () => {
  const result = rankResearch(snapshot([
    month('2026-02', { a: 900 }, { total: 1000, partial: true }),
    month('2026-01', { a: 110, b: 150, c: 240 }, { total: 20000 }),
    month('2025-12', { a: 100, b: 50, c: 120 })
  ]), 'ai', 1);
  assert.deepEqual(result.baseline, { from: '2025-12-01', to: '2025-12-31', total: 10000, months: ['2025-12'] });
  assert.deepEqual(result.recent, { from: '2026-01-01', to: '2026-01-31', total: 20000, months: ['2026-01'] });
  const rows = rowsById(result);
  assert.equal(rows.a.state, 'falling', 'absolute count grew but its document share fell');
  assert.equal(rows.a.series.at(-1).share, 0.9);
  assert.equal(rows.a.series.at(-1).partial, true);
  assert.equal(rows.a.recentShare, 0.0055);
  assert.equal(rows.b.state, 'emerging');
  assert.equal(rows.b.ratio, 1.5);
  assert.equal(rows.c.state, 'steady');
});

test('does not bridge gaps or interior partial months to build a comparison', () => {
  const months = ['2025-11', '2025-12', '2026-01', '2026-02', '2026-03', '2026-04'];
  const complete = months.map(value => month(value, { a: 50 }));
  const good = rankResearch(snapshot(complete), 'ai', 3);
  assert.deepEqual(good.baseline.months, months.slice(0, 3));
  assert.equal(good.recent.to, '2026-04-30');
  assert.equal(good.rows.length, 1);
  for (const broken of [complete.filter(value => value.month !== '2026-02'),
    complete.map(value => value.month === '2026-02' ? { ...value, partial: true } : value)]) {
    const result = rankResearch(snapshot(broken), 'ai', 3);
    assert.equal(result.baseline.from, null);
    assert.equal(result.recent.to, null);
    assert.deepEqual(result.rows, []);
  }
});

test('one-year and two-year rankings compare equal adjacent periods and exclude the unfinished month', () => {
  const complete = Array.from({ length: 48 }, (_, index) => {
    const date = new Date(Date.UTC(2022, 11 + index, 1)).toISOString().slice(0, 7);
    const count = index < 24 ? 60 : index < 36 ? 90 : 180;
    return month(date, { a: count });
  });
  const data = snapshot([...complete, month('2026-12', { a: 900 }, { partial: true })]);

  const year = rankResearch(data, 'ai', 12);
  assert.deepEqual([year.baseline.from, year.baseline.to, year.recent.from, year.recent.to],
    ['2024-12-01', '2025-11-30', '2025-12-01', '2026-11-30']);
  assert.equal(year.baseline.total, 120000);
  assert.equal(year.recent.total, 120000);
  assert.equal(year.rows[0].baselineCount, 1080);
  assert.equal(year.rows[0].recentCount, 2160);

  const twoYears = rankResearch(data, 'ai', 24);
  assert.deepEqual([twoYears.baseline.from, twoYears.baseline.to, twoYears.recent.from, twoYears.recent.to],
    ['2022-12-01', '2024-11-30', '2024-12-01', '2026-11-30']);
  assert.equal(twoYears.baseline.total, 240000);
  assert.equal(twoYears.recent.total, 240000);
  assert.equal(twoYears.rows[0].baselineCount, 1440);
  assert.equal(twoYears.rows[0].recentCount, 3240);
  assert.equal(twoYears.rows[0].state, 'rising');
  assert.equal(twoYears.rows[0].series.at(-1).count, 900);
  assert.equal(twoYears.rows[0].series.at(-1).partial, true);

  assert.deepEqual(rankResearch(snapshot(complete.slice(1)), 'ai', 24).rows, []);
  assert.deepEqual(rankResearch(snapshot(complete.slice(-23)), 'ai', 12).rows, []);
});

test('keeps exact zero separate from a term hidden by a monthly cutoff', () => {
  const later = month('2026-02', { a: 100, b: 100 });
  const incomplete = rowsById(rankResearch(snapshot([month('2026-01', {}, { cutoff: 90 }), later]), 'ai', 1));
  assert.equal(incomplete.a.baselineCount, null);
  assert.equal(incomplete.a.baselineShare, null);
  assert.equal(incomplete.a.baselineLower, 0);
  assert.equal(incomplete.a.baselineUpper, 90);
  assert.equal(incomplete.a.delta, null);
  assert.equal(incomplete.a.series[0].count, null);
  assert.equal(incomplete.a.series[0].upper, 90);
  assert.equal(incomplete.a.state, 'steady');
  const complete = rowsById(rankResearch(snapshot([month('2026-01', {}), later]), 'ai', 1));
  assert.equal(complete.a.baselineCount, 0);
  assert.equal(complete.a.baselineShare, 0);
  assert.equal(complete.a.series[0].count, 0);
  assert.equal(complete.a.state, 'emerging');
  assert.equal(complete.a.delta, 0.01);
  assert.equal(complete.a.ratio, null);
});

test('low-base trends use the largest possible baseline and repeat-confirmed recent counts', () => {
  const result = rankResearch(snapshot([
    month('2026-01', { ordinary: 100 }, { cutoff: 50 }),
    month('2026-02', { ordinary: 100 }, { cutoff: 50 }),
    month('2026-03', { ordinary: 100 }, { cutoff: 50 }),
    month('2026-04', { persistent: 90, single: 300, uncertain: 60, ordinary: 140 }),
    month('2026-05', { persistent: 90, uncertain: 60, ordinary: 150 }),
    month('2026-06', { persistent: 90, uncertain: 60, ordinary: 160 })
  ]), 'ai', 3);
  const rows = rowsById(result);
  assert.equal(rows.persistent.state, 'emerging');
  assert.equal(rows.persistent.baselineUpper, 150);
  assert.equal(rows.persistent.baselineCount, null);
  assert.equal(rows.persistent.recentCount, 270);
  assert.ok(rows.persistent.deltaLower > 0.0039);
  assert.equal(rows.single.state, 'steady');
  assert.equal(rows.uncertain.state, 'steady');
  assert.equal(rows.ordinary.state, 'rising');
  assert.equal(result.rows[0].id, 'persistent');
});

test('includes exact share thresholds and ranks equal evidence by stable keyword ID', () => {
  const result = rankResearch(snapshot([
    month('2026-01', { b: 32, a: 32, c: 32 }),
    month('2026-02', { b: 42, a: 42, c: 41 })
  ]), 'ai', 1);
  assert.deepEqual(result.rows.map(({ id, state }) => [id, state]), [
    ['a', 'rising'], ['b', 'rising'], ['c', 'steady']
  ]);
});

test('older and partial-month keywords remain searchable without counting as present in the comparison', () => {
  const result = rankResearch(snapshot([
    month('2025-09', { historical: 75 }),
    month('2025-10', {}, { cutoff: 20 }),
    month('2025-11', { active: 55 }, { cutoff: 15 }),
    month('2025-12', { partial: 30 }, { partial: true })
  ]), 'ai', 1);
  const rows = rowsById(result);
  assert.equal(rows.active.windowObserved, true);
  assert.equal(rows.historical.windowObserved, false);
  assert.equal(rows.historical.state, 'steady');
  assert.equal(rows.historical.baselineCount, null);
  assert.equal(rows.historical.recentUpper, 15);
  assert.equal(rows.historical.series[0].count, 75);
  assert.equal(rows.partial.windowObserved, false);
  assert.equal(rows.partial.series.at(-1).count, 30);
});
