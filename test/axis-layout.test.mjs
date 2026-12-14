import test from 'node:test';
import assert from 'node:assert/strict';
import { AXIS_PADDING, MIN_LABEL_FONT_SIZE, MAX_LABEL_FONT_SIZE, axisFontSize, axisMetadata, calendarDay, dayLabel, itemInterval, timelineRange, timelineGroups, fitScale, zoomScroll, layoutAxis, axisTicks } from '../public/axis-layout.mjs';

function record(id, organization, date, model_name = id) {
  return { id, organization, date, date_precision: date.length === 7 ? 'month' : 'day', model_name };
}

function snapshot(items) {
  return { kind: 'models', coverage: { start: '2024-11-17', end: '2026-11-17' }, months: [{ month: '2025-01', items }] };
}

function chart(items, scale = 4, data = snapshot(items)) {
  return layoutAxis({ items, kind: data.kind, groups: timelineGroups(data, items), range: timelineRange(data), scale });
}

function overlaps(a, b) {
  return a.left < b.left + b.width && a.left + a.width > b.left && a.top < b.top + b.height && a.top + a.height > b.top;
}

test('zoomed labels contain all rendered glyphs even when minimum font settings enlarge SVG text', () => {
  const items = [
    record('english', 'OpenAI', '2025-01-01', 'GPT-6.1 Sol / Terra / Luna with extended preview context'),
    record('chinese', 'Moonshot AI', '2025-01-06', '月之暗面模型名称和额外说明需要完整换行显示'),
    record('month', 'Tencent HY', '2025-01', 'HY Vision 1.5 Instruct')
  ].map(item => ({ ...item, milestone: '权重发布及额外的发布阶段说明' }));
  // Simulate the SVG font being larger than the requested CSS font, including
  // a negative left bearing and descenders below the alphabetic baseline.
  const metrics = (text, size, role = 'name') => {
    const actualSize = Math.max(20, size);
    const advance = [...text].reduce((sum, char) => sum + (char.charCodeAt(0) > 255 ? 1 : 0.68) * actualSize, 0);
    return { width: advance + 5, offsetX: 3, ascent: actualSize * 0.95,
      descent: actualSize * (role === 'meta' ? 0.45 : 0.35) };
  };
  const measure = (text, size, role) => metrics(text, size, role).width;
  const data = snapshot(items);
  const range = timelineRange(data);
  for (const scale of [40, 16, 8, 4, 2, 1, 0.5]) {
    const result = layoutAxis({ items, kind: 'models', groups: timelineGroups(data), range, scale, measure, metrics,
      viewport: { left: Math.max(0, AXIS_PADDING + (calendarDay('2025-01-01') - range.start) * scale - 200), width: 1200, height: 1600 } });
    assert.equal(result.nodes.length, items.length);
    for (const node of result.nodes) {
      assert.equal(node.lines.join('').replace(/\s/g, ''), node.item.model_name.replace(/\s/g, ''));
      const metaRows = node.rows.filter(row => row.role === 'meta');
      assert.equal(metaRows.map(row => row.text).join('').replace(/\s/g, ''), result.typography.showMeta ? axisMetadata(node.item, 'models').replace(/\s/g, '') : '');
      let bottom = 0;
      for (const row of node.rows) {
        const bounds = metrics(row.text, row.role === 'name' ? result.typography.fontSize : result.typography.metaSize, row.role);
        assert.ok(row.x - bounds.offsetX >= result.typography.paddingX);
        assert.ok(row.x - bounds.offsetX + bounds.width <= node.width - result.typography.paddingX);
        assert.ok(row.y - bounds.ascent >= bottom, 'glyph rows must not overlap vertically');
        assert.ok(row.y + bounds.descent <= node.height - result.typography.paddingY);
        bottom = row.y + bounds.descent;
      }
    }
  }
});

