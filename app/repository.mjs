import { readdir, readFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import { validateBriefing, selectBriefing } from './briefing.mjs';
import { readJson, writeJson, log } from './storage.mjs';
import { businessDate, dayWindow, isDate } from './time.mjs';
import { TimelineRepository } from './timeline.mjs';

const execute = promisify(execFile);

export class BriefingRepository {
  constructor(config, clock = () => new Date()) {
    this.config = config;
    this.clock = clock;
    this.records = new Map();
    this.syncStatus = { state: 'local', checkedAt: null, lastSuccessAt: null, message: '正在使用本地晨报' };
    this.pendingSync = null;
    this.dataErrors = [];
    this.timelines = new TimelineRepository(config);
  }

  async load() {
    const records = new Map();
    const errors = [];
    const cacheDirectory = path.join(this.config.dataDirectory, 'cache');
    const loadFile = async (file, source, expectedDate) => {
      try {
        const data = validateBriefing(JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, '')));
        if (expectedDate && data.date !== expectedDate) throw new Error('归档文件名与晨报日期不一致');
        records.set(data.date, { data, source });
        if (source === 'repository') await writeJson(path.join(cacheDirectory, `${data.date}.json`), data);
      } catch (error) {
        if (error.code !== 'ENOENT') {
          errors.push(`${path.basename(file)}：${error.message}`);
          await log(this.config.dataDirectory, 'data-error', `${file}: ${error.message}`);
        }
      }
    };
    for (const name of await readdir(cacheDirectory).catch(() => [])) {
      if (/^\d{4}-\d{2}-\d{2}\.json$/.test(name)) await loadFile(path.join(cacheDirectory, name), 'cache', name.slice(0, 10));
    }
    const archiveDirectory = path.join(this.config.repositoryPath, 'briefings');
    for (const name of (await readdir(archiveDirectory).catch(() => [])).sort()) {
      if (/^\d{4}-\d{2}-\d{2}\.json$/.test(name)) await loadFile(path.join(archiveDirectory, name), 'repository', name.slice(0, 10));
    }
    // latest.json is authoritative, including during separate JSON/Markdown commits.
    await loadFile(path.join(this.config.repositoryPath, 'latest.json'), 'repository');
    this.records = records;
    this.dataErrors = errors;
    await this.timelines.load();
  }

  async sync() {
    if (this.pendingSync) return this.pendingSync;
    this.pendingSync = this.performSync().finally(() => { this.pendingSync = null; });
    return this.pendingSync;
  }

  async performSync() {
    this.syncStatus = { ...this.syncStatus, state: 'syncing', message: '正在同步 DailyAI' };
    try {
      await execute(this.config.gitPath ?? 'git', ['-C', this.config.repositoryPath, 'pull', '--ff-only'], {
        windowsHide: true,
        timeout: this.config.syncTimeoutMs,
        maxBuffer: 1024 * 1024,
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'Never' }
      });
      const at = this.clock().toISOString();
      this.syncStatus = { state: 'online', checkedAt: at, lastSuccessAt: at, message: '已同步 DailyAI' };
      await log(this.config.dataDirectory, 'sync-ok');
    } catch (error) {
      this.syncStatus = { ...this.syncStatus, state: 'offline', checkedAt: this.clock().toISOString(), message: '同步未完成，正在使用本地已保存的晨报' };
      await log(this.config.dataDirectory, 'sync-failed', error.message);
    }
    await this.load();
    await writeJson(path.join(this.config.dataDirectory, 'sync-state.json'), this.syncStatus);
    return this.syncStatus;
  }

  async initialize() {
    const previous = await readJson(path.join(this.config.dataDirectory, 'sync-state.json'));
    if (previous?.lastSuccessAt) this.syncStatus.lastSuccessAt = previous.lastSuccessAt;
    await this.load();
  }

  snapshot(requestedDate) {
    const now = this.clock();
    const day = businessDate(now);
    if (requestedDate && (!isDate(requestedDate) || requestedDate > day)) throw new Error('请选择有效且不晚于当前阅读日的日期');
    const date = requestedDate ?? day;
    const briefing = selectBriefing([...this.records.values()].map(record => record.data), date, Boolean(requestedDate));
    return {
      businessDate: day,
      window: dayWindow(day),
      serverTime: now.toISOString(),
      requestedDate: requestedDate ?? null,
      briefing,
      status: briefing ? (briefing.date === day ? 'today' : (requestedDate ? 'archive' : 'stale')) : 'unavailable',
      source: briefing ? this.records.get(briefing.date).source : null,
      availableDates: [...this.records.keys()].filter(value => value <= day).sort().reverse(),
      sync: { ...this.syncStatus },
      dataErrors: this.dataErrors
    };
  }

  timelineSnapshot(kind) {
    return { ...this.timelines.snapshot(kind), sync: { ...this.syncStatus } };
  }
}
