import { fieldLabel } from './timeline-data.mjs';

// Calendar dates are coordinates here, not instants in the computer's timezone.
export const DAY = 86400000;
export const AXIS_PADDING = 156;
export const AXIS_RAIL_WIDTH = 144;
export const LABEL_FONT_SIZE = 16;
export const LABEL_LINE_HEIGHT = 22;
export const MIN_LABEL_FONT_SIZE = 14;
export const MAX_LABEL_FONT_SIZE = 22;
export const DEFAULT_SCALE = 4;
export const MAX_SCALE = 40;
const MONTH_DAYS = 30.44;

const companyStyles = new Map([
  ['OpenAI', '#5aefd4'], ['DeepSeek', '#6fbaff'], ['Anthropic', '#ff937a'],
  ['Google', '#ffdf61'], ['Alibaba Qwen', '#c29aff'], ['Z.ai', '#5aeeff'], ['Meta', '#97a6ff'],
  ['Moonshot AI', '#ff84bf'], ['Tencent HY', '#ffbb69']
]);
const domesticCompanies = new Set(['DeepSeek', 'Alibaba Qwen', 'Z.ai', 'Moonshot AI', 'Tencent HY']);
const foreignCompanies = new Set(['OpenAI', 'Anthropic', 'Google', 'Meta']);
const regionOrder = { foreign: 0, domestic: 1, unknown: 2 };
const eventStyles = new Map([
  ['research', '#5aefd4'], ['industry', '#6fbaff'], ['ecosystem', '#c29aff'],
  ['policy', '#ffdf61'], ['academia', '#ff937a']
]);
const fallbackColors = ['#b4c8f0', '#fb8cce', '#bfea6e', '#b6a4ff'];

export function calendarDay(date) {
  const [year, month, day = 1] = date.split('-').map(Number);
  const value = new Date(0);
  value.setUTCFullYear(year, month - 1, day);
  value.setUTCHours(0, 0, 0, 0);
  return value.getTime() / DAY;
}

export function dayLabel(day) { return new Date(Math.floor(day) * DAY).toISOString().slice(0, 10); }

function monthEnd(month) {
  const date = new Date(calendarDay(`${month}-01`) * DAY);
  date.setUTCMonth(date.getUTCMonth() + 1);
  return date.getTime() / DAY;
}

export function itemInterval(item) {
  if (item.date_precision === 'month') return { start: calendarDay(item.date), end: monthEnd(item.date) };
  const start = calendarDay(item.date);
  return { start, end: start };
}

export function timelineRange(timeline, filters = {}) {
  let start = calendarDay(timeline.coverage.start);
  let end = calendarDay(timeline.coverage.end) + 1;
  if (filters.month) {
    start = Math.max(start, calendarDay(filters.month));
    end = Math.min(end, monthEnd(filters.month));
  } else if (filters.year) {
    start = Math.max(start, calendarDay(`${filters.year}-01-01`));
    end = Math.min(end, calendarDay(`${Number(filters.year) + 1}-01-01`));
  }
  if (end <= start) end = start + 1;
  return { start, end };
}

export function groupKey(item, kind) { return item[kind === 'models' ? 'organization' : 'category'] || '未注明'; }