test('one shared axis uses proportional calendar dates across company rows', () => {
  const items = [record('a', 'OpenAI', '2025-01-01'), record('b', 'DeepSeek', '2025-01-01'), record('c', 'OpenAI', '2025-01-11')];
  const { nodes, axisY } = chart(items);
  const [a, b, c] = items.map(item => nodes.find(node => node.item.id === item.id));
  assert.equal(a.x, b.x, 'same date has the same horizontal coordinate for every company');
  assert.equal(c.x - a.x, 10 * 4);
  assert.ok(nodes.every(node => node.axisY === axisY));
  assert.ok(a.top + a.height < axisY);
  assert.ok(b.top > axisY);
  assert.notEqual(a.color, b.color);
});

test('crowded labels are readable, do not overlap, and remain attached to their real dates', () => {
  const items = Array.from({ length: 12 }, (_, index) => record(`id-${index}`, index % 3 ? 'OpenAI' : 'Anthropic', `2025-01-${String(1 + index % 3).padStart(2, '0')}`, index % 2 ? 'A very long model name with preview and additional context' : '一段需要完整显示而不截断的模型发布名称'));
  for (const scale of [0.5, 4, 40]) {
    const result = chart(items, scale);
    for (const node of result.nodes) {
      assert.equal(node.lines.join('').replace(/\s/g, ''), node.item.model_name.replace(/\s/g, ''));
      assert.equal(node.x, AXIS_PADDING + (calendarDay(node.item.date) - timelineRange(snapshot(items)).start) * scale);
      assert.ok(node.left >= 0 && node.left + node.width <= result.width);
      assert.ok(node.top >= 0 && node.top + node.height <= result.height);
    }
    for (let a = 0; a < result.nodes.length; a++) {
      for (let b = a + 1; b < result.nodes.length; b++) assert.equal(overlaps(result.nodes[a], result.nodes[b]), false);
    }
  }
});

test('filtering preserves company color and side while reducing visible rows', () => {
  const items = [record('a', 'OpenAI', '2025-01-01'), record('b', 'DeepSeek', '2025-01-03'), record('c', 'Anthropic', '2025-01-05')];
  const data = snapshot(items);
  const all = chart(items, 4, data);
  const filtered = chart([items[1]], 4, data);
  assert.equal(filtered.bands.length, 1);
  assert.equal(filtered.bands[0].key, 'DeepSeek');
  assert.equal(filtered.bands[0].color, all.bands.find(band => band.key === 'DeepSeek').color);
  assert.equal(filtered.bands[0].side, 'below');
  assert.ok(filtered.nodes[0].top > filtered.axisY);
});

test('domestic and foreign companies occupy opposite sides regardless of which companies are present', () => {
  const domestic = ['DeepSeek', 'Alibaba Qwen', 'Z.ai', 'Moonshot AI', 'Tencent HY'];
  const foreign = ['OpenAI', 'Anthropic', 'Google', 'Meta'];
  const items = [...domestic, ...foreign].map((company, index) => record(String(index), company, '2025-01-01'));
  const all = chart(items);
  for (const item of items) {
    const band = all.bands.find(band => band.key === item.organization);
    const node = all.nodes.find(node => node.item.id === item.id);
    const isDomestic = domestic.includes(item.organization);
    assert.equal(band.side, isDomestic ? 'below' : 'above');
    assert.equal(band.region, isDomestic ? 'domestic' : 'foreign');
    assert.ok(isDomestic ? node.top > all.axisY : node.top + node.height < all.axisY);
    assert.equal(chart([item]).bands[0].side, band.side, 'a company keeps its side even in a single-company source');
  }
  assert.equal(new Set(all.nodes.map(node => node.axisY)).size, 1);
  assert.equal(new Set(all.bands.map(band => band.color)).size, domestic.length + foreign.length);
});

