import test from 'node:test';
import assert from 'node:assert/strict';
import { TimelineAxis, svgTextMetrics } from '../public/axis-chart.mjs';
import { AXIS_PADDING, calendarDay } from '../public/axis-layout.mjs';

test('SVG measurement includes ink overhangs and vertical extents instead of advance width alone', () => {
  const element = {
    getBBox: () => ({ x: -3, y: -18, width: 111, height: 24 }),
    getComputedTextLength: () => 100
  };
  assert.deepEqual(svgTextMetrics(element), { width: 111, offsetX: 3, ascent: 18, descent: 6 });
  element.getComputedTextLength = () => 120;
  assert.equal(svgTextMetrics(element).width, 123, 'advance width is retained when it exceeds the ink bounds');
});

test('latest navigation reaches the full filtered dataset even when the latest node is offscreen', () => {
  const early = { id: 'early', date: '2025-01-01', date_precision: 'day' };
  const latest = { id: 'latest', date: '2026-11-16', date_precision: 'day' };
  const state = {
    data: { items: [early, latest], range: { start: calendarDay('2024-11-17'), end: calendarDay('2026-11-18') } },
    layout: { nodes: [{ item: early, x: 300 }] },
    viewport: { clientWidth: 1000 }, scale: 10
  };
  const left = TimelineAxis.prototype.latestLeft.call(state);
  assert.equal(left + state.viewport.clientWidth - AXIS_PADDING,
    AXIS_PADDING + (calendarDay(latest.date) - state.data.range.start) * state.scale);
  state.data.items = [early];
  assert.ok(TimelineAxis.prototype.latestLeft.call(state) < left, 'navigation follows filters rather than hidden source records');
  state.data.items = [];
  assert.equal(TimelineAxis.prototype.latestLeft.call(state), 0);
});

test('selecting a dense group opens every original record, while single nodes retain individual details', () => {
  const records = [{ id: 'one', date: '2025-01-01' }, { id: 'two', date: '2025-01-02' }];
  const opened = [];
  const state = { onSelect: item => opened.push(item), onSelectItems: items => opened.push(items) };
  TimelineAxis.prototype.selectNode.call(state, { cluster: true, item: records[0], items: records });
  assert.deepEqual(opened, [records]);
  TimelineAxis.prototype.selectNode.call(state, { item: records[1], items: [records[1]] });
  assert.deepEqual(opened, [records, records[1]]);
});
