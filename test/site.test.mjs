import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { renderPage } from '../app/site.mjs';

const directory = fileURLToPath(new URL('../public/', import.meta.url));

test('all views have one shared navigation, working page-specific controls and unique ids', async () => {
  let navigation;
  for (const [file, search, refresh] of [
    ['index.html', 'search', 'refresh-button'],
    ['research.html', 'research-search', 'research-refresh'],
    ['timeline.html', 'timeline-search', 'timeline-refresh']
  ]) {
    const html = await renderPage(directory, file, await readFile(path.join(directory, file), 'utf8'));
    const nav = html.match(/<nav id="navigation"[\s\S]*?<\/nav>/)?.[0];
    assert.ok(nav?.includes('/history/events') && nav.includes('/history/models') && nav.includes('/research'));
    navigation ??= nav;
    assert.equal(nav, navigation);
    assert.doesNotMatch(html, /{{\w+}}|class="sidebar"|class="research-header"/);
    const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map(match => match[1]);
    assert.equal(ids.length, new Set(ids).size, file);
    for (const id of [search, refresh, 'splash', 'navigation', 'saved', 'archive-button']) assert.ok(ids.includes(id), id);
    assert.match(html, /href="\/site\.css"/);
  }
});
