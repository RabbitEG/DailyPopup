import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { validateBriefing } from '../app/briefing.mjs';
import { generateFallback } from '../app/fallback.mjs';
import { parseFeed, readFeed } from '../app/feed-reader.mjs';
import { BriefingRepository } from '../app/repository.mjs';
import { translateFallbackBriefing } from '../app/fallback-translation.mjs';

const day = '2026-12-08';
const now = new Date(`${day}T09:00:00+08:00`);
const article = (title, url, publishedAt) => ({ title, url, publishedAt, summary: 'A primary source summary.' });
const original = article('Already covered', 'https://arxiv.org/abs/2612.01001', '2026-12-06T23:30:00Z');
const papers = { name: 'Papers', url: 'https://example.org/atom', section: 'papers', limit: 4 };
const vendor = { name: 'Vendor', url: 'https://example.com/rss', section: 'industry', limit: 2 };

function edition(date, title, item = original) {
  const time = `${date}T07:30:00+08:00`;
  return {
    schema_version: '1.0', date, timezone: 'Asia/Shanghai', title, generated_at: time,
    coverage: { start: null, end: time, note: 'Fixture' },
    sections: [{ id: 'papers', title: '论文与研究', items: [{
      id: 'known', headline: item.title, summary: item.summary, why_it_matters: '', event_date: date,
      sources: [{ title: item.title, url: item.url }]
    }] }]
  };
}

test('RSS and Atom preserve actual dates and links, safely handle markup, and reject inferred dates', async () => {
  const rss = `<rss version="2.0"><channel>
    <item><title><![CDATA[A &amp; B]]></title><link>/paper</link><dc:date>2026-12-07</dc:date>
      <description>&lt;b&gt;Summary&lt;/b&gt; &amp; detail</description></item>
    <item><title>Unsafe</title><link>javascript:alert(1)</link><pubDate>Tue, 08 Dec 2026 00:00:00 GMT</pubDate></item>
  </channel></rss>`;
  assert.deepEqual(parseFeed(rss, vendor.url), [{ title: 'A & B', url: 'https://example.com/paper', publishedAt: '2026-12-07', summary: 'Summary & detail' }]);
  const atom = `<feed><entry><title>The release</title><link rel="self" href="/self"/><link rel="alternate" href="/release"/>
    <updated>2026-12-07T22:30:00Z</updated><content type="html">&lt;p&gt;Notes&lt;/p&gt;</content></entry></feed>`;
  assert.deepEqual(parseFeed(atom, vendor.url), []);
  assert.equal(parseFeed(atom, vendor.url, { allowUpdated: true })[0].dateKind, 'updated');
  await assert.rejects(readFeed(vendor.url, {
    fetchImpl: async () => new Response('', { status: 302, headers: { Location: 'http://example.com/feed' } })
  }), /HTTPS/);
  assert.throws(() => parseFeed('<!DOCTYPE rss SYSTEM "https://example.com/entity"><rss/>', vendor.url), /XML/);
});

test('a failed feed leaves eligible stories from other sources, with deduplication and an honest cutoff', async () => {
  const priorBriefings = [edition('2026-12-06', 'DailyAI')];
  const fallback = validateBriefing(await generateFallback({ day, now, priorBriefings }, {
    sources: [papers, vendor],
    async read(url) {
      if (url === vendor.url) throw new Error('temporary timeout');
      return [
        article('Old', 'https://arxiv.org/abs/2612.00001', '2026-12-05T12:00:00Z'),
        article('Already covered with version', 'https://arxiv.org/pdf/2612.01001v2.pdf', '2026-12-07T01:00:00Z'),
        article('Recent', 'https://arxiv.org/abs/2612.01002', '2026-12-07T01:00:00Z'),
        article('Future', 'https://arxiv.org/abs/2612.01003', '2026-12-08T02:00:00Z')
      ];
    }
  }));
  assert.equal(fallback.date, day);
  assert.equal(fallback.coverage.start, '2026-12-05T23:30:00.000Z');
  assert.match(fallback.coverage.note, /暂未读到 Vendor/);
  assert.deepEqual(fallback.sections.flatMap(section => section.items.map(item => item.headline)), ['Recent']);
  assert.equal(fallback.sections[0].items[0].event_date, '2026-12-07');
});

