import { readFile } from 'node:fs/promises';
import path from 'node:path';

const views = {
  'index.html': ['search', '搜索本期动态、来源和话题', 'refresh-button', '同步', '从 DailyAI 同步动态'],
  'timeline.html': ['timeline-search', '搜索历史记录', 'timeline-refresh', '同步', '同步 DailyAI 历史资料'],
  'research.html': ['research-search', '搜索研究关键词，例如 LLM、智能体', 'research-refresh', '刷新', '重新读取本地研究快照']
};

// Use the same markup for every server route and the standalone research export.
export async function renderPage(directory, file, html) {
  const [searchId, placeholder, refreshId, action, title] = views[file];
  const template = await readFile(path.join(directory, 'site.html'), 'utf8');
  const values = { searchId, placeholder, refreshId, action, title };
  const header = template.replace(/{{(\w+)}}/g, (_, name) => values[name]);
  return html.replace('<!-- site -->', () => header);
}
