import { fileURLToPath } from 'node:url';
import { renderPage } from '../app/site.mjs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';

const publicDir = new URL('../public/', import.meta.url);
const output = new URL('../.local/research-cloud/research-cloud.html', import.meta.url);
const [template, base, css, source, metrics, data, icon, siteCss, siteJs] = await Promise.all(
  ['research.html', 'style.css', 'research.css', 'research.js', 'research-metrics.mjs', 'research-data.json', 'icon.svg', 'site.css', 'site.js']
    .map(file => readFile(new URL(file, publicDir), 'utf8'))
);
const page = await renderPage(fileURLToPath(publicDir), 'research.html', template);
const scripts = `${metrics.replace(/^export /gm, '')}\n${source.replace(/^import \{ rankResearch \} from ['"]\/research-metrics\.mjs['"];?\r?\n/, '')}`;
const json = JSON.stringify(JSON.parse(data)).replaceAll('<', '\\u003c');
const embedded = `<script type="application/json" id="research-snapshot-json">${json}</script>`;
const inlineIcon = `data:image/svg+xml;base64,${Buffer.from(icon).toString('base64')}`;
const html = page.replace(/  <link rel="stylesheet" href="\/(?:style|research|site)\.css">\r?\n/g, '')
  .replace('<script src="/site.js" type="module"></script>', () => '<script type="module">\n' + siteJs + '\n</script>')
  .replaceAll('src="/WORKALLDAYSTOP.png"', 'src="http://127.0.0.1:4317/WORKALLDAYSTOP.png"')
  .replace('<script src="/research.js" type="module"></script>', () => `<style>\n${base}\n${css}\n${siteCss}\n</style>\n${embedded}\n<script type="module">\n${scripts}\n</script>`)
  .replaceAll('"/icon.svg"', `"${inlineIcon}"`)
  .replaceAll('href="/research"', 'href="#research-content"')
  .replaceAll('href="/', 'href="http://127.0.0.1:4317/');
await mkdir(new URL('.', output), { recursive: true });
await writeFile(output, html, 'utf8');
console.log(output.pathname);
