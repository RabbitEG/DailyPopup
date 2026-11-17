import { isDate } from './time.mjs';

function requireValue(condition, message) {
  if (!condition) throw new Error(message);
}

function string(value) { return typeof value === 'string'; }
function timestamp(value) {
  return string(value) && /T.*(?:Z|[+-]\d{2}:\d{2})$/.test(value) && Number.isFinite(Date.parse(value));
}

export function validateBriefing(data) {
  requireValue(data && typeof data === 'object', '晨报不是有效的 JSON 对象');
  requireValue(/^1\.\d+$/.test(data.schema_version), '暂不支持此晨报格式版本');
  requireValue(isDate(data.date), '晨报发行日期无效');
  requireValue(data.timezone === 'Asia/Shanghai', '晨报时区必须是 Asia/Shanghai');
  requireValue(timestamp(data.generated_at), '晨报生成时间必须包含时区');
  requireValue(string(data.title) && data.title.trim(), '晨报缺少标题');
  requireValue(data.coverage && string(data.coverage.note) && timestamp(data.coverage.end)
    && (data.coverage.start === null || timestamp(data.coverage.start)), '晨报采集范围无效');
  requireValue(Array.isArray(data.sections), '晨报栏目无效');
  const ids = new Set();
  for (const section of data.sections) {
    requireValue(section && string(section.id) && string(section.title) && Array.isArray(section.items), '晨报栏目格式无效');
    requireValue(!ids.has(section.id), '晨报栏目 ID 重复');
    ids.add(section.id);
    for (const item of section.items) {
      requireValue(item && ['id', 'headline', 'summary', 'why_it_matters'].every(key => string(item[key])), '晨报条目字段不完整');
      requireValue(item.event_date === null || isDate(item.event_date), '晨报事件日期无效');
      requireValue(item.caveat === undefined || string(item.caveat), '晨报注意事项无效');
      requireValue(Array.isArray(item.sources) && item.sources.length > 0, '晨报缺少原文来源');
      for (const source of item.sources) {
        requireValue(source && string(source.title) && string(source.url), '原文链接格式无效');
        let url;
        try { url = new URL(source.url); } catch { throw new Error('原文链接无效'); }
        requireValue(['https:', 'http:'].includes(url.protocol) && !url.username && !url.password, '原文链接必须使用 HTTP 或 HTTPS');
      }
    }
  }
  return data;
}

export function selectBriefing(briefings, targetDate, exact = false) {
  return briefings.filter(briefing => exact ? briefing.date === targetDate : briefing.date <= targetDate)
    .sort((a, b) => b.date.localeCompare(a.date) || b.generated_at.localeCompare(a.generated_at))[0] ?? null;
}
