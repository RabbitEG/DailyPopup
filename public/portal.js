const $ = selector => document.querySelector(selector);
const dialog = $('#topic-dialog');
const body = $('#topic-body');
let windowIndex = 1;
let portal, request, archived, hidden = false, revision = 0;
let slide = 0;
const pinKey = 'daily-popup.topics.v1';
const pinned = new Set();
try {
  const stored = JSON.parse(localStorage.getItem(pinKey));
  if (Array.isArray(stored)) for (const id of stored) pinned.add(id);
} catch { /* localStorage may be unavailable. */ }

const tile = {
  'ai-math': ['∑', '数学问题与证明核验'],
  jev: ['J/', '从发布到第三方实测'],
  agents: ['⌘', '工具调用与自动执行'],
  inference: ['»', '推理成本与速度'],
  multimodal: ['◈', '图像、声音和视频'],
  robotics: ['⊹', '从模拟到现实'],
  training: ['∇', '训练方法与经验'],
  chips: ['▧', '芯片与基础设施'],
  science: ['λ', 'AI 参与的科学发现'],
  coding: ['</>', '编程助手与开发工具']
};
const short = date => date.slice(5).replace('-', '.');
const target = id => '#topic/' + id;
function node(tag, text, className = '') {
  const element = document.createElement(tag);
  element.className = className;
  if (text != null) element.textContent = text;
  return element;
}
function anchor(href, label, className) {
  const a = node('a', label, className);
  a.href = href;
  return a;
}

// Project a trefoil tube with a parallel frame and paint its facets back to front.
function drawCover(id) {
  const canvas = $('#cover');
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const { sin, cos, PI } = Math;
  const math = id === 'ai-math';
  ctx.clearRect(0, 0, 960, 720);
  ctx.lineWidth = 1.4;
  ctx.strokeStyle = '#c6eaff60';
  ctx.fillStyle = '#d8ffffaa';
  ctx.font = 'italic 33px Cambria, serif';
  if (math) {
    ctx.fillText('ζ(s) = ∑ n⁻ˢ', 68, 149);
    ctx.fillText('Re(s) = ½', 715, 540);
  }
  for (let i = 0; i < 105; i++) {
    const x = 490 + 460 * sin(i * 21.34), y = 355 + 348 * sin(i * 7.52);
    const size = i % 11 ? 1.8 : 7;
    ctx.fillRect(x - size, y, size * 2, 2);
    ctx.fillRect(x, y - size, 2, size * 2);
  }
  ctx.save();
  ctx.translate(487, 356);
  ctx.rotate(-0.34);
  const ring = (rx, ry) => {
    ctx.beginPath(); ctx.ellipse(0, 0, rx, ry, 0, 0, PI * 2); ctx.stroke();
  };
  ring(466, 152); ring(473, 159); ring(339, 322);
  if (!math) {
    const color = id === 'jev' ? '#ff86d2' : '#53ffda';
    const layers = [4, 8, 12, 8, 3].map((count, n) => Array.from({ length: count }, (_, j) =>
      [(n - 2) * 150, (j - (count - 1) / 2) * 49]));
    layers.forEach((layer, n) => {
      for (const [x, y] of layer) {
        for (const [u, v] of layers[n + 1] || []) {
          ctx.strokeStyle = color + (Math.abs(v - y) < 55 ? 'ba' : '40');
          ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(u, v); ctx.stroke();
        }
        ctx.shadowColor = color; ctx.shadowBlur = 19;
        ctx.fillStyle = n === 4 ? '#fff59a' : '#ffffff';
        ctx.beginPath(); ctx.arc(x, y, n === 4 ? 16 : 8, 0, PI * 2); ctx.fill();
        ctx.shadowBlur = 0;
      }
    });
  } else {
    const mesh = [], faces = [];
    const steps = 160, sides = 28;
    for (let i = 0; i <= steps; i++) {
      const t = i * 2 * PI / steps;
      const x = sin(t) + 2 * sin(2*t), y = cos(t) - 2 * cos(2*t), z = -sin(3*t);
      const dx = cos(t) + 4 * cos(2*t), dy = -sin(t) + 4 * sin(2*t), dz = -3 * cos(3*t);
      const len = Math.hypot(dx, dy), norm = Math.hypot(len, dz);
      const row = [];
      for (let j = 0; j <= sides; j++) {
        const a = j * 2 * PI / sides;
        const nx = (-dy * cos(a) - dx * dz * sin(a) / norm) / len;
        const ny = (dx * cos(a) - dy * dz * sin(a) / norm) / len;
        const nz = sin(a) * len / norm;
        row.push([103 * (x + .55 * nx), 98 * (y + .55 * ny) + 29, z + .55 * nz, nx, ny, nz]);
        if (i && j) {
          const quad = [mesh[i-1][j-1], mesh[i-1][j], row[j], row[j-1]];
          faces.push({ quad, depth: (quad[0][2] + quad[2][2]) / 2, hue: 217 + 34 * cos(t - 1.4) });
        }
      }
      mesh.push(row);
    }
    for (const { quad, depth, hue } of faces.sort((a,b) => a.depth - b.depth)) {
      const [,,, nx, ny, nz] = quad[0];
      const light = 26 + 10 * depth + 12 * nz - 9 * nx - 12 * ny;
      ctx.fillStyle = 'hsl(' + hue + ' 94% ' + light + '%)';
      ctx.strokeStyle = 'hsl(' + (hue - 13) + ' 100% ' + (light + 32) + '%)';
      ctx.beginPath();
      for (const [x, y] of quad) ctx.lineTo(x, y);
      ctx.closePath(); ctx.fill(); ctx.stroke();
    }
  }
  ctx.restore();
}

