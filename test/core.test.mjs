import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, mkdir, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { businessDate, dayWindow, isDate } from '../app/time.mjs';
import { validateBriefing, selectBriefing } from '../app/briefing.mjs';
import { DailyGate } from '../app/gate.mjs';
import { BriefingRepository } from '../app/repository.mjs';
import { createApplication } from '../app/server.mjs';
import { root } from '../app/config.mjs';

function fixture(date = '2026-11-17') {
  return { schema_version: '1.0', date, timezone: 'Asia/Shanghai', generated_at: `${date}T08:00:00+08:00`, title: '测试晨报', coverage: { start: null, end: `${date}T08:00:00+08:00`, note: '测试数据' }, sections: [{ id: 'papers', title: '论文与研究', items: [{ id: 'one', headline: '一条新闻', summary: '摘要', why_it_matters: '理由', event_date: null, sources: [{ title: '原文', url: 'https://example.com/paper' }] }] }, { id: 'academia', title: '学术动态', items: [] }] };
}

async function temporaryDirectory() { return mkdtemp(path.join(os.tmpdir(), 'dailypopup-test-')); }

test('UTC+8 04:00 exact boundary, independent of the date input offset', () => {
  assert.equal(businessDate(new Date('2026-11-18T03:59:59.999+08:00')), '2026-11-17');
  assert.equal(businessDate(new Date('2026-11-18T04:00:00+08:00')), '2026-11-18');
  assert.equal(businessDate(new Date('2026-11-17T20:00:00Z')), '2026-11-18');
  assert.equal(businessDate(new Date('2026-11-17T12:00:00-08:00')), '2026-11-18');
  assert.equal(businessDate(new Date('2026-11-18T00:00:00+08:00')), '2026-11-17');
});

test('day rollover handles year, month and leap day boundaries', () => {
  assert.equal(businessDate(new Date('2027-01-01T03:59:59+08:00')), '2026-12-31');
  assert.equal(businessDate(new Date('2028-03-01T03:59:59+08:00')), '2028-02-29');
  assert.equal(businessDate(new Date('2026-03-01T03:59:59+08:00')), '2026-02-28');
  assert.deepEqual(dayWindow('2026-12-31'), { start: '2026-12-31T04:00:00+08:00', end: '2027-01-01T04:00:00+08:00' });
  assert.equal(isDate('2026-02-29'), false);
  assert.equal(isDate('2028-02-29'), true);
  assert.equal(isDate('../../etc/passwd'), false);
});

test('briefing validation preserves empty sections and unknown fields, rejects unsupported format and unsafe links', () => {
  const good = fixture();
  good.future_field = true;
  good.schema_version = '1.1';
  assert.equal(validateBriefing(good), good);
  const badVersion = fixture(); badVersion.schema_version = '2.0';
  assert.throws(() => validateBriefing(badVersion), /版本/);
  const badZone = fixture(); badZone.timezone = 'UTC';
  assert.throws(() => validateBriefing(badZone), /时区/);
  const badLink = fixture(); badLink.sections[0].items[0].sources[0].url = 'javascript:alert(1)';
  assert.throws(() => validateBriefing(badLink), /HTTP/);
  const badDate = fixture('2026-02-30');
  assert.throws(() => validateBriefing(badDate), /日期/);
});

test('before 04:00 select the prior edition and never use a future issue as today', () => {
  const records = [fixture('2026-11-18'), fixture('2026-11-16'), fixture('2026-11-17')];
  assert.equal(selectBriefing(records, '2026-11-17').date, '2026-11-17');
  assert.equal(selectBriefing(records, '2026-11-19').date, '2026-11-18');
  assert.equal(selectBriefing(records, '2026-11-15'), null);
  assert.equal(selectBriefing(records, '2026-11-19', true), null);
});

test('concurrent startup claims open once, acknowledge only the valid token, persist across restart', async () => {
  const directory = await temporaryDirectory();
  const now = () => new Date('2026-11-17T08:00:00+08:00');
  const gate = new DailyGate(directory, now);
  const results = await Promise.all(Array.from({ length: 8 }, () => gate.claim()));
  assert.equal(results.filter(result => result.opened).length, 1);
  assert.equal((await gate.state()).lastShownDay, undefined);
  assert.equal(await gate.acknowledge('invalid'), false);
  assert.equal(await gate.acknowledge(results.find(result => result.opened).token), true);
  const restarted = new DailyGate(directory, now);
  assert.equal((await restarted.claim()).reason, 'already-shown');
  assert.equal((await restarted.state()).lastShownDay, '2026-11-17');
});

test('04:00 unlocks the next day; failed and abandoned launches can retry', async () => {
  let time = new Date('2026-11-18T03:59:00+08:00');
  const gate = new DailyGate(await temporaryDirectory(), () => time);
  const first = await gate.claim();
  await gate.release(first.token);
  const retry = await gate.claim();
  assert.equal(retry.opened, true);
  assert.equal(await gate.acknowledge(retry.token), true);
  assert.equal((await gate.claim()).opened, false);
  time = new Date('2026-11-18T04:00:00+08:00');
  const nextDay = await gate.claim();
  assert.equal(nextDay.day, '2026-11-18');
  assert.equal(nextDay.opened, true);
  time = new Date('2026-11-18T04:02:01+08:00');
  assert.equal((await gate.claim()).opened, true);
});

