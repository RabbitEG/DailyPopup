import { businessDigest } from './business.mjs';
import { renderPage } from './site.mjs';
import { buildTopics, topicResponse } from './topics.mjs';
import http from 'node:http';
import path from 'node:path';
import { readFile, realpath, stat } from 'node:fs/promises';
import { imagePath } from '../public/feed.mjs';
import { BriefingRepository } from './repository.mjs';
import { DailyGate } from './gate.mjs';
import { openBrowser } from './browser.mjs';
import { log } from './storage.mjs';
import { createResearchPaperLookup } from './research.mjs';

const assets = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/index.html', ['index.html', 'text/html; charset=utf-8']],
  ['/site.js', ['site.js', 'text/javascript; charset=utf-8']],
  ['/site.css', ['site.css', 'text/css; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/business.mjs', ['business.mjs', 'text/javascript; charset=utf-8']],
  ['/feed.mjs', ['feed.mjs', 'text/javascript; charset=utf-8']],
  ['/portal.js', ['portal.js', 'text/javascript; charset=utf-8']],
  ['/portal.css', ['portal.css', 'text/css; charset=utf-8']],
  ['/feed.css', ['feed.css', 'text/css; charset=utf-8']],
  ['/WORKALLDAYSTOP.png', ['WORKALLDAYSTOP.png', 'image/png']],
  ['/history/events', ['timeline.html', 'text/html; charset=utf-8']],
  ['/history/models', ['timeline.html', 'text/html; charset=utf-8']],
  ['/timeline.js', ['timeline.js', 'text/javascript; charset=utf-8']],
  ['/timeline-data.mjs', ['timeline-data.mjs', 'text/javascript; charset=utf-8']],
  ['/timeline.css', ['timeline.css', 'text/css; charset=utf-8']],
  ['/axis-chart.mjs', ['axis-chart.mjs', 'text/javascript; charset=utf-8']],
  ['/axis-layout.mjs', ['axis-layout.mjs', 'text/javascript; charset=utf-8']],
  ['/axis.css', ['axis.css', 'text/css; charset=utf-8']],
  ['/research', ['research.html', 'text/html; charset=utf-8']],
  ['/research.js', ['research.js', 'text/javascript; charset=utf-8']],
  ['/research-metrics.mjs', ['research-metrics.mjs', 'text/javascript; charset=utf-8']],
  ['/research.css', ['research.css', 'text/css; charset=utf-8']],
  ['/research-data.json', ['research-data.json', 'application/json; charset=utf-8']],
  ['/style.css', ['style.css', 'text/css; charset=utf-8']],
  ['/icon.svg', ['icon.svg', 'image/svg+xml']]
]);