export function timelineGroups(timeline, visibleItems = timeline.months.flatMap(month => month.items)) {
  const styles = timeline.kind === 'models' ? companyStyles : eventStyles;
  const keys = [...new Set(timeline.months.flatMap(month => month.items).map(item => groupKey(item, timeline.kind)))];
  const known = [...styles.keys()].filter(key => keys.includes(key));
  const unknown = keys.filter(key => !styles.has(key)).sort();
  const counts = new Map();
  for (const item of visibleItems) {
    const key = groupKey(item, timeline.kind);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const groups = [...known, ...unknown].map((key, index) => {
    const color = styles.get(key) ?? fallbackColors[unknown.indexOf(key) % fallbackColors.length];
    if (timeline.kind !== 'models') return { key, color, side: index % 2 === 0 ? 'above' : 'below' };
    const region = domesticCompanies.has(key) ? 'domestic' : foreignCompanies.has(key) ? 'foreign' : 'unknown';
    return { key, color, region, count: counts.get(key) ?? 0, side: region === 'domestic' ? 'below' : 'above' };
  });
  // Every company shares the same date range, so visible counts rank its density.
  // Bands consume each side from the axis outward. Stable ties keep rows from jumping.
  // Unclassified companies stay visible at the outer edge without a guessed origin.
  return timeline.kind === 'models'
    ? groups.sort((a, b) => regionOrder[a.region] - regionOrder[b.region] || b.count - a.count)
    : groups;
}

export function fitScale(range, viewportWidth) {
  return Math.max(0.02, Math.min(MAX_SCALE, (Math.max(300, viewportWidth) - AXIS_PADDING * 2) / Math.max(1, range.end - range.start)));
}

export function zoomScroll(oldScale, newScale, scrollLeft, anchorX) {
  const calendarOffset = (scrollLeft + anchorX - AXIS_PADDING) / oldScale;
  return AXIS_PADDING + calendarOffset * newScale - anchorX;
}

export function wrapLabel(text, maxWidth, measure) {
  // Wrap at spaces where possible; long names remain fully visible as multiple lines.
  const lines = [];
  let line = '';
  for (const part of String(text).split(/(\s+)/)) {
    if (measure(line + part) <= maxWidth) { line += part; continue; }
    if (line.trim()) { lines.push(line.trim()); line = ''; }
    if (!part.trim()) continue;
    for (const character of part) {
      if (line && measure(line + character) > maxWidth) { lines.push(line.trim()); line = ''; }
      line += character;
    }
  }
  if (line.trim()) lines.push(line.trim());
  return lines.length ? lines : ['历史记录'];
}

export function axisTicks(range, scale) {
  const ticks = [];
  const stride = [1, 2, 3, 6, 12, 24].find(value => value * MONTH_DAYS * scale >= 78) ?? 24;
  const date = new Date(range.start * DAY);
  date.setUTCDate(1);
  while (date.getTime() / DAY < range.end) {
    const day = date.getTime() / DAY;
    const month = date.getUTCMonth();
    if (day >= range.start) {
      const serial = date.getUTCFullYear() * 12 + month;
      ticks.push({ day, major: month === 0, label: serial % stride === 0 ? date.toISOString().slice(0, 7).replace('-', '.') : '' });
    }
    if (scale >= 8) {
      for (const number of [8, 15, 22]) {
        const week = day + number - 1;
        if (week >= range.start && week < range.end) ticks.push({ day: week, minor: true, label: scale >= 16 ? String(number) : '' });
      }
    }
    date.setUTCMonth(month + 1);
  }
  return ticks.sort((a, b) => a.day - b.day);
}

export function axisFontSize(scale) {
  return Math.round(Math.max(MIN_LABEL_FONT_SIZE, Math.min(MAX_LABEL_FONT_SIZE, 18 + 2 * Math.log2(scale / DEFAULT_SCALE))));
}

function labelStyle(fontSize) {
  const compact = fontSize <= 15;
  return {
    fontSize, lineHeight: Math.ceil(fontSize * 1.28), metaSize: Math.max(13, fontSize - 4),
    paddingX: fontSize >= 18 ? 14 : 12, paddingY: fontSize >= 18 ? 9 : 7,
    showMeta: !compact, textWidth: fontSize * 12.5,
    laneGap: compact ? 5 : 7, bandPadding: compact ? 6 : 8,
    axisGap: 37, outerPadding: 20
  };
}

const defaultMeasure = (text, fontSize) => [...text].reduce((width, character) => width + (character.charCodeAt(0) > 255 ? fontSize : fontSize * 0.55), 0);

export function axisMetadata(item, kind) {
  if (item.date_precision === 'month') return `${item.date} · 月份精度`;
  const field = kind === 'models' ? 'milestone' : 'category';
  return `${item.date.slice(5).replace('-', '.')} · ${fieldLabel(field, item[field])}`;
}

function labelBox(lines, meta, typography, measure, metrics) {
  const rows = [];
  let y = typography.paddingY;
  let width = typography.fontSize * 6;
  const addRow = (text, role, fontSize, minimumHeight) => {
    const bounds = metrics?.(text, fontSize, role) ?? {
      width: measure(text, fontSize, role), ascent: fontSize,
      descent: Math.max(0, minimumHeight - fontSize), offsetX: 0
    };
    const lineHeight = Math.ceil(Math.max(minimumHeight, bounds.ascent + bounds.descent));
    rows.push({ text, role, x: typography.paddingX + bounds.offsetX,
      y: y + (lineHeight - bounds.ascent - bounds.descent) / 2 + bounds.ascent });
    width = Math.max(width, bounds.width);
    y += lineHeight;
  };
  for (const line of lines) addRow(line, 'name', typography.fontSize, typography.lineHeight);
  if (meta) {
    y += 6;
    const metaLines = wrapLabel(meta, typography.textWidth, text => measure(text, typography.metaSize, 'meta'));
    for (const line of metaLines) addRow(line, 'meta', typography.metaSize, Math.ceil(typography.metaSize * 1.28));
  }
  return { lines, rows, width: Math.ceil(width + typography.paddingX * 2), height: Math.ceil(y + typography.paddingY) };
}

export function layoutAxis(options) {
  const desiredFont = options.viewport ? axisFontSize(options.scale) : LABEL_FONT_SIZE;
  let layout;
  for (let fontSize = desiredFont; fontSize >= MIN_LABEL_FONT_SIZE; fontSize--) {
    layout = layoutAtFont(options, labelStyle(fontSize));
    if (!options.viewport || layout.contentHeight <= options.viewport.height) return layout;
  }
  // Height is a hard budget. Reduce padding, then group nearby releases instead
  // of growing the canvas or making labels smaller than the readability floor.
  const typography = { ...labelStyle(MIN_LABEL_FONT_SIZE), paddingY: 4,
    bandPadding: 2, laneGap: 4, axisGap: 32, outerPadding: 8 };
  layout = layoutAtFont(options, typography);
  let bands = layout.bands;
  const height = Math.max(0, options.viewport.height);
  const candidates = new WeakMap();
  while (layout.contentHeight > height) {
    let best;
    for (let b = 0; b < bands.length; b++) {
      const band = bands[b];
      if (!candidates.has(band)) {
        let candidate = null;
        for (let i = 0; i < band.entries.length - 1; i++) {
          const first = band.entries[i]; const second = band.entries[i + 1];
          const merged = mergeEntries([first, second], band, typography, options);
          const entries = [...band.entries.slice(0, i), merged, ...band.entries.slice(i + 2)];
          const packed = packBand(band, entries, typography);
          const saving = band.height - packed.height;
          const distance = Math.abs(second.position - first.position);
          const score = saving > 0 ? saving / (1 + distance * options.scale / 100) : -1 - distance;
          if (!candidate || score > candidate.score) candidate = { packed, score };
        }
        candidates.set(band, candidate);
      }
      const candidate = candidates.get(band);
      if (candidate && (!best || candidate.score > best.score)) best = { ...candidate, b };
    }
    if (best) bands = bands.map((band, i) => i === best.b ? best.packed : band);
    else {
      // Very short windows may not fit even one row per company. Combine only
      // the outer bands on the same side; every source record remains clickable.
      let pair;
      for (let i = bands.length - 1; i >= 0 && !pair; i--) {
        for (let j = i - 1; j >= 0; j--) {
          if (bands[i].side === bands[j].side && bands[i].region === bands[j].region) { pair = [j, i]; break; }
        }
      }
      if (!pair) break;
      const [a, b] = pair;
      const members = [...(bands[a].members ?? [bands[a].key]), ...(bands[b].members ?? [bands[b].key])];
      const region = bands[a].region;
      const combined = { ...bands[a], key: members.join('|'), members,
        label: region === 'domestic' ? '国内 · 更多公司' : region === 'foreign' ? '国外 · 更多公司' : '更多记录',
        color: '#b4c8f0', count: bands[a].count + bands[b].count };
      const entry = mergeEntries([...bands[a].entries, ...bands[b].entries], combined, typography, options);
      bands = bands.flatMap((band, i) => i === a ? [packBand(combined, [entry], typography)] : i === b ? [] : [band]);
    }
    layout = positionBands(bands, layout.width, options, typography);
  }
  if (layout.contentHeight > height) {
    // An unusually short viewport still offers the complete visible set in one
    // detail entry, without clipping an unscrollable stack of company rows.
    const entries = bands.flatMap(band => band.entries);
    const band = { key: 'viewport-summary', label: '当前视野', color: '#b4c8f0' };
    const node = entries.length ? mergeEntries(entries, band, typography, options) : null;
    if (node) {
      node.x = options.viewport.left + options.viewport.width / 2;
      node.left = node.x - node.width / 2;
      node.top = Math.max(0, (height - node.height) / 2);
      node.axisY = height / 2;
      node.tipY = node.top;
    }
    return { ...layout, height, contentHeight: height, bands: [], nodes: node ? [node] : [], summaryOnly: true };
  }
  return layout;
}

function packBand(group, entries, typography) {
  const lanes = [];
  entries = entries.map(node => ({ ...node })).sort((a, b) => a.x - b.x || a.item.id.localeCompare(b.item.id));
  for (const node of entries) {
    let index = lanes.findIndex(lane => lane.right + 14 <= node.left);
    if (index < 0) { index = lanes.length; lanes.push({ right: -Infinity, height: 0 }); }
    const lane = lanes[index];
    lane.right = node.left + node.width;
    lane.height = Math.max(lane.height, node.height);
    node.lane = index;
  }
  const height = lanes.reduce((sum, lane) => sum + lane.height, 0) + Math.max(0, lanes.length - 1) * typography.laneGap + typography.bandPadding * 2;
  return { ...group, lanes, height, entries };
}

function mergeEntries(entries, band, typography, { measure = defaultMeasure, metrics, viewport }) {
  const items = entries.flatMap(entry => entry.items);
  const sources = entries.flatMap(entry => entry.sources ?? [entry]);
  const anchorX = (Math.min(...sources.map(entry => entry.x)) + Math.max(...sources.map(entry => entry.x))) / 2;
  const position = (Math.min(...sources.map(entry => entry.position)) + Math.max(...sources.map(entry => entry.position))) / 2;
  const label = `${items.length} 项进展`;
  const box = labelBox([label], null, typography, measure, metrics);
  const { width } = box;
  // A wide individual label may just cross the view edge. Its narrower group
  // must remain visible too; the connector still points to the actual date span.
  const x = viewport ? Math.max(viewport.left + width / 2 + 4,
    Math.min(viewport.left + viewport.width - width / 2 - 4, anchorX)) : anchorX;
  return { ...box, item: items[0], items, sources, cluster: true, group: band.key, color: band.color,
    interval: { start: Math.min(...sources.map(entry => entry.interval.start)), end: Math.max(...sources.map(entry => entry.interval.end)) },
    position, x, anchorX, left: x - width / 2 };
}

function layoutAtFont({ items, kind, groups, range, scale, viewport, measure = defaultMeasure, metrics }, typography) {
  const width = AXIS_PADDING * 2 + (range.end - range.start) * scale;
  const measureLabel = text => measure(text, typography.fontSize);
  const visibleEntries = items.map(item => {
    const interval = itemInterval(item);
    const start = Math.max(range.start, interval.start);
    const end = Math.min(range.end, interval.end);
    const position = (start + Math.max(start, end)) / 2;
    const x = AXIS_PADDING + (position - range.start) * scale;
    // Cull distant dates before measuring and packing; their lanes never enter this view.
    const maxHalfWidth = (typography.textWidth + typography.paddingX * 2) / 2;
    if (viewport && (x + maxHalfWidth < viewport.left || x - maxHalfWidth > viewport.left + viewport.width)) return null;
    const lines = wrapLabel(item.model_name || item.title || '历史记录', typography.textWidth, measureLabel);
    const box = labelBox(lines, typography.showMeta ? axisMetadata(item, kind) : null, typography, measure, metrics);
    const left = x - box.width / 2;
    if (viewport && (left + box.width < viewport.left || left > viewport.left + viewport.width)) return null;
    return { ...box, item, items: [item], interval, position, x, left, group: groupKey(item, kind) };
  }).filter(Boolean);
  const activeGroups = groups.map(group => ({ ...group, count: visibleEntries.filter(node => node.group === group.key).length }))
    .filter(group => group.count);
  if (kind === 'models') activeGroups.sort((a, b) => (regionOrder[a.region] ?? 2) - (regionOrder[b.region] ?? 2) || b.count - a.count);
  const bands = activeGroups.map(group => packBand(group,
    visibleEntries.filter(node => node.group === group.key).map(node => ({ ...node, color: group.color })), typography));
  return positionBands(bands, width, { viewport, range, scale }, typography);
}

function positionBands(bands, width, { viewport, range, scale }, typography) {
  const nodes = [];
  const aboveHeight = bands.filter(band => band.side === 'above').reduce((sum, band) => sum + band.height, 0);
  const belowHeight = bands.filter(band => band.side === 'below').reduce((sum, band) => sum + band.height, 0);
  const contentHeight = typography.outerPadding * 2 + aboveHeight + belowHeight + typography.axisGap * 2;
  const height = viewport ? Math.max(0, viewport.height) : Math.max(180, contentHeight);
  const axisY = typography.outerPadding + aboveHeight + typography.axisGap + (height - contentHeight) / 2;
  const offsets = { above: 0, below: 0 };
  for (const band of bands) {
    band.y = band.side === 'above' ? axisY - typography.axisGap - offsets.above - band.height : axisY + typography.axisGap + offsets.below;
    offsets[band.side] += band.height;
    for (const node of band.entries) {
      const laneOffset = band.lanes.slice(0, node.lane).reduce((sum, lane) => sum + lane.height + typography.laneGap, 0);
      node.top = band.side === 'above' ? band.y + band.height - typography.bandPadding - laneOffset - node.height : band.y + typography.bandPadding + laneOffset;
      node.tipY = band.side === 'above' ? node.top + node.height : node.top;
      node.axisY = axisY;
      nodes.push(node);
    }
  }
  return { width, height, contentHeight, axisY, bands, nodes, typography, ticks: axisTicks(range, scale) };
}