test('each side places companies with more visible releases closer to the shared axis', () => {
  const counts = [['OpenAI', 2], ['Google', 5], ['Anthropic', 3], ['DeepSeek', 4], ['Alibaba Qwen', 6], ['Z.ai', 1]];
  const items = counts.flatMap(([company, count]) => Array.from({ length: count }, (_, index) => record(`${company}-${index}`, company, `2025-01-${String(index + 1).padStart(2, '0')}`)));
  const data = snapshot(items);
  const distance = (band, axisY) => band.side === 'above' ? axisY - band.y - band.height : band.y - axisY;
  for (const scale of [0.5, 4, 40]) {
    const layout = chart(items, scale, data);
    for (const side of ['above', 'below']) {
      const bands = layout.bands.filter(band => band.side === side);
      for (let index = 1; index < bands.length; index++) {
        assert.ok(bands[index - 1].entries.length > bands[index].entries.length);
        assert.ok(distance(bands[index - 1], layout.axisY) < distance(bands[index], layout.axisY));
      }
    }
    for (let a = 0; a < layout.nodes.length; a++) {
      for (let b = a + 1; b < layout.nodes.length; b++) assert.equal(overlaps(layout.nodes[a], layout.nodes[b]), false);
    }
  }
  const filteredItems = items.filter(item => !['Google', 'Alibaba Qwen'].includes(item.organization) || item.id.endsWith('-0'));
  const filtered = chart(filteredItems, 4, data);
  assert.deepEqual(filtered.bands.filter(band => band.side === 'above').map(band => band.key), ['Anthropic', 'OpenAI', 'Google']);
  assert.equal(filtered.bands.find(band => band.side === 'below').key, 'DeepSeek');
  for (const band of filtered.bands) assert.equal(band.count, filteredItems.filter(item => item.organization === band.key).length);
  assert.deepEqual(timelineGroups(data, [...filteredItems].reverse()), timelineGroups(data, filteredItems), 'ties are independent of incoming item order');
});

test('new companies remain visible and explicitly unclassified at the outer edge', () => {
  const items = [record('known', 'OpenAI', '2025-01-01'), ...Array.from({ length: 3 }, (_, index) => record(`unknown-${index}`, 'New company', '2025-01-01'))];
  const layout = chart(items);
  const unknown = layout.bands.find(band => band.key === 'New company');
  const known = layout.bands.find(band => band.key === 'OpenAI');
  assert.equal(unknown.region, 'unknown');
  assert.ok(unknown.y + unknown.height <= known.y);
  assert.equal(layout.nodes.length, items.length);
});

test('month precision retains the whole month, including leap days and clipped coverage', () => {
  const leap = record('leap', 'OpenAI', '2024-02');
  const interval = itemInterval(leap);
  assert.equal(interval.end - interval.start, 29);
  assert.equal(dayLabel(interval.start), '2024-02-01');
  assert.equal(dayLabel(interval.end), '2024-03-01');
  const data = snapshot([leap]);
  data.coverage = { start: '2024-02-17', end: '2024-02-29' };
  const node = chart([leap], 4, data).nodes[0];
  assert.deepEqual(node.interval, interval, 'full source uncertainty is not replaced with a fabricated release date');
  assert.equal(node.position, (calendarDay('2024-02-17') + calendarDay('2024-03-01')) / 2);
  assert.equal(node.item.date, '2024-02');
});

test('year and month views intersect coverage, and fit scale fits the complete range', () => {
  const data = snapshot([]);
  const year = timelineRange(data, { year: '2024' });
  assert.deepEqual([dayLabel(year.start), dayLabel(year.end)], ['2024-11-17', '2025-01-01']);
  const month = timelineRange(data, { month: '2026-11' });
  assert.deepEqual([dayLabel(month.start), dayLabel(month.end)], ['2026-11-01', '2026-11-18']);
  const range = timelineRange(data);
  for (const viewport of [600, 1000, 1800]) {
    const scale = fitScale(range, viewport);
    assert.ok(Math.abs(AXIS_PADDING * 2 + (range.end - range.start) * scale - viewport) < 1e-9);
  }
});