test('repository writes a separate local issue, reuses it after restart, then prefers the official edition', async t => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'dailypopup-fallback-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const repositoryPath = path.join(directory, 'repo');
  const dataDirectory = path.join(directory, 'data');
  const config = { repositoryPath, dataDirectory, gitPath: path.join(directory, 'missing-git'), syncTimeoutMs: 1000 };
  const previous = edition('2026-12-06', 'Previous DailyAI');
  const upstream = path.join(repositoryPath, 'latest.json');
  await mkdir(repositoryPath);
  await writeFile(upstream, JSON.stringify(previous));
  let readCalls = 0;
  const generate = context => generateFallback(context, {
    sources: [vendor],
    async read() {
      readCalls++;
      return [article('Overnight update', 'https://example.com/new', '2026-12-07T17:00:00Z')];
    }
  });
  let repository = new BriefingRepository(config, () => now, generate);
  await repository.initialize();
  assert.equal(repository.snapshot().status, 'stale');
  await repository.sync();
  assert.equal(repository.snapshot().sync.state, 'offline');
  assert.equal(repository.snapshot().source, 'fallback');
  const filename = path.join(dataDirectory, 'fallback', `${day}.json`);
  const saved = JSON.parse(await readFile(filename, 'utf8'));
  assert.equal(saved.sections[0].items[0].headline, 'Overnight update');
  assert.deepEqual(JSON.parse(await readFile(upstream, 'utf8')), previous);
  repository = new BriefingRepository(config, () => now, generate);
  await repository.initialize();
  assert.equal(repository.snapshot(day).source, 'fallback');
  await repository.sync();
  assert.equal(readCalls, 1);
  await writeFile(upstream, JSON.stringify(edition(day, 'Official today')));
  await repository.sync();
  assert.equal(repository.snapshot().briefing.title, 'Official today');
  assert.equal(repository.snapshot().source, 'repository');
  await writeFile(upstream, '{invalid');
  await repository.sync();
  assert.equal(repository.snapshot().source, 'cache');
  assert.equal(readCalls, 1);
});

test('all feeds failing or returning no eligible stories does not create an empty issue', async () => {
  assert.equal(await generateFallback({ day, now, priorBriefings: [] }, {
    sources: [vendor, papers],
    async read(url) {
      if (url === vendor.url) throw new Error('offline');
      return [article('Too old', 'https://arxiv.org/abs/2612.00001', '2026-12-01T01:00:00Z')];
    }
  }), null);
});

test('fallback translation keeps the original wording, source and partially failed fields', async () => {
  const briefing = edition(day, 'Fallback');
  const item = briefing.sections[0].items[0];
  const translated = await translateFallbackBriefing(briefing, async texts => {
    assert.deepEqual(texts, [item.headline, item.summary]);
    return ['已有记录', null];
  });
  const updated = translated.sections[0].items[0];
  assert.equal(updated.headline, '已有记录');
  assert.equal(updated.summary, item.summary);
  assert.deepEqual(updated.translation.original, { headline: item.headline });
  assert.deepEqual(updated.sources, item.sources);
  assert.equal(validateBriefing(translated), translated);
  const retry = await translateFallbackBriefing(translated, async texts => {
    assert.deepEqual(texts, [item.summary]);
    return ['已有记录的摘要'];
  });
  assert.deepEqual(retry.sections[0].items[0].translation.original, { headline: item.headline, summary: item.summary });
});

test('a saved fallback is readable while local translation runs, then the archive and API snapshot update', async t => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'dailypopup-translation-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const fallbackDir = path.join(directory, 'fallback');
  await mkdir(fallbackDir);
  const file = path.join(fallbackDir, `${day}.json`);
  const original = edition(day, 'Fallback');
  await writeFile(file, JSON.stringify(original));
  let finish;
  const repository = new BriefingRepository({ root: directory, repositoryPath: directory, dataDirectory: directory }, () => now,
    async () => null, () => new Promise(resolve => { finish = resolve; }));
  await repository.initialize();
  assert.equal(repository.snapshot().briefing.sections[0].items[0].headline, original.sections[0].items[0].headline);
  repository.queueCurrentTranslation();
  finish(['已有记录', '来源提供的摘要']);
  await repository.translationAttempt.pending;
  const localized = repository.snapshot().briefing;
  assert.equal(repository.snapshot().source, 'fallback');
  assert.equal(localized.sections[0].items[0].headline, '已有记录');
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), localized);
  assert.equal(localized.sections[0].items[0].translation.original.headline, original.sections[0].items[0].headline);
});