function ranked() {
  return portal.list.filter(t => t.counts[windowIndex]).sort((a,b) =>
    b.counts[windowIndex] - a.counts[windowIndex] || (b.latest.published || b.latest.date).localeCompare(a.latest.published || a.latest.date) || a.name.localeCompare(b.name, 'zh'));
}
function renderRank() {
  const topics = ranked().slice(0, 5);
  const max = topics[0]?.counts[windowIndex];
  const rows = topics.map((topic, index) => {
    const row = node('li');
    const a = anchor(target(topic.id));
    const count = topic.counts[windowIndex];
    const meter = node('meter');
    meter.min = 0; meter.max = max; meter.value = count;
    meter.setAttribute('aria-hidden', 'true');
    a.append(node('b', '0' + (index + 1)), node('strong', topic.name), meter, node('span', count + ' 条'));
    const delta = topic.changes[windowIndex];
    if (delta !== null) {
      const change = node('small', delta === 0 ? '持平' : (delta > 0 ? '↑' : '↓') + Math.abs(delta), delta > 0 ? 'rising' : 'lower');
      change.title = '与前一个等长时段相比，收录条数的变化';
      a.append(change);
    }
    row.append(a);
    return row;
  });
  $('#ranking').replaceChildren(...rows);
  if (!rows.length) $('#ranking').append(node('li', '这段时间还没有收录专题动态。', 'empty'));
  $('#rank-note').textContent = '截至 ' + short(portal.day) + ' · ' + portal.coverage[windowIndex] + ' 期去重'
    + (portal.comparable[windowIndex] ? ' · 较前 ' + [1,7,30][windowIndex] + ' 天' : '');
  $('#rank-note').title = '按每条报道的第一条来源链接去重，专题补录不计入热榜。';
  $('#windows').querySelectorAll('button').forEach((btn, i) => {
    btn.setAttribute('aria-pressed', String(i === windowIndex));
    btn.onclick = () => { windowIndex = i; renderRank(); };
  });
}
function freshness(topic) {
  const count = topic.counts[0];
  const period = archived ? '当日' : '今日';
  return count ? period + '收录 ' + count + ' 条' : period + '未收录新进展';
}
function recommendations() {
  // The banner and shortcuts share eligibility, independent of the selected ranking window.
  const priority = t => t.counts[0] ? (t.latest.update || t.id === 'ai-math' ? 2 : 1) : 0;
  return portal.list.filter(t => t.activity === 'active').sort((a, b) =>
    priority(b) - priority(a) || b.counts[1] - a.counts[1] || b.counts[0] - a.counts[0]);
}
function renderLead() {
  const features = recommendations().slice(0, 3);
  $('.feature').hidden = !features.length;
  $('#slides').hidden = features.length < 2;
  if (!features[slide]) slide = 0;
  const topic = features[slide];
  if (!topic) {
    $('#lead').replaceChildren();
    $('#lead').removeAttribute('href');
    $('#slides').replaceChildren();
    return;
  }
  const { id, name, latest } = topic;
  const a = $('#lead');
  a.href = target(id);
  a.parentNode.dataset.id = id;
  a.replaceChildren(node('span', '焦点专题', 'eyebrow'), node('strong', name),
    node('span', latest.headline, 'lead-story'),
    node('span', short(latest.date) + '  /  ' + latest.stage + '  ·  ' + freshness(topic), 'lead-date'),
    node('span', '进入专题　↗', 'read-topic'));
  drawCover(id);
  $('#slides').replaceChildren(...features.map((item, index) => {
    const btn = node('button', '0' + (index + 1));
    btn.setAttribute('aria-pressed', String(index === slide));
    btn.setAttribute('aria-label', '切换至 ' + item.name);
    btn.onclick = () => { slide = index; renderLead(); $('#slides').children[index].focus({ preventScroll: true }); };
    return btn;
  }));
}
function board(topic) {
  const link = anchor(target(topic.id), null, 'board');
  const symbol = tile[topic.id]?.[0] ?? [...topic.name][0];
  link.title = topic.latest.headline;
  const text = node('span');
  text.append(node('strong', topic.name), node('small', topic.counts[0] ? freshness(topic) : short(topic.latest.date) + ' 更新'));
  link.append(node('b', symbol), text);
  if (pinned.has(topic.id)) link.classList.add('pinned');
  return link;
}
function renderBoards() {
  const byId = new Map(portal.list.map(t => [t.id, t]));
  const ids = new Set([...pinned, ...recommendations().map(t => t.id)]);
  const topics = [...ids].map(id => byId.get(id)).filter(Boolean).slice(0, 4);
  $('.boards').hidden = !topics.length;
  $('#boards').replaceChildren(...topics.map(board));
}
const activityLabels = { active: '活跃专题', cooling: '热度回落', archived: '往期专题' };
function showAll() {
  $('#topic-title').textContent = '专题广场';
  body.replaceChildren(node('p', '截至 ' + portal.day + ' · 近 7 天未收录新报道的专题移入往期。手动置顶会保留首页入口。', 'guide'));
  for (const [status, label] of Object.entries(activityLabels)) {
    const topics = status === 'active' ? recommendations() : portal.list.filter(t => t.activity === status)
      .sort((a,b) => (b.latest.published || b.latest.date).localeCompare(a.latest.published || a.latest.date));
    if (!topics.length) continue;
    const grid = node('div', null, 'directory');
    grid.append(...topics.map(board));
    const heading = label + ' · ' + topics.length;
    if (status === 'archived') {
      const details = node('details');
      details.open = !body.querySelector('.directory');
      details.append(node('summary', heading), grid);
      body.append(details);
    } else {
      body.append(node('h3', heading, 'directory-heading'), grid);
    }
  }
}
function showTopic(topic) {
  $('#topic-title').textContent = topic.name;
  const info = node('div', null, 'topic-info');
  const pin = node('button');
  const paint = () => {
    pin.setAttribute('aria-pressed', String(pinned.has(topic.id)));
    pin.textContent = pinned.has(topic.id) ? '取消置顶' : '置顶到首页';
  };
  paint();
  pin.onclick = () => {
    if (pinned.has(topic.id)) pinned.delete(topic.id);
    else {
      if (pinned.size >= 4) { pin.textContent = '已置顶 4 个，请先取消一个'; return; }
      pinned.add(topic.id);
    }
    try { localStorage.setItem(pinKey, JSON.stringify([...pinned])); } catch { /* session only */ }
    paint();
    renderBoards();
  };
  info.append(node('strong', short(portal.day) + ' · ' + freshness(topic)), pin);
  body.replaceChildren(info);
  if (topic.activity === 'archived') body.append(node('p', '已移入往期 · 近 7 天未收录新报道。', 'guide'));
  if (topic.activity === 'cooling') body.append(node('p', '热度回落 · 近 7 天收录 ' + topic.counts[1] + ' 条，暂时退出首页推荐。', 'guide'));
  if (topic.id === 'ai-math') body.append(node('p', '先看具体问题，再看谁给出了证明、谁做了核验。作者公布的结果仍可能被修正。', 'guide'));
  else if (tile[topic.id]?.[1]) body.append(node('p', tile[topic.id][1] + ' · 共 ' + topic.entries.length + ' 条记录', 'guide'));
  for (const entry of topic.entries) {
    const row = node('section', null, 'milestone');
    const meta = node('div', null, 'milestone-meta');
    meta.append(node('time', entry.date), node('b', entry.stage), node('span', entry.day ? entry.publisher + ' · ' + short(entry.day) + ' 收录' : '专题补录'));
    row.append(meta, node('h3', entry.headline));
    if (entry.update) row.append(node('p', entry.update, 'update'));
    if (entry.summary && entry.summary !== entry.update) row.append(node('p', entry.summary));
    if (entry.caveat) row.append(node('p', entry.caveat, 'warning'));
    for (const source of entry.sources) {
      const link = anchor(source.url, '↗ ' + (source.title || new URL(source.url).hostname));
      link.target = '_blank'; link.rel = 'noopener noreferrer';
      row.append(link);
    }
    body.append(row);
  }
}
async function route() {
  const hash = location.hash;
  const id = /^#topic\/([a-z][a-z0-9-]{1,39})$/.exec(hash)?.[1];
  if (!id && hash !== '#topics') {
    if (dialog.open) dialog.close();
    return;
  }
  if (!portal) return;
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = 0;
  $('#topic-dialog .dialog-title a').hidden = !id;
  if (!id) return showAll();
  $('#topic-title').textContent = '专题追踪';
  body.replaceChildren(node('p', '正在读取进展…', 'guide'));
  const current = revision;
  try {
    const topic = await request('/api/topics?date=' + portal.day + '&id=' + id);
    if (current === revision && location.hash === hash) showTopic(topic);
  } catch (error) {
    if (current === revision && location.hash === hash) body.replaceChildren(node('p', error.message, 'guide'));
  }
}
window.addEventListener('hashchange', route);
dialog.addEventListener('close', () => {
  if (/^#(?:topics$|topic\/)/.test(location.hash)) history.replaceState(null, '', location.pathname + location.search);
});

export function togglePortal(hide) {
  hidden = hide;
  $('#portal').hidden = hidden || !portal?.list.length;
}
export async function loadPortal(api, day, isArchive) {
  const current = ++revision;
  request = api;
  archived = isArchive;
  if (portal?.day !== day) {
    portal = null;
    slide = 0;
    togglePortal(hidden);
  }
  try {
    const data = await api('/api/topics?date=' + day);
    if (current !== revision) return;
    portal = data;
    togglePortal(hidden);
    renderRank();
    renderLead();
    renderBoards();
    await route();
  } catch (error) {
    if (current === revision) console.warn('专题读取失败', error);
  }
}
