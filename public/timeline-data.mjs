export const labels = {
  category: { research: '研究进展', academia: '学术动态', ecosystem: '工具与生态', industry: '业界动态', policy: '政策与公共议题' },
  milestone: { preview: '预览发布', product_release: '产品上线', api_release: 'API 上线', weights_release: '权重发布' },
  access: { open_weights: '开放权重', proprietary: '闭源 / 受控访问', mixed: '混合开放', unknown: '未确认' }
};

export const filterFields = {
  events: [{ key: 'category', title: '事件类别' }],
  models: [
    { key: 'organization', title: '发布机构' }, { key: 'family', title: '模型系列' },
    { key: 'model_name', title: '模型名称' }, { key: 'milestone', title: '发布阶段' },
    { key: 'access', title: '开放状态' }, { key: 'license', title: '模型许可' }
  ]
};

export function fieldLabel(key, value) {
  if (value == null || value === '') return key === 'license' ? '未核验' : '未注明';
  return labels[key]?.[value] ?? value;
}

export function monthLabel(month) {
  const [year, number] = month.split('-');
  return `${year} 年 ${Number(number)} 月`;
}

export function timelineDate(item) {
  // Preserve the source's calendar date, including month-only precision.
  return item.date_precision === 'month' ? `${monthLabel(item.date)}（日期精确到月）` : item.date;
}

export function timelineFacets(timeline, key) {
  const values = new Set(timeline.months.flatMap(group => group.items).map(item => item[key] ?? null));
  return [...values].sort((a, b) => fieldLabel(key, a).localeCompare(fieldLabel(key, b), 'zh-CN'))
    .map(value => ({ value: JSON.stringify(value), label: fieldLabel(key, value) }));
}

const organizationSearchNames = {
  'Moonshot AI': 'Moonshot 月之暗面 Kimi',
  'Tencent HY': 'Tencent 腾讯 腾讯混元 混元 Hunyuan HY'
};

export function filterTimeline(timeline, filters = {}) {
  const keys = (filterFields[timeline.kind] ?? []).map(field => field.key);
  const query = (filters.query ?? '').trim().toLocaleLowerCase();
  const hasItemFilters = Boolean(query || keys.some(key => filters[key]));
  const direction = filters.order === 'asc' ? 1 : -1;
  return timeline.months.filter(group => (!filters.year || group.month.startsWith(`${filters.year}-`)) && (!filters.month || group.month === filters.month))
    .map(group => ({
      month: group.month,
      originalCount: group.items.length,
      items: group.items.filter(item => {
        if (keys.some(key => filters[key] && JSON.stringify(item[key] ?? null) !== filters[key])) return false;
        if (!query) return true;
        return [item.title, item.summary, item.significance, item.caveat, item.date, organizationSearchNames[item.organization],
          ...['category', 'organization', 'family', 'model_name', 'milestone', 'access', 'license'].map(key => fieldLabel(key, item[key])),
          ...item.sources.map(source => source.title)].filter(Boolean).join(' ').toLocaleLowerCase().includes(query);
      }).sort((a, b) => direction * a.date.localeCompare(b.date) || a.id.localeCompare(b.id))
    }))
    .filter(group => group.items.length || !hasItemFilters)
    .sort((a, b) => direction * a.month.localeCompare(b.month));
}

// Presentation only: keep the complete source records and their original dates.
// Recognize supplementary variants conservatively; new, unrecognized models stay visible.
const supplementaryModels = {
  OpenAI: /^(?:o3-mini|o[13]-pro|codex-mini-latest|GPT-5 Pro|GPT-5\.1-Codex \/ Codex-mini|GPT-5\.3-Codex-Spark)$|deep-research|^GPT-\d+(?:\.\d+)? mini\b/i,
  Anthropic: /^Claude Haiku\b|^Claude Opus 4\.1$/i,
  DeepSeek: /-\d{4}$|-Terminus$|-Speciale$|-Vision-Exp$|^DeepSeek-R1-Lite$/i,
  Google: /^Gemini[^/]*Flash-Lite(?: Preview)?$|^Gemini .*Flash Thinking\b|^Gemini .*Computer Use\b|^Gemini .*Preview \d|^Gemma 4 12B$/i,
  'Alibaba Qwen': /^Qwen3-(?:235B|30B|4B)\b|^Qwen2\.5-VL-32B$|^Qwen3-VL-(?:30B)\b|^Qwen3-VL (?:2B|4B)\b|^Qwen3\.[5-8]-(?:Plus|Flash)$/i,
  'Z.ai': /^GLM-\d+(?:\.\d+)?-Flash$/i,
  'Moonshot AI': /^Kimi-K2-Instruct-\d{4}$|^Kimi-VL.*-\d{4}$|^Kimi K2 Turbo\b/i,
  'Tencent HY': /^Hunyuan-(?:Lite-Vision|Standard-Vision|TurboS-LongText|TurboS-Vision-Video)\b|^Hunyuan Dense\b|^Hunyuan-.*-\d{8}$/i
};

function releaseKeys(item) {
  // Bundled mini / nano / Pro variants share the leading model's release.
  const key = (item.model_name ?? '').split(' / ')[0].toLocaleLowerCase()
    .replace(/(?:[ -](?:preview|experimental|exp))+$/, '').replace(/[\s-]+/g, '');
  // Gemini Pro / Flash bundles contain two primary models, each with its own preview.
  return item.organization === 'Google' && /^Gemini [\d.]+ Pro \/ Flash$/.test(item.model_name ?? '')
    ? [key, key.replace(/pro$/, 'flash')] : [key];
}

export function modelDetailIds(items) {
  const detailIds = new Set();
  const releases = new Map();
  for (const item of items) {
    if (supplementaryModels[item.organization]?.test(item.model_name ?? '')) {
      detailIds.add(item.id);
      continue;
    }
    for (const name of releaseKeys(item).filter(Boolean)) {
      const key = `${item.organization ?? ''}:${name}`;
      if (!releases.has(key)) releases.set(key, []);
      releases.get(key).push(item);
    }
  }
  const primaryIds = new Set();
  for (const records of releases.values()) {
    // Prefer the first stable release. A preview with no stable counterpart stays visible.
    records.sort((a, b) => Number(a.milestone === 'preview') - Number(b.milestone === 'preview')
      || a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
    primaryIds.add(records[0].id);
  }
  for (const records of releases.values()) {
    for (const record of records) if (!primaryIds.has(record.id)) detailIds.add(record.id);
  }
  return detailIds;
}

export function foldModelTimeline(items, { detailIds, expanded = new Set(), filters = {} } = {}) {
  // Explicit searches and detailed filters must also find folded records.
  const searching = Boolean((filters.query ?? '').trim()
    || ['family', 'model_name', 'milestone', 'access', 'license'].some(key => filters[key]));
  detailIds ??= modelDetailIds(items);
  const companies = new Map();
  const visible = [];
  for (const item of items) {
    const key = item.organization || '未注明';
    if (!companies.has(key)) companies.set(key, { key, total: 0, details: 0, hidden: 0, expanded: expanded.has(key) });
    const company = companies.get(key);
    company.total++;
    const detail = detailIds.has(item.id);
    if (detail) company.details++;
    if (detail && !searching && !company.expanded) company.hidden++;
    else visible.push(item);
  }
  return {
    items: visible, companies: [...companies.values()], searching,
    hidden: items.length - visible.length,
    details: [...companies.values()].reduce((sum, company) => sum + company.details, 0)
  };
}