export async function createApplication(config, dependencies = {}) {
  const repository = dependencies.repository ?? new BriefingRepository(config);
  const gate = dependencies.gate ?? new DailyGate(config.dataDirectory);
  const browser = dependencies.openBrowser ?? openBrowser;
  const lookupPapers = createResearchPaperLookup(config.root, dependencies.researchFetch);
  const now = dependencies.now ?? Date.now;
  const startInterval = dependencies.setInterval ?? setInterval;
  const stopInterval = dependencies.clearInterval ?? clearInterval;
  await repository.initialize();
  let refreshing = null;
  let lastRefresh = 0;
  let lastLaunch = 0;
  let closed = false;
  let actualPort = config.port;
  let backgroundTimer = null;
  let failedRefreshes = 0;

  function refresh(force = false) {
    if (closed) return Promise.resolve(repository.syncStatus);
    if (refreshing) return refreshing;
    if (!force && now() - lastRefresh < 60000) return Promise.resolve(repository.syncStatus);
    lastRefresh = now();
    refreshing = repository.sync().then(result => {
      failedRefreshes = result.state === 'offline' ? Math.min(failedRefreshes + 1, 4) : 0;
      return result;
    }, error => {
      failedRefreshes = Math.min(failedRefreshes + 1, 4);
      throw error;
    }).finally(() => { refreshing = null; });
    return refreshing;
  }

  async function backgroundRefresh() {
    if (closed || refreshing) return;
    const snapshot = repository.snapshot();
    const failed = failedRefreshes > 0 || repository.syncStatus.state === 'offline';
    if (!failed && snapshot.status === 'today' && snapshot.source !== 'fallback') return;
    // Retry failed connections after 1, 2, 4, then at most 5 minutes.
    // Keep checking for the official edition even when a local edition is ready.
    const delay = failed ? Math.min(2 ** Math.max(0, failedRefreshes - 1), 5) * 60000 : 300000;
    if (now() - lastRefresh < delay) return;
    try { await refresh(); }
    catch (error) { await log(config.dataDirectory, 'background-sync-failed', error.message); }
  }

  function stopBackgroundRefresh() {
    if (backgroundTimer !== null) stopInterval(backgroundTimer);
    backgroundTimer = null;
  }

  async function launch(mode) {
    const claim = mode === 'startup' ? await gate.claim() : { opened: true };
    if (!claim.opened) {
      await log(config.dataDirectory, 'launch-skipped', `${claim.day} ${claim.reason}`);
      return claim;
    }
    if (mode === 'open' && Date.now() - lastLaunch < 1500) return { opened: false, reason: 'already-opening' };
    lastLaunch = Date.now();
    try {
      await refresh();
      const suffix = claim.token ? `/?launch=${claim.token}` : '/';
      await browser(`http://${config.host}:${actualPort}${suffix}`);
      await log(config.dataDirectory, 'window-opened', `${mode} ${claim.day ?? ''}`);
      return { opened: true, day: claim.day ?? repository.snapshot().businessDate };
    } catch (error) {
      if (claim.token) await gate.release(claim.token);
      throw error;
    }
  }

  async function jsonBody(request) {
    if (!request.headers['content-type']?.startsWith('application/json')) throw new Error('请求必须使用 JSON');
    let body = '';
    for await (const chunk of request) {
      body += chunk;
      if (body.length > 4096) throw new Error('请求过大');
    }
    return JSON.parse(body || '{}');
  }

  const server = http.createServer(async (request, response) => {
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    const send = (status, value) => {
      response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
      response.end(JSON.stringify(value));
    };
    try {
      const allowedHosts = [`127.0.0.1:${actualPort}`, `localhost:${actualPort}`];
      if (!allowedHosts.includes(request.headers.host)) return send(403, { error: '只允许本机访问' });
      const origin = request.headers.origin;
      if ((origin && !allowedHosts.some(host => origin === `http://${host}`)) || request.headers['sec-fetch-site'] === 'cross-site') {
        return send(403, { error: '不允许跨站请求' });
      }
      const url = new URL(request.url, `http://127.0.0.1:${actualPort}`);
      if (request.method === 'GET' && url.pathname === '/api/health') return send(200, { application: 'DailyPopup', version: '1.2.0', root: config.root, pid: process.pid });
      if (request.method === 'GET' && url.pathname === '/api/timeline') return send(200, repository.timelineSnapshot(url.searchParams.get('kind') || 'events'));
      if (request.method === 'GET' && url.pathname === '/api/research/papers') return send(200, await lookupPapers(url.searchParams));
      if (request.method === 'GET' && ['/api/topics', '/api/business'].includes(url.pathname)) {
        const snapshot = repository.snapshot(url.searchParams.get('date') || undefined);
        const issues = [...repository.records.values()].map(record => record.data);
        const day = snapshot.requestedDate ?? snapshot.businessDate;
        if (url.pathname === '/api/business') return send(200, businessDigest(issues, day));
        const topics = buildTopics(issues, day);
        const result = topicResponse(topics, url.searchParams.get('id'));
        return result ? send(200, result) : send(404, { error: '该日期尚未收录这个专题' });
      }
      if (request.method === 'GET' && url.pathname === '/api/briefing') {
        const snapshot = repository.snapshot(url.searchParams.get('date') || undefined);
        const state = await gate.state();
        return send(200, { ...snapshot, display: { lastShownDay: state.lastShownDay ?? null }, refreshInProgress: Boolean(refreshing) });
      }
      if (request.method === 'POST') {
        if (request.headers['x-dailypopup-request'] !== '1') return send(403, { error: '请求缺少本机应用标记' });
        const body = await jsonBody(request);
        if (url.pathname === '/api/refresh') {
          // Limit repeated clicks; all concurrent clients share one Git operation.
          if (body.kind !== undefined) repository.timelineSnapshot(body.kind);
          await refresh();
          return send(200, body.kind === undefined ? repository.snapshot(body.date || undefined) : repository.timelineSnapshot(body.kind));
        }
        if (url.pathname === '/api/seen') return send(200, { recorded: await gate.acknowledge(body.token) });
        if (url.pathname === '/api/launch') {
          if (!['startup', 'open'].includes(body.mode)) return send(400, { error: '无效的启动模式' });
          return send(200, await launch(body.mode));
        }
        if (url.pathname === '/api/shutdown') {
          send(200, { stopped: true });
          closed = true;
          stopBackgroundRefresh();
          server.close();
          return;
        }
        return send(404, { error: '接口不存在' });
      }
      if (!['GET', 'HEAD'].includes(request.method)) return send(405, { error: '不支持此请求方法' });
      if (url.pathname.startsWith('/media/')) {
        const file = imagePath(url.pathname.slice(1), url.pathname.split('/')[2]);
        if (!file || !config.repositoryPath) return send(404, { error: '配图不存在' });
        const root = await realpath(config.repositoryPath);
        const expected = path.join(root, file);
        const resolved = await realpath(expected).catch(() => null);
        if (resolved !== expected) return send(404, { error: '配图不可用' });
        const info = await stat(resolved);
        if (!info.isFile() || info.size > 2097152) return send(404, { error: '配图不可用' });
        const type = file.endsWith('.jpg') ? 'image/jpeg' : 'image/' + path.extname(file).slice(1);
        const bytes = request.method === 'HEAD' ? undefined : await readFile(resolved);
        response.writeHead(200, { 'Content-Type': type });
        return response.end(bytes);
      }
      const asset = assets.get(url.pathname);
      if (!asset) return send(404, { error: '页面不存在' });
      const directory = path.join(config.root, 'public');
      let buffer = await readFile(path.join(directory, asset[0]));
      if (asset[0].endsWith('.html')) buffer = Buffer.from(await renderPage(directory, asset[0], buffer.toString('utf8')));
      response.writeHead(200, { 'Content-Type': asset[1], 'Content-Length': buffer.length });
      response.end(request.method === 'HEAD' ? undefined : buffer);
    } catch (error) {
      await log(config.dataDirectory, 'request-error', error.message);
      if (!response.headersSent) send(400, { error: error.message });
      else response.end();
    }
  });
  server.requestTimeout = 65000;
  server.headersTimeout = 15000;

  return {
    server, repository, gate, launch, refresh,
    async listen() {
      await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(config.port, config.host, resolve);
      });
      actualPort = server.address().port;
      backgroundTimer = startInterval(backgroundRefresh, 60000);
      backgroundTimer.unref?.();
      return `http://${config.host}:${actualPort}`;
    },
    async close() {
      if (closed) return;
      closed = true;
      stopBackgroundRefresh();
      await new Promise(resolve => server.close(resolve));
    }
  };
}
