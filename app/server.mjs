import http from 'node:http';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { BriefingRepository } from './repository.mjs';
import { DailyGate } from './gate.mjs';
import { openBrowser } from './browser.mjs';
import { log } from './storage.mjs';

const assets = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/index.html', ['index.html', 'text/html; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/history/events', ['timeline.html', 'text/html; charset=utf-8']],
  ['/history/models', ['timeline.html', 'text/html; charset=utf-8']],
  ['/timeline.js', ['timeline.js', 'text/javascript; charset=utf-8']],
  ['/timeline-data.mjs', ['timeline-data.mjs', 'text/javascript; charset=utf-8']],
  ['/timeline.css', ['timeline.css', 'text/css; charset=utf-8']],
  ['/style.css', ['style.css', 'text/css; charset=utf-8']],
  ['/icon.svg', ['icon.svg', 'image/svg+xml']]
]);

export async function createApplication(config, dependencies = {}) {
  const repository = dependencies.repository ?? new BriefingRepository(config);
  const gate = dependencies.gate ?? new DailyGate(config.dataDirectory);
  const browser = dependencies.openBrowser ?? openBrowser;
  await repository.initialize();
  let refreshing = null;
  let lastRefresh = 0;
  let lastLaunch = 0;
  let closed = false;
  let actualPort = config.port;

  function refresh(force = false) {
    if (refreshing) return refreshing;
    if (!force && Date.now() - lastRefresh < 60000) return Promise.resolve(repository.syncStatus);
    lastRefresh = Date.now();
    refreshing = repository.sync().finally(() => { refreshing = null; });
    return refreshing;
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
      if (request.method === 'GET' && url.pathname === '/api/health') return send(200, { application: 'DailyPopup', version: '1.1.0', root: config.root, pid: process.pid });
      if (request.method === 'GET' && url.pathname === '/api/timeline') return send(200, repository.timelineSnapshot(url.searchParams.get('kind') || 'events'));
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
          server.close();
          return;
        }
        return send(404, { error: '接口不存在' });
      }
      if (!['GET', 'HEAD'].includes(request.method)) return send(405, { error: '不支持此请求方法' });
      const asset = assets.get(url.pathname);
      if (!asset) return send(404, { error: '页面不存在' });
      const buffer = await readFile(path.join(config.root, 'public', asset[0]));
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
      return `http://${config.host}:${actualPort}`;
    },
    async close() {
      if (closed) return;
      closed = true;
      await new Promise(resolve => server.close(resolve));
    }
  };
}
