import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createApplication } from '../app/server.mjs';

test('research paper drill-down enforces the snapshot corpus, caches lookup and degrades offline', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'dailypopup-research-'));
  const publicDir = path.join(root, 'public');
  await mkdir(publicDir);
  const snapshot = {
    schema: 1, start: '2025-01-01', through: '2026-12-09', updatedAt: '2026-12-09T08:00:00Z',
    terms: { 'world-models': 'world models' }, domains: [{ id: 'ai', filter: 'primary_topic.subfield.id:1702' }]
  };
  await writeFile(path.join(publicDir, 'research-data.json'), JSON.stringify(snapshot));
  const fetchCalls = [];
  let offline = false;
  const app = await createApplication({ root, host: '127.0.0.1', port: 0, repositoryPath: root, dataDirectory: root }, {
    researchFetch: async url => {
      fetchCalls.push(url.searchParams.get('filter'));
      assert.equal(url.origin, 'https://api.openalex.org');
      if (offline) throw new Error('offline');
      return Response.json({ results: [
        { display_name: 'A research paper', publication_date: '2026-11-13', id: 'https://openalex.org/W123', primary_location: {
          landing_page_url: 'https://example.org/paper', source: { display_name: 'Conference' }
        } },
        { display_name: 'Out of range', publication_date: '2026-12-01', id: 'https://openalex.org/W456' },
        { display_name: 'Unsafe link', publication_date: '2026-11-12', id: 'javascript:alert(1)' }
      ] });
    }
  });
  t.after(async () => { await app.close(); await rm(root, { recursive: true, force: true }); });
  const base = await app.listen();
  const route = `${base}/api/research/papers?domain=ai&term=world-models&from=2026-09-01&to=2026-11-30`;
  assert.deepEqual(await (await fetch(`${base}/research-data.json`)).json(), snapshot);
  assert.equal((await fetch(route.replace('world-models', 'untracked'))).status, 400);
  assert.equal((await fetch(route.replace('2026-11-30', '2026-12-31'))).status, 400);
  assert.equal(fetchCalls.length, 0);
  for (let i = 0; i < 2; i++) {
    const { items } = await (await fetch(route)).json();
    assert.deepEqual(items, [{ title: 'A research paper', date: '2026-11-13', url: 'https://example.org/paper', venue: 'Conference' }]);
  }
  assert.equal(fetchCalls.length, 1);
  assert.match(fetchCalls[0], /primary_topic\.subfield\.id:1702/);
  assert.match(fetchCalls[0], /keywords\.id:world-models/);
  offline = true;
  const fallback = await (await fetch(route.replace('2026-09-01', '2026-10-01'))).json();
  assert.deepEqual(fallback.items, []);
  assert.match(fallback.error, /OpenAlex/);
});