test('zoom keeps the date under the mouse or center stationary', () => {
  for (const [oldScale, nextScale] of [[4, 8], [8, 1.2], [1.2, 40]]) {
    for (const anchor of [0, 350, 900]) {
      const left = 1200;
      const nextLeft = zoomScroll(oldScale, nextScale, left, anchor);
      assert.ok(Math.abs((left + anchor - AXIS_PADDING) / oldScale - (nextLeft + anchor - AXIS_PADDING) / nextScale) < 1e-10);
    }
  }
});

test('calendar ticks remain chronological and bounded through leap days and year rollover', () => {
  const range = { start: calendarDay('2023-12-20'), end: calendarDay('2024-03-01') };
  const ticks = axisTicks(range, 20);
  assert.ok(ticks.every((tick, index) => tick.day >= range.start && tick.day < range.end && (!index || tick.day > ticks[index - 1].day)));
  assert.ok(ticks.some(tick => dayLabel(tick.day) === '2024-01-01' && tick.major && tick.label === '2024.01'));
  assert.ok(ticks.some(tick => dayLabel(tick.day) === '2024-02-22'));
  assert.equal(calendarDay('2024-03-01') - calendarDay('2024-02-28'), 2);
});

test('event categories use the same axis and tolerate unknown or missing categories', () => {
  const items = [
    { ...record('a', null, '2025-01-01'), category: 'research', title: 'Research event' },
    { ...record('b', null, '2025-01-01'), category: 'future-category', title: 'Future event' },
    { ...record('c', null, '2025-01-02'), category: null, title: 'Uncategorized event' }
  ];
  const data = { ...snapshot(items), kind: 'events' };
  const result = chart(items, 4, data);
  assert.equal(result.nodes.length, items.length);
  assert.equal(result.bands.length, 3);
  assert.equal(new Set(result.nodes.map(node => node.axisY)).size, 1);
  assert.ok(result.bands.every(band => /^#[\da-f]{6}$/i.test(band.color)));
});

test('offscreen releases allocate no lanes or company rows in the current viewport', () => {
  const older = Array.from({ length: 40 }, (_, index) => record(`old-${index}`, index % 2 ? 'OpenAI' : 'Meta', '2025-01-01'));
  const recent = [record('now', 'OpenAI', '2026-10-01'), record('domestic', 'DeepSeek', '2026-10-02')];
  const items = [...older, ...recent];
  const data = snapshot(items);
  const range = timelineRange(data);
  const scale = 8;
  const left = AXIS_PADDING + (calendarDay('2026-10-01') - range.start) * scale - 200;
  const viewport = { left, width: 600, height: 560 };
  const options = { kind: 'models', groups: timelineGroups(data), range, scale, viewport };
  const all = layoutAxis({ ...options, items });
  const onlyVisible = layoutAxis({ ...options, items: recent });
  assert.deepEqual(all.nodes.map(node => node.item.id), onlyVisible.nodes.map(node => node.item.id));
  assert.deepEqual(all.bands.map(band => [band.key, band.height, band.lanes.length]), onlyVisible.bands.map(band => [band.key, band.height, band.lanes.length]));
  assert.equal(all.height, viewport.height);
  assert.equal(all.bands.some(band => band.key === 'Meta'), false);
  assert.equal(all.typography.fontSize, onlyVisible.typography.fontSize);
  const earlier = layoutAxis({ ...options, items, viewport: { ...viewport, left: AXIS_PADDING + (calendarDay('2025-01-01') - range.start) * scale - 200 } });
  assert.equal(earlier.nodes.flatMap(node => node.items).length, older.length, 'panning brings the old releases back without deleting source data');
  assert.ok(earlier.nodes.every(node => node.item.id.startsWith('old-')));
});

test('zoom changes readable label size and dense views group releases within a fixed height', () => {
  const items = [record('a', 'OpenAI', '2025-01-01', 'GPT-6.1 Sol')];
  const data = snapshot(items);
  const range = timelineRange(data);
  const sizes = [1, 4, 40].map(scale => {
    const x = AXIS_PADDING + (calendarDay(items[0].date) - range.start) * scale;
    const layout = layoutAxis({ items, kind: data.kind, groups: timelineGroups(data), range, scale,
      viewport: { left: x - 200, width: 600, height: 560 } });
    assert.equal(layout.height, 560);
    assert.equal(layout.typography.fontSize, axisFontSize(scale));
    assert.equal(layout.nodes[0].lines.join(''), items[0].model_name);
    return layout.typography.fontSize;
  });
  assert.ok(sizes[0] < sizes[1] && sizes[1] < sizes[2]);
  assert.equal(sizes[0], MIN_LABEL_FONT_SIZE);
  assert.equal(sizes[2], MAX_LABEL_FONT_SIZE);
  const dense = Array.from({ length: 30 }, (_, index) => record(`dense-${index}`, 'OpenAI', '2025-01-01', 'A full model name with extra context'));
  const layout = layoutAxis({ items: dense, kind: data.kind, groups: timelineGroups(snapshot(dense)), range, scale: 40,
    viewport: { left: AXIS_PADDING + (calendarDay('2025-01-01') - range.start) * 40 - 200, width: 600, height: 500 } });
  assert.equal(layout.typography.fontSize, MIN_LABEL_FONT_SIZE);
  assert.equal(layout.height, 500, 'dense records never introduce vertical scrolling');
  assert.ok(layout.contentHeight <= 500);
  assert.ok(layout.nodes.some(node => node.cluster));
  assert.deepEqual(layout.nodes.flatMap(node => node.items.map(item => item.id)).sort(), dense.map(item => item.id).sort());
  for (const node of layout.nodes) assert.ok(node.top >= 0 && node.top + node.height <= 500);
  for (let a = 0; a < layout.nodes.length; a++) {
    for (let b = a + 1; b < layout.nodes.length; b++) assert.equal(overlaps(layout.nodes[a], layout.nodes[b]), false);
  }
});

test('nine companies fit short viewports without dropping releases or mixing domestic and foreign sides', () => {
  const companies = ['OpenAI', 'Anthropic', 'Google', 'Meta', 'DeepSeek', 'Alibaba Qwen', 'Z.ai', 'Moonshot AI', 'Tencent HY'];
  const items = companies.flatMap((company, c) => Array.from({ length: 12 - c }, (_, i) =>
    record(`${company}-${i}`, company, `2025-01-${String(i + 1).padStart(2, '0')}`, `A long ${company} model release name ${i}`)));
  const data = snapshot(items);
  const range = timelineRange(data);
  const groups = timelineGroups(data);
  for (const height of [160, 240, 350, 500, 800]) {
    const result = layoutAxis({ items, kind: 'models', groups, range, scale: 4,
      viewport: { left: 0, width: 1000, height } });
    assert.equal(result.height, height);
    assert.ok(result.contentHeight <= height);
    assert.ok(result.typography.fontSize >= MIN_LABEL_FONT_SIZE);
    assert.deepEqual(result.nodes.flatMap(node => node.items.map(item => item.id)).sort(), items.map(item => item.id).sort());
    for (const node of result.nodes) {
      assert.ok(node.top >= 0 && node.top + node.height <= height);
      const sides = new Set(node.items.map(item => groups.find(group => group.key === item.organization).side));
      assert.equal(sides.size, 1, 'even compact company groups stay on their own side');
      assert.ok(sides.has('above') ? node.top + node.height < result.axisY : node.top > result.axisY);
    }
    for (let a = 0; a < result.nodes.length; a++) {
      for (let b = a + 1; b < result.nodes.length; b++) assert.equal(overlaps(result.nodes[a], result.nodes[b]), false);
    }
  }
});

test('zoom and extra height automatically dissolve groups while keeping original date precision', () => {
  const items = Array.from({ length: 8 }, (_, i) => record(`release-${i}`, 'Moonshot AI', `2025-01-${String(i * 3 + 1).padStart(2, '0')}`));
  items.push(record('month-precision', 'Moonshot AI', '2025-01'));
  const data = snapshot(items);
  const options = { items, kind: 'models', groups: timelineGroups(data), range: timelineRange(data), scale: 1,
    viewport: { left: 0, width: 1000, height: 250 } };
  const crowded = layoutAxis(options);
  assert.ok(crowded.nodes.some(node => node.cluster));
  assert.deepEqual(crowded.nodes.flatMap(node => node.items).find(item => item.id === 'month-precision'), items.at(-1));
  const tall = layoutAxis({ ...options, viewport: { ...options.viewport, height: 1500 } });
  assert.equal(tall.nodes.length, items.length);
  assert.ok(tall.nodes.every(node => !node.cluster));
  const scale = 40;
  const zoomed = layoutAxis({ ...options, scale,
    viewport: { left: AXIS_PADDING + (calendarDay('2025-01-01') - options.range.start) * scale - 100, width: 1100, height: 600 } });
  assert.equal(zoomed.nodes.length, items.length);
  assert.ok(zoomed.nodes.every(node => !node.cluster));
});

test('grouping partially visible labels keeps the group in view and preserves its original date anchor', () => {
  const items = Array.from({ length: 10 }, (_, i) => record(`edge-${i}`, 'OpenAI', '2025-01-01', 'longfirstlabelwithchars'));
  const data = snapshot(items);
  const range = timelineRange(data);
  const x = AXIS_PADDING + (calendarDay('2025-01-01') - range.start) * 4;
  const viewport = { left: x + 85, width: 600, height: 160 };
  const result = layoutAxis({ items, kind: 'models', groups: timelineGroups(data), range, scale: 4, viewport });
  assert.equal(result.height, viewport.height);
  assert.deepEqual(result.nodes.flatMap(node => node.items.map(item => item.id)).sort(), items.map(item => item.id).sort());
  assert.ok(result.nodes.some(node => node.cluster));
  for (const node of result.nodes.filter(node => node.cluster)) {
    assert.equal(node.anchorX, x);
    assert.ok(node.left >= viewport.left && node.left + node.width <= viewport.left + viewport.width);
    assert.ok(node.sources.every(source => source.x === x));
  }
});

test('viewport density determines inner rows and partially visible edge labels stay available', () => {
  const items = [
    ...Array.from({ length: 20 }, (_, index) => record(`old-${index}`, 'OpenAI', '2025-01-01')),
    record('recent-openai', 'OpenAI', '2026-10-01'),
    ...Array.from({ length: 3 }, (_, index) => record(`recent-google-${index}`, 'Google', '2026-10-02')),
    record('edge', 'DeepSeek', '2026-10-03', 'DeepSeek-V4.1-Flash')
  ];
  const data = snapshot(items);
  const range = timelineRange(data);
  const scale = 10;
  const edgeX = AXIS_PADDING + (calendarDay('2026-10-03') - range.start) * scale;
  const viewport = { left: edgeX - 620, width: 600, height: 650 };
  const result = layoutAxis({ items, kind: 'models', groups: timelineGroups(data), range, scale, viewport });
  assert.equal(result.bands.find(band => band.side === 'above').key, 'Google');
  const edge = result.nodes.find(node => node.item.id === 'edge');
  assert.ok(edge.x > viewport.left + viewport.width);
  assert.ok(edge.left < viewport.left + viewport.width, 'a label crossing the viewport edge is still rendered');
  for (const node of result.nodes) {
    assert.ok(node.left + node.width >= viewport.left && node.left <= viewport.left + viewport.width);
    assert.equal(node.axisY, result.axisY);
    assert.equal(node.lines.join('').replace(/\s/g, ''), node.item.model_name.replace(/\s/g, ''));
  }
  for (let a = 0; a < result.nodes.length; a++) {
    for (let b = a + 1; b < result.nodes.length; b++) assert.equal(overlaps(result.nodes[a], result.nodes[b]), false);
  }
});