test('a stale window acknowledgement cannot consume the new day', async () => {
  let time = new Date('2026-11-18T03:59:59+08:00');
  const gate = new DailyGate(await temporaryDirectory(), () => time);
  const claim = await gate.claim();
  time = new Date('2026-11-18T04:00:00+08:00');
  assert.equal(await gate.acknowledge(claim.token), false);
  assert.equal((await gate.claim()).opened, true);
});

test('repo cache survives invalid JSON and Git failures and labels old editions honestly', async () => {
  const directory = await temporaryDirectory();
  const repositoryPath = path.join(directory, 'repo');
  await mkdir(path.join(repositoryPath, 'briefings'), { recursive: true });
  await writeFile(path.join(repositoryPath, 'latest.json'), JSON.stringify(fixture()));
  const config = { repositoryPath, dataDirectory: path.join(directory, 'state'), syncTimeoutMs: 1000, gitPath: path.join(directory, 'missing-git.exe'), fallbackEnabled: false };
  const repository = new BriefingRepository(config, () => new Date('2026-11-18T08:00:00+08:00'));
  await repository.initialize();
  assert.equal(repository.snapshot().status, 'stale');
  assert.equal(repository.snapshot().briefing.date, '2026-11-17');
  await writeFile(path.join(repositoryPath, 'latest.json'), '{invalid');
  await repository.sync();
  assert.equal(repository.snapshot().sync.state, 'offline');
  assert.equal(repository.snapshot().source, 'cache');
  assert.equal(repository.snapshot().briefing.date, '2026-11-17');
  assert.ok(repository.snapshot().dataErrors.length);
  assert.equal(repository.snapshot('2026-11-16').briefing, null);
  assert.throws(() => repository.snapshot('2026-11-19'), /日期/);
});

test('latest.json supersedes same-date archive and future-only data stays unavailable before 04:00', async () => {
  const directory = await temporaryDirectory();
  const archive = path.join(directory, 'repo', 'briefings');
  await mkdir(archive, { recursive: true });
  const older = fixture(); older.title = 'archive';
  const latest = fixture(); latest.title = 'latest';
  await writeFile(path.join(archive, '2026-11-17.json'), JSON.stringify(older));
  await writeFile(path.join(directory, 'repo', 'latest.json'), JSON.stringify(latest));
  let time = new Date('2026-11-17T03:59:00+08:00');
  const repository = new BriefingRepository({ repositoryPath: path.join(directory, 'repo'), dataDirectory: path.join(directory, 'state') }, () => time);
  await repository.initialize();
  assert.equal(repository.snapshot().status, 'unavailable');
  assert.deepEqual(repository.snapshot().availableDates, []);
  time = new Date('2026-11-17T04:00:00+08:00');
  assert.equal(repository.snapshot().briefing.title, 'latest');
});

test('HTTP server, launch deduplication and browser failure recovery work end to end', async t => {
  const directory = await temporaryDirectory();
  const calls = [];
  let failBrowser = true;
  const data = fixture();
  const repository = {
    initialize: async () => {}, syncStatus: { state: 'online' },
    sync: async () => ({ state: 'online' }),
    snapshot: () => ({ businessDate: '2026-11-17', briefing: data, status: 'today', availableDates: ['2026-11-17'] })
  };
  const gate = new DailyGate(directory, () => new Date('2026-11-17T08:00:00+08:00'));
  const app = await createApplication({ root, dataDirectory: directory, host: '127.0.0.1', port: 0 }, {
    repository, gate, openBrowser: async url => { if (failBrowser) throw new Error('Browser unavailable'); calls.push(url); }
  });
  const base = await app.listen();
  t.after(() => app.close());
  const post = (route, body, extra = {}) => fetch(`${base}${route}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-DailyPopup-Request': '1', ...extra }, body: JSON.stringify(body) });
  assert.equal((await fetch(base)).status, 200);
  assert.match(await (await fetch(`${base}/app.js`)).text(), /textContent/);
  assert.equal((await (await fetch(`${base}/api/health`)).json()).application, 'DailyPopup');
  assert.equal((await fetch(`${base}/config.json`)).status, 404);
  const badHostStatus = await new Promise((resolve, reject) => {
    http.get(`${base}/api/briefing`, { headers: { Host: 'evil.example' } }, response => { response.resume(); resolve(response.statusCode); }).on('error', reject);
  });
  assert.equal(badHostStatus, 403);
  assert.equal((await post('/api/launch', { mode: 'startup' }, { Origin: 'https://evil.example' })).status, 403);
  assert.equal((await fetch(`${base}/api/refresh`, { method: 'POST', body: '{}' })).status, 403);
  assert.equal((await post('/api/launch', { mode: 'startup' })).status, 400);
  assert.equal((await gate.state()).pending, null);
  failBrowser = false;
  const responses = await Promise.all(Array.from({ length: 5 }, () => post('/api/launch', { mode: 'startup' }).then(response => response.json())));
  assert.equal(responses.filter(result => result.opened).length, 1);
  assert.equal(calls.length, 1);
  const token = new URL(calls[0]).searchParams.get('launch');
  assert.ok(token);
  assert.equal((await (await post('/api/seen', { token })).json()).recorded, true);
  assert.equal((await (await post('/api/launch', { mode: 'startup' })).json()).reason, 'already-shown');
  const state = JSON.parse(await readFile(path.join(directory, 'display-state.json'), 'utf8'));
  assert.equal(state.lastShownDay, '2026-11-17');
});
