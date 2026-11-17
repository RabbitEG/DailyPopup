import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { isDate } from './time.mjs';
import { writeJson, log } from './storage.mjs';

export const timelineKinds = ['events', 'models'];

function requireValue(condition, message) {
  if (!condition) throw new Error(message);
}

function isMonth(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}$/.test(value) && isDate(`${value}-01`);
}

export function validateTimeline(data, expectedKind) {
  requireValue(data && typeof data === 'object', '历史时间线不是有效的 JSON 对象');
  requireValue(typeof data.schema_version === 'string' && /^1\.\d+$/.test(data.schema_version), '暂不支持此历史时间线格式版本');
  requireValue(timelineKinds.includes(data.kind) && (!expectedKind || data.kind === expectedKind), '历史时间线类型与文件不一致');
  requireValue(typeof data.title === 'string' && data.title.trim(), '历史时间线缺少标题');
  requireValue(isDate(data.as_of), '历史资料截止日期无效');
  requireValue(data.coverage && isDate(data.coverage.start) && isDate(data.coverage.end)
    && data.coverage.start <= data.coverage.end && typeof data.coverage.scope === 'string', '历史资料覆盖范围无效');
  requireValue(data.notes == null || (Array.isArray(data.notes) && data.notes.every(note => typeof note === 'string')), '历史资料说明格式无效');
  requireValue(Array.isArray(data.months), '历史时间线月份无效');
  const months = new Set();
  const ids = new Set();
  for (const group of data.months) {
    requireValue(group && isMonth(group.month) && Array.isArray(group.items), '历史时间线月份格式无效');
    requireValue(!months.has(group.month), '历史时间线月份重复');
    months.add(group.month);
    for (const item of group.items) {
      requireValue(item && typeof item.id === 'string' && item.id.trim() && typeof item.summary === 'string', '历史条目缺少必要字段');
      requireValue(!ids.has(item.id), '历史条目 ID 重复');
      ids.add(item.id);
      requireValue(item.date_precision === 'day' ? isDate(item.date) : item.date_precision === 'month' && isMonth(item.date), '历史条目的日期或精度无效');
      requireValue(item.date.slice(0, 7) === group.month, '历史条目日期与所属月份不一致');
      for (const field of ['title', 'significance', 'category', 'organization', 'family', 'model_name', 'milestone', 'access', 'license', 'caveat']) {
        requireValue(item[field] == null || typeof item[field] === 'string', `历史条目 ${field} 字段无效`);
      }
      requireValue(Array.isArray(item.sources) && item.sources.length > 0, '历史条目缺少原始来源');
      for (const source of item.sources) {
        requireValue(source && typeof source.title === 'string' && typeof source.url === 'string', '历史来源格式无效');
        let url;
        try { url = new URL(source.url); } catch { throw new Error('历史来源链接无效'); }
        requireValue(['https:', 'http:'].includes(url.protocol) && !url.username && !url.password, '历史来源必须使用 HTTP 或 HTTPS');
      }
    }
  }
  return data;
}

export class TimelineRepository {
  constructor(config) {
    this.config = config;
    this.records = new Map();
  }

  async load() {
    const records = new Map();
    for (const kind of timelineKinds) {
      const result = { kind, timeline: null, source: null, dataErrors: [] };
      const cachedFile = path.join(this.config.dataDirectory, 'cache', 'history', `${kind}.json`);
      // A malformed/missing snapshot never replaces a previously validated cache.
      for (const [file, source] of [[cachedFile, 'cache'], [path.join(this.config.repositoryPath, 'history', `${kind}.json`), 'repository']]) {
        try {
          const data = validateTimeline(JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, '')), kind);
          result.timeline = data;
          result.source = source;
          if (source === 'repository') {
            try { await writeJson(cachedFile, data); }
            catch (error) { await log(this.config.dataDirectory, 'timeline-cache-error', `${kind}: ${error.message}`); }
          }
        } catch (error) {
          if (error.code !== 'ENOENT') {
            result.dataErrors.push(`${source === 'cache' ? '缓存' : '仓库'} ${kind}.json：${error.message}`);
            await log(this.config.dataDirectory, 'timeline-data-error', `${file}: ${error.message}`);
          }
        }
      }
      records.set(kind, result);
    }
    this.records = records;
  }

  snapshot(kind) {
    if (!timelineKinds.includes(kind)) throw new Error('不支持的历史时间线类型');
    const result = this.records.get(kind) ?? { kind, timeline: null, source: null, dataErrors: [] };
    return { ...result, status: result.timeline ? 'available' : 'unavailable' };
  }
}
