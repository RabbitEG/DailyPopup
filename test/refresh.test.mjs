import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createApplication } from '../app/server.mjs';
import { DailyGate } from '../app/gate.mjs';
import { businessDate } from '../app/time.mjs';
import { root } from '../app/config.mjs';

const minute = 60000;

async function setup(t, update) {
  let time = Date.parse('2026-11-25T09:00:00+08:00');
  let tick;
  let calls = 0;
  let stopped = 0;
  const directory = await mkdtemp(path.join(os.tmpdir(), 'dailypopup-refresh-'));
  const repository = {
    date: '2026-11-24', syncStatus: { state: 'local' },
    initialize: async () => {},
    async sync() {
      const result = await update(++calls, repository);
      repository.syncStatus = result;
      return result;
    },
    snapshot() {
      const day = businessDate(new Date(time));
      return { businessDate: day, status: this.date === day ? 'today' : 'stale', briefing: { date: this.date }, source: this.source };
    }
  };
  const gate = new DailyGate(directory, () => new Date(time));
  const claim = await gate.claim();
  await gate.acknowledge(claim.token);
  const stateFile = path.join(directory, 'display-state.json');
  const before = await readFile(stateFile, 'utf8');
  const app = await createApplication({ root, dataDirectory: directory, host: '127.0.0.1', port: 0 }, {
    repository, gate, now: () => time,
    openBrowser: () => { assert.fail('Background updates must not open a window'); },
    setInterval(callback, delay) {
      assert.equal(delay, minute);
      tick = callback;
      return { unref() {} };
    },
    clearInterval() { stopped++; }
  });
  const base = await app.listen();
  t.after(() => app.close());
  return {
    app, repository, base, calls: () => calls, stopped: () => stopped,
    async advance(ms) { time += ms; await tick(); },
    async assertDisplayUnchanged() { assert.equal(await readFile(stateFile, 'utf8'), before); }
  };
}

test('a failed startup sync automatically recovers today without reopening or consuming the popup', async t => {
  const runtime = await setup(t, (attempt, repository) => {
    if (attempt === 1) return { state: 'offline' };
    repository.date = '2026-11-25';
    return { state: 'online' };
  });
  await runtime.app.refresh();
  assert.equal(runtime.repository.snapshot().status, 'stale');
  await runtime.advance(minute - 1);
  assert.equal(runtime.calls(), 1);
  await runtime.advance(1);
  assert.equal(runtime.calls(), 2);
  assert.equal(runtime.repository.snapshot().status, 'today');
  await runtime.advance(60 * minute);
  assert.equal(runtime.calls(), 2, 'stop polling once today is available');
  await runtime.assertDisplayUnchanged();
});

test('repeated failures back off to five minutes and a manual sync still works', async t => {
  const runtime = await setup(t, () => ({ state: 'offline' }));
  await runtime.app.refresh();
  for (const [delay, expected] of [[1, 2], [2, 3], [4, 4], [5, 5], [5, 6]]) {
    await runtime.advance(delay * minute - 1);
    assert.equal(runtime.calls(), expected - 1);
    await runtime.advance(1);
    assert.equal(runtime.calls(), expected);
  }
  await runtime.advance(minute);
  assert.equal(runtime.calls(), 6);
  await runtime.app.refresh();
  assert.equal(runtime.calls(), 7, 'manual retry need not wait for background backoff');
  await runtime.assertDisplayUnchanged();
});

test('a missing edition is checked again and the next 04:00 reading day resumes background updates', async t => {
  const runtime = await setup(t, (attempt, repository) => {
    if (attempt > 1) repository.date = repository.snapshot().businessDate;
    return { state: 'online' };
  });
  await runtime.app.refresh();
  await runtime.advance(4 * minute);
  assert.equal(runtime.calls(), 1);
  await runtime.advance(minute);
  assert.equal(runtime.calls(), 2);
  assert.equal(runtime.repository.snapshot().briefing.date, '2026-11-25');
  // 09:05 today -> 03:59:59 tomorrow remains the same reading day.
  await runtime.advance((18 * 60 + 54) * minute + 59000);
  assert.equal(runtime.calls(), 2);
  await runtime.advance(1000);
  assert.equal(runtime.calls(), 3);
  assert.equal(runtime.repository.snapshot().briefing.date, '2026-11-26');
  await runtime.assertDisplayUnchanged();
});

test('background and manual refreshes share an in-flight sync, and shutdown cancels retries', async t => {
  let finish;
  const runtime = await setup(t, () => new Promise(resolve => { finish = resolve; }));
  const pending = runtime.app.refresh();
  await runtime.advance(10 * minute);
  assert.equal(runtime.calls(), 1);
  assert.equal(runtime.app.refresh(), pending);
  finish({ state: 'offline' });
  await pending;
  const response = await fetch(`${runtime.base}/api/shutdown`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-DailyPopup-Request': '1' }, body: '{}'
  });
  assert.equal(response.status, 200);
  assert.equal(runtime.stopped(), 1);
  await runtime.advance(10 * minute);
  assert.equal(runtime.calls(), 1);
  await runtime.assertDisplayUnchanged();
});

test('background sync keeps checking for DailyAI while a same-day fallback is displayed', async t => {
  const runtime = await setup(t, (attempt, repository) => {
    repository.date = '2026-11-25';
    repository.source = attempt === 1 ? 'fallback' : 'repository';
    return { state: 'online' };
  });
  await runtime.app.refresh();
  assert.equal(runtime.repository.snapshot().source, 'fallback');
  await runtime.advance(5 * minute);
  assert.equal(runtime.repository.snapshot().source, 'repository');
  await runtime.advance(5 * minute);
  assert.equal(runtime.calls(), 2);
  await runtime.assertDisplayUnchanged();
});
