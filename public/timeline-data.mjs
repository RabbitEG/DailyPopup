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
        return [item.title, item.summary, item.significance, item.caveat, item.date,
          ...['category', 'organization', 'family', 'model_name', 'milestone', 'access', 'license'].map(key => fieldLabel(key, item[key])),
          ...item.sources.map(source => source.title)].filter(Boolean).join(' ').toLocaleLowerCase().includes(query);
      }).sort((a, b) => direction * a.date.localeCompare(b.date) || a.id.localeCompare(b.id))
    }))
    .filter(group => group.items.length || !hasItemFilters)
    .sort((a, b) => direction * a.month.localeCompare(b.month));
}
