import { AXIS_PADDING, AXIS_RAIL_WIDTH, LABEL_FONT_SIZE, DEFAULT_SCALE, MAX_SCALE, dayLabel, itemInterval, fitScale, zoomScroll, layoutAxis } from './axis-layout.mjs';
import { fieldLabel, timelineDate } from './timeline-data.mjs';

const namespace = 'http://www.w3.org/2000/svg';
function html(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
function svg(tag, attributes = {}, text) {
  const node = document.createElementNS(namespace, tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  if (text !== undefined) node.textContent = text;
  return node;
}

export function svgTextMetrics(element) {
  const box = element.getBBox();
  const left = Math.min(0, box.x);
  return {
    width: Math.max(element.getComputedTextLength(), box.x + box.width) - left,
    offsetX: -left, ascent: Math.max(0, -box.y), descent: Math.max(0, box.y + box.height)
  };
}

export class TimelineAxis {
  constructor(container, { onSelect, onSelectItems, onToggleCompany, onToggleDetails }) {
    this.onSelect = onSelect;
    this.onSelectItems = onSelectItems;
    this.onToggleCompany = onToggleCompany;
    this.abort = new AbortController();
    this.scale = DEFAULT_SCALE;
    this.initial = true;
    this.root = html('div', 'axis-board');
    this.toolbar = html('div', 'axis-toolbar');
    const intro = html('div', 'axis-toolbar-intro');
    this.orderHint = html('span', '', '从左到右 · 按实际日期定位');
    intro.append(html('strong', '', '一条时间轴，所有进展'), this.orderHint);
    const controls = html('div', 'axis-controls');
    const button = (text, title, action, className = '') => {
      const node = html('button', `axis-control ${className}`, text);
      node.type = 'button'; node.title = title; node.setAttribute('aria-label', title);
      node.addEventListener('click', action, { signal: this.abort.signal });
      return node;
    };
    this.minus = button('−', '缩小时间轴', () => this.zoom(this.scale / 1.45));
    this.plus = button('+', '放大时间轴', () => this.zoom(this.scale * 1.45));
    this.slider = html('input', 'axis-zoom');
    this.slider.type = 'range'; this.slider.min = '0'; this.slider.max = '100'; this.slider.step = '1';
    this.slider.setAttribute('aria-label', '时间轴缩放比例');
    this.slider.addEventListener('input', () => this.zoom(this.minimum * (MAX_SCALE / this.minimum) ** (Number(this.slider.value) / 100)), { signal: this.abort.signal });
    this.zoomLabel = html('output', 'axis-zoom-value', '100%');
    controls.append(this.minus, this.slider, this.plus, this.zoomLabel,
      button('全览', '缩放到完整时间范围', () => this.zoom(this.minimum), 'axis-text-control'),
      button('最新', '移动到最新记录', () => this.latest(), 'axis-text-control'),
      button('展开', '展开或收起时间轴', () => this.expand(), 'axis-text-control'));
    this.toolbar.append(intro, controls);
    this.density = html('div', 'axis-density');
    this.densitySummary = html('span');
    this.detailsButton = button('展开全部更新', '展开全部补充更新', () => onToggleDetails?.(), 'axis-text-control');
    this.density.append(this.densitySummary, this.detailsButton);
    this.legend = html('div', 'axis-legend');
    this.workspace = html('div', 'axis-workspace');
    this.rail = html('div', 'axis-rail');
    this.rail.setAttribute('aria-hidden', 'true');
    this.viewport = html('div', 'axis-viewport');
    this.viewport.tabIndex = 0;
    this.viewport.setAttribute('role', 'region');
    this.viewport.setAttribute('aria-label', '横向时间轴：左右方向键平移，加减键缩放，Tab 选择记录，Enter 查看详情');
    this.workspace.append(this.rail, this.viewport);
    const footer = html('div', 'axis-footer');
    this.rangeLabel = html('span', 'axis-visible-range');
    footer.append(html('span', '', '拖动 / Shift + 滚轮左右移动 · Ctrl + 滚轮缩放 · 密集分组可点击查看'), this.rangeLabel);
    this.root.append(this.toolbar, this.density, this.legend, this.workspace, footer);
    container.replaceChildren(this.root);
    // Measure with the same SVG classes and font rules that draw the labels.
    // Canvas estimates miss browser minimum font sizes and SVG glyph overhangs.
    this.textProbe = svg('svg', { class: 'axis-drawing axis-text-probe', width: 0, height: 0, 'aria-hidden': 'true' });
    const nameProbe = svg('text', { class: 'axis-model-name', x: 0, y: 0 });
    const metaProbe = svg('text', { class: 'axis-model-meta', x: 0, y: 0 });
    this.textProbe.append(nameProbe, metaProbe);
    this.root.append(this.textProbe);
    this.measureCache = new Map();
    this.metrics = (text, size = LABEL_FONT_SIZE, role = 'name') => {
      const key = `${role}:${size}:${text}`;
      if (!this.measureCache.has(key)) {
        const probe = role === 'meta' ? metaProbe : nameProbe;
        probe.style.setProperty(role === 'meta' ? '--axis-meta-size' : '--axis-label-size', `${size}px`);
        probe.textContent = text;
        this.measureCache.set(key, svgTextMetrics(probe));
      }
      return this.measureCache.get(key);
    };
    this.measure = (text, size, role) => this.metrics(text, size, role).width;
    const refreshFonts = () => {
      if (this.abort.signal.aborted) return;
      this.measureCache.clear();
      if (this.data) this.draw();
    };
    document.fonts.ready.then(refreshFonts);
    document.fonts.addEventListener('loadingdone', refreshFonts, { signal: this.abort.signal });
    this.bindInput();
    this.observer = new ResizeObserver(() => {
      if (!this.data || (this.viewport.clientWidth === this.lastWidth && this.viewport.clientHeight === this.lastHeight)) return;
      this.resize();
    });
    this.observer.observe(this.viewport);
  }

  setData(data) {
    const changedRange = !this.data || data.range.start !== this.data.range.start || data.range.end !== this.data.range.end;
    const center = this.centerDay();
    this.data = data;
    this.measureCache.clear();
    this.legendOrder = null;
    this.orderHint.textContent = data.kind === 'models' ? '国外在上 · 国内在下 · 越密集越靠中轴' : '从左到右 · 按实际日期定位';
    this.minimum = fitScale(data.range, this.viewport.clientWidth);
    this.scale = Math.min(MAX_SCALE, Math.max(this.minimum, this.scale));
    this.renderDisclosure();
    const left = this.initial || changedRange ? this.latestLeft() : this.leftAtDay(center);
    this.draw(left);
    this.initial = false;
  }

  renderDisclosure(orderedGroups = this.data.groups) {
    const data = this.data;
    const fold = data.fold;
    const focusedCompany = this.legend.contains(document.activeElement) ? document.activeElement.dataset.company : null;
    this.legendAbort?.abort();
    this.legendAbort = new AbortController();
    this.density.hidden = !fold;
    if (fold) {
      this.densitySummary.textContent = fold.searching ? '搜索与筛选结果已全部展开'
        : !data.items.length && fold.hidden ? `${fold.hidden} 项更新均已折叠，点击公司或“展开全部更新”查看`
        : fold.hidden ? `${data.items.length} 个节点 · ${fold.hidden} 项补充更新已折叠，点击公司展开`
          : fold.details ? '补充更新已全部展开，可按公司收起' : '当前范围内均为主要版本';
      this.detailsButton.hidden = !fold.details || fold.searching;
      this.detailsButton.textContent = fold.hidden ? '展开全部更新' : '收起补充更新';
      this.detailsButton.title = this.detailsButton.textContent;
      this.detailsButton.setAttribute('aria-label', this.detailsButton.textContent);
      this.detailsButton.setAttribute('aria-expanded', String(!fold.hidden));
    }
    const visibleGroups = orderedGroups.filter(group => fold
      ? fold.companies.some(company => company.key === group.key)
      : data.items.some(item => (item[data.kind === 'models' ? 'organization' : 'category'] || '未注明') === group.key));
    const chips = visibleGroups.map(group => {
      const company = fold?.companies.find(company => company.key === group.key);
      const canToggle = company?.details && !fold.searching;
      const chip = html(canToggle ? 'button' : 'span', `axis-legend-item${canToggle ? ' axis-company-toggle' : ''}`);
      const dot = svg('svg', { width: 9, height: 9, 'aria-hidden': 'true' });
      dot.append(svg('circle', { cx: 4.5, cy: 4.5, r: 4, fill: group.color }));
      chip.append(dot, document.createTextNode(data.kind === 'events' ? fieldLabel('category', group.key) : group.key));
      if (canToggle) {
        chip.type = 'button';
        chip.dataset.company = group.key;
        chip.style.setProperty('--company-color', group.color);
        chip.setAttribute('aria-expanded', String(company.expanded));
        const action = company.expanded ? '收起' : '展开';
        chip.title = `${action} ${group.key} 的 ${company.details} 项补充更新（小规格、快照、预览或重复上线阶段）`;
        chip.setAttribute('aria-label', `${action} ${group.key} 的 ${company.details} 项补充更新`);
        chip.append(html('span', 'axis-legend-count', company.expanded ? `收起 ${company.details}` : `+${company.details}`));
        chip.addEventListener('click', () => this.onToggleCompany?.(group.key), { signal: this.legendAbort.signal });
      }
      return chip;
    });
    if (data.kind === 'models') {
      const sections = [];
      for (const [region, label] of [['foreign', '国外 ↑'], ['domestic', '国内 ↓'], ['unknown', '未分类']]) {
        const matching = chips.filter((chip, index) => visibleGroups[index].region === region);
        if (!matching.length) continue;
        const section = html('div', 'axis-legend-group');
        section.setAttribute('role', 'group');
        section.setAttribute('aria-label', `${label}，公司由中轴向外排列`);
        section.append(html('span', 'axis-legend-region', label), ...matching);
        sections.push(section);
      }
      this.legend.replaceChildren(...sections);
    } else this.legend.replaceChildren(...chips);
    if (focusedCompany) [...this.legend.querySelectorAll('button')].find(button => button.dataset.company === focusedCompany)?.focus({ preventScroll: true });
  }

  centerDay() {
    if (!this.data) return null;
    return this.data.range.start + (this.viewport.scrollLeft + this.viewport.clientWidth / 2 - AXIS_PADDING) / this.scale;
  }

  leftAtDay(day) {
    return day == null ? this.viewport.scrollLeft : AXIS_PADDING + (day - this.data.range.start) * this.scale - this.viewport.clientWidth / 2;
  }

  resize() {
    const day = this.centerDay();
    this.measureCache.clear();
    const wasFit = Math.abs(this.scale - this.minimum) < 0.0001;
    this.minimum = fitScale(this.data.range, this.viewport.clientWidth);
    this.scale = wasFit ? this.minimum : Math.max(this.minimum, this.scale);
    this.draw(this.leftAtDay(day));
  }

  zoom(next, anchor = this.viewport.clientWidth / 2) {
    if (!this.data) return;
    next = Math.max(this.minimum, Math.min(MAX_SCALE, next));
    const left = zoomScroll(this.scale, next, this.viewport.scrollLeft, anchor);
    this.scale = next;
    this.draw(left);
  }

  latestLeft() {
    if (!this.data?.items.length) return 0;
    const day = Math.max(...this.data.items.map(item => {
      const interval = itemInterval(item);
      return (interval.start + interval.end) / 2;
    }));
    return AXIS_PADDING * 2 + (day - this.data.range.start) * this.scale - this.viewport.clientWidth;
  }

  latest() {
    if (this.data) this.draw(this.latestLeft());
  }

  expand() {
    const expanded = this.root.classList.toggle('axis-expanded');
    if (expanded) {
      this.previousOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
    } else document.body.style.overflow = this.previousOverflow ?? '';
    const control = this.toolbar.querySelector('button[aria-label="展开或收起时间轴"]');
    control.textContent = expanded ? '收起' : '展开';
    control.setAttribute('aria-pressed', String(expanded));
  }

  draw(requestedLeft = this.viewport.scrollLeft) {
    cancelAnimationFrame(this.drawFrame);
    this.drawFrame = null;
    const focusedId = this.viewport.contains(document.activeElement) ? document.activeElement.dataset.itemId : null;
    this.drawAbort?.abort();
    this.drawAbort = new AbortController();
    this.lastWidth = this.viewport.clientWidth;
    this.lastHeight = this.viewport.clientHeight;
    const fullWidth = AXIS_PADDING * 2 + (this.data.range.end - this.data.range.start) * this.scale;
    const left = Math.max(0, Math.min(Math.max(0, fullWidth - this.lastWidth), requestedLeft));
    this.layout = layoutAxis({ ...this.data, scale: this.scale, measure: this.measure, metrics: this.metrics,
      viewport: { left, width: this.lastWidth, height: this.lastHeight } });
    const { width, height, axisY, bands, nodes, ticks, typography, summaryOnly } = this.layout;
    const drawing = svg('svg', { width, height, class: 'axis-drawing', 'aria-label': '当前视野内按日期排列的历史记录' });
    // Set individual properties like the measurement probes. CSP blocks inline style attributes.
    drawing.style.setProperty('--axis-label-size', `${typography.fontSize}px`);
    drawing.style.setProperty('--axis-meta-size', `${typography.metaSize}px`);
    const rail = svg('svg', { width: AXIS_RAIL_WIDTH, height });
    for (const band of bands) {
      drawing.append(svg('rect', { x: 0, y: band.y, width, height: band.height, fill: band.color, 'fill-opacity': 0.055 }));
      rail.append(svg('rect', { x: 0, y: band.y, width: AXIS_RAIL_WIDTH, height: band.height, fill: band.color, 'fill-opacity': 0.085 }));
      const name = band.label ?? (this.data.kind === 'events' ? fieldLabel('category', band.key) : band.key);
      rail.append(svg('circle', { cx: 14, cy: band.y + band.height / 2 - 1, r: 4, fill: band.color }));
      rail.append(svg('text', { x: 26, y: band.y + band.height / 2 + 4, fill: band.color, class: 'axis-company' }, name));
    }
    // All connectors originate on this single shared horizontal axis.
    if (!summaryOnly) {
    for (const node of nodes) {
      drawing.append(svg('path', { d: `M ${node.anchorX ?? node.x} ${axisY} V ${(axisY + node.tipY) / 2} L ${node.x} ${node.tipY}`, stroke: node.color, 'stroke-width': 1.7, 'stroke-opacity': 0.8, fill: 'none', class: 'axis-connector' }));
    }
    drawing.append(svg('line', { x1: 12, x2: width - 12, y1: axisY, y2: axisY, stroke: '#8ab5ff', 'stroke-width': 2, class: 'axis-baseline' }));
    drawing.append(svg('path', { d: `M ${width - 18} ${axisY - 4} L ${width - 12} ${axisY} L ${width - 18} ${axisY + 4}`, fill: 'none', stroke: '#8ab5ff', 'stroke-width': 2 }));
    rail.append(svg('line', { x1: 0, x2: AXIS_RAIL_WIDTH, y1: axisY, y2: axisY, stroke: '#8ab5ff', 'stroke-width': 2 }));
    if (this.data.kind === 'models') {
      if (bands.some(band => band.region === 'foreign')) rail.append(svg('text', { x: 14, y: axisY - 12, fill: '#d0d9fa', class: 'axis-company' }, '国外 ↑'));
      if (bands.some(band => band.region === 'domestic')) rail.append(svg('text', { x: 14, y: axisY + 25, fill: '#d0d9fa', class: 'axis-company' }, '国内 ↓'));
    } else rail.append(svg('text', { x: 14, y: axisY - 12, fill: '#d0d9fa', class: 'axis-company' }, '日期 →'));
    for (const tick of ticks) {
      const x = AXIS_PADDING + (tick.day - this.data.range.start) * this.scale;
      drawing.append(svg('line', { x1: x, x2: x, y1: axisY - (tick.minor ? 3 : 5), y2: axisY + (tick.major ? 8 : 5), stroke: '#8596cf', 'stroke-width': tick.major ? 1.8 : 1.3 }));
      if (tick.label) drawing.append(svg('text', { x, y: axisY + 25, 'text-anchor': 'middle', class: `axis-tick${tick.major ? ' major' : ''}` }, tick.label));
    }
    }
    const renderNodes = nodes.slice().sort((a, b) => a.position - b.position || a.item.id.localeCompare(b.item.id));
    let restoreFocus;
    for (const node of renderNodes) {
      if (!summaryOnly && (node.cluster || node.item.date_precision === 'month')) {
        drawing.append(svg('line', { x1: AXIS_PADDING + (Math.max(this.data.range.start, node.interval.start) - this.data.range.start) * this.scale,
          x2: AXIS_PADDING + (Math.min(this.data.range.end, node.interval.end) - this.data.range.start) * this.scale,
          y1: axisY, y2: axisY, stroke: node.color, 'stroke-width': 8, 'stroke-opacity': 0.4, 'stroke-linecap': 'round' }));
      }
      if (!summaryOnly) for (const source of node.sources ?? [node]) {
        drawing.append(svg('circle', { cx: source.x, cy: axisY, r: node.cluster ? 3 : 5, fill: source.color, stroke: '#171c2e', 'stroke-width': 1.5 }));
      }
      const name = node.item.model_name || node.item.title || '历史记录';
      const dates = node.items.map(item => item.date).sort();
      const dateRange = dates[0] === dates.at(-1) ? dates[0] : `${dates[0]} → ${dates.at(-1)}`;
      const companies = [...new Set(node.items.map(item => item.organization || fieldLabel('category', item.category)))].join(' / ');
      const label = svg('g', { class: `axis-node${node.cluster ? ' axis-cluster' : ''}`, tabindex: 0, role: 'button', 'data-item-id': node.item.id,
        'aria-label': node.cluster ? `${companies}，${node.items.length} 项进展，${dateRange}，查看全部记录`
          : `${name}，${timelineDate(node.item)}，${this.data.kind === 'models' ? fieldLabel('milestone', node.item.milestone) : fieldLabel('category', node.item.category)}，查看详情` });
      label.append(svg('title', {}, node.cluster
        ? `${companies} · ${dateRange}\n${node.items.map(item => `${item.model_name || item.title} · ${timelineDate(item)}`).join('\n')}\n点击查看全部记录，放大后自动拆分`
        : `${name}\n${timelineDate(node.item)}\n${node.item.summary}`));
      label.append(svg('rect', { x: node.left, y: node.top, width: node.width, height: node.height, rx: 6, fill: '#171c2e', stroke: node.color, 'stroke-opacity': 0.55, 'stroke-width': 1.2 }));
      label.append(svg('rect', { x: node.left, y: node.top + 10, width: 3.5, height: node.height - 20, rx: 1, fill: node.color }));
      for (const row of node.rows) label.append(svg('text', {
        x: node.left + row.x, y: node.top + row.y,
        ...(row.role === 'name' ? { fill: node.color } : {}),
        class: row.role === 'name' ? 'axis-model-name' : 'axis-model-meta'
      }, row.text));
      label.addEventListener('click', () => { if (!this.suppressClick) this.selectNode(node); }, { signal: this.drawAbort.signal });
      label.addEventListener('keydown', event => {
        if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); this.selectNode(node); }
      }, { signal: this.drawAbort.signal });
      label.addEventListener('focus', () => {
        if (this.restoringFocus) return;
        const left = node.left; const right = node.left + node.width;
        if (left < this.viewport.scrollLeft) this.viewport.scrollLeft = Math.max(0, left - 12);
        else if (right > this.viewport.scrollLeft + this.viewport.clientWidth) this.viewport.scrollLeft = right - this.viewport.clientWidth + 12;
      }, { signal: this.drawAbort.signal });
      drawing.append(label);
      if (node.items.some(item => item.id === focusedId)) restoreFocus = label;
    }
    if (!nodes.length) drawing.append(svg('text', { x: left + this.lastWidth / 2, y: Math.max(30, axisY - 60), 'text-anchor': 'middle', class: 'axis-empty-view' }, '当前视野暂无节点，左右移动查看'));
    this.viewport.replaceChildren(drawing);
    this.rail.replaceChildren(rail);
    this.railSvg = rail;
    this.viewport.scrollLeft = left;
    this.viewport.scrollTop = 0;
    this.lastScrollLeft = this.viewport.scrollLeft;
    const visibleKeys = bands.flatMap(band => band.members ?? [band.key]);
    const ordered = [...visibleKeys.map(key => this.data.groups.find(group => group.key === key)),
      ...this.data.groups.filter(group => !visibleKeys.includes(group.key))];
    const order = ordered.map(group => group.key).join('|');
    if (order !== this.legendOrder) { this.legendOrder = order; this.renderDisclosure(ordered); }
    if (focusedId) {
      this.restoringFocus = true;
      (restoreFocus ?? this.viewport).focus({ preventScroll: true });
      this.restoringFocus = false;
    }
    this.slider.value = this.minimum >= MAX_SCALE ? '100' : String(100 * Math.log(this.scale / this.minimum) / Math.log(MAX_SCALE / this.minimum));
    this.zoomLabel.textContent = `${Math.round(this.scale / DEFAULT_SCALE * 100)}%`;
    this.slider.setAttribute('aria-valuetext', this.zoomLabel.textContent);
    this.minus.disabled = this.scale <= this.minimum + 0.0001;
    this.plus.disabled = this.scale >= MAX_SCALE - 0.0001;
    this.updatePosition();
  }

  selectNode(node) {
    if (node.cluster) this.onSelectItems(node.items);
    else this.onSelect(node.item);
  }

  updatePosition() {
    if (!this.data || !this.railSvg) return;
    const start = Math.max(this.data.range.start, this.data.range.start + (this.viewport.scrollLeft - AXIS_PADDING) / this.scale);
    const end = Math.min(this.data.range.end - 1, this.data.range.start + (this.viewport.scrollLeft + this.viewport.clientWidth - AXIS_PADDING) / this.scale);
    const records = this.layout.nodes.reduce((sum, node) => sum + node.items.length, 0);
    const clusters = this.layout.nodes.filter(node => node.cluster).length;
    this.rangeLabel.textContent = `${dayLabel(start)} → ${dayLabel(Math.max(start, end))} · ${records} 项进展${clusters ? ` · ${clusters} 处分组` : ''}`;
  }

  bindInput() {
    const options = { signal: this.abort.signal };
    this.viewport.addEventListener('scroll', () => {
      this.updatePosition();
      if (this.viewport.scrollLeft !== this.lastScrollLeft && !this.drawFrame) {
        this.drawFrame = requestAnimationFrame(() => { this.drawFrame = null; if (this.data) this.draw(); });
      }
    }, options);
    this.viewport.addEventListener('wheel', event => {
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault();
        this.zoom(this.scale * Math.exp(-event.deltaY * 0.006), event.clientX - this.viewport.getBoundingClientRect().left);
      } else if (event.shiftKey && Math.abs(event.deltaY) > Math.abs(event.deltaX)) {
        const before = this.viewport.scrollLeft;
        this.viewport.scrollLeft += event.deltaY * (event.deltaMode === 1 ? 18 : 1);
        if (before !== this.viewport.scrollLeft) event.preventDefault();
      }
    }, { ...options, passive: false });
    this.viewport.addEventListener('pointerdown', event => {
      if (event.button !== 0 || event.pointerType === 'touch') return;
      this.drag = { id: event.pointerId, x: event.clientX, left: this.viewport.scrollLeft, active: false };
    }, options);
    this.viewport.addEventListener('pointermove', event => {
      if (!this.drag || this.drag.id !== event.pointerId) return;
      const dx = event.clientX - this.drag.x;
      if (!this.drag.active && Math.abs(dx) < 5) return;
      this.drag.active = true;
      this.viewport.setPointerCapture(event.pointerId);
      this.viewport.classList.add('dragging');
      this.viewport.scrollLeft = this.drag.left - dx;
      event.preventDefault();
    }, options);
    const finishDrag = () => {
      if (this.drag?.active) { this.suppressClick = true; setTimeout(() => { this.suppressClick = false; }, 0); }
      this.drag = null; this.viewport.classList.remove('dragging');
    };
    this.viewport.addEventListener('pointerup', finishDrag, options);
    this.viewport.addEventListener('pointercancel', finishDrag, options);
    this.viewport.addEventListener('lostpointercapture', finishDrag, options);
    window.addEventListener('pointerup', finishDrag, options);
    this.viewport.addEventListener('keydown', event => {
      if (event.target !== this.viewport) return;
      if (event.key === 'ArrowLeft') this.viewport.scrollLeft -= 160;
      else if (event.key === 'ArrowRight') this.viewport.scrollLeft += 160;
      else if (event.key === 'Home') this.viewport.scrollLeft = 0;
      else if (event.key === 'End') this.latest();
      else if (['+', '='].includes(event.key)) this.zoom(this.scale * 1.45);
      else if (event.key === '-') this.zoom(this.scale / 1.45);
      else return;
      event.preventDefault();
    }, options);
    document.addEventListener('keydown', event => { if (event.key === 'Escape' && this.root.classList.contains('axis-expanded') && !document.querySelector('dialog[open]')) this.expand(); }, options);
  }

  destroy() {
    if (this.root.classList.contains('axis-expanded')) document.body.style.overflow = this.previousOverflow ?? '';
    cancelAnimationFrame(this.drawFrame);
    this.abort.abort(); this.drawAbort?.abort(); this.legendAbort?.abort(); this.observer.disconnect();
  }
}
