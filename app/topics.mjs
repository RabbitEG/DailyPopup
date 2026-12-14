import { editionPosts } from '../public/feed.mjs';

// These are background readings, never synthetic issues or votes in the ranking.
const history = [
  ['ai-math', '2026-12-12', '作者公布', 'OpenAI 公布任意数域上的黎曼猜想证明稿',
    'OpenAI 12 月 12 日发布的手稿里，有一份是内部模型给出的关于 Dedekind ζ 函数的证明稿，并附 Lean 文件。它声称，对任意数域，临界带内所有零点的实部都是 1/2。这里记录的是作者发布，独立复核要另外看。',
    'OpenAI 数学手稿 · 第 384 组', 'https://github.com/openai/math/blob/main/CONTENTS.md#family-384'],
  ['ai-math', '2026-12-04', '反例待核验', '四维球面能有不一样的光滑结构吗？',
    'OpenAI 的模型给出了一个候选反例。照手稿的说法，这个空间从拓扑上看是标准四维球面，却没法用光滑且可逆的变换把两者对应起来。如果论证成立，四维光滑庞加莱猜想就不成立。仓库附有 Lean 材料，仍需核对形式化命题与原问题是否一致。',
    'OpenAI 数学手稿 · 第 381 组', 'https://github.com/openai/math/blob/main/CONTENTS.md#family-381'],
  ['jev', '2026-12-01', '论文修订', '做选择题，模型末端的打分层要多复杂？',
    '研究者把五种打分方法放在相同的训练条件下重测。用 Qwen3-0.6B 时，五种方法在同分布测试上的准确率只差 0.7 个百分点。换更大的基座，提升更明显。这项研究比较的是同类架构，Jev 本身没有公开内部设计。',
    'Small Heads, Strong Decisions · v5', 'https://arxiv.org/abs/2611.15592v5'],
  ['jev', '2026-10-29', '第三方评测', 'Jev 连做 37 套测试，哪些题还会犯难？',
    '团队用同一套提示模板跑完每个数据集，覆盖分类、路由、内容审核和打分。Jev 在常见英文分类题上表现很好，换成低资源语言、细粒度标签和按量表打分，准确率就会下降。',
    'Evaluating and Benchmarking the System One Model Jev · v2', 'https://arxiv.org/abs/2609.37647v2'],
  ['jev', '2026-09-15', '首次发布', 'Jev 怎么连一句话都不写？',
    'TypeSafe 把它叫作 System One。你给一段上下文，提前列好可选动作，它直接返回选择和概率。比如一条工单该交给哪组，程序可以接着处理，省掉解析聊天回复这一步。',
    'TypeSafe · Introducing System One Models & Jev', 'https://typesafe.ai/blog/introducing-system-one-models-and-jev']
];

const desks = [
  ['ai-math', 'AI vs Math', /黎曼猜想|数学手稿|数学猜想|数学证明|定理证明|形式化证明|Erd[oő]s|陶哲轩|theorem prov|mathlib|Riemann hypothesis/i],
  ['jev', 'Jev', /\bjev(?:bench)?\b/i],
  ['agents', '智能体', /智能体|工具调用|多代理|\bagent(?:s|ic)?\b|computer use|\bmcp\b/i],
  ['inference', '推理加速', /vLLM|llama\.cpp|推理加速|推理引擎|KV 缓存|推理框架|量化|投机解码|SGLang|推理部署|\bMLX\b/i],
  ['multimodal', '多模态', /多模态|视觉语言|图像|视频|语音|音频|文生图|文生视频|multimodal|\bVLM\b/i],
  ['neurips', 'NeurIPS', /NeurIPS/i],
  ['science', 'AI for Science', /科研|科学发现|蛋白质|药物|分子|天文|物理模拟|材料发现|AI for Science/i],
  ['robotics', '具身智能', /机器人|具身|机械臂|robotic|world model|世界模型/i],
  ['coding', 'AI 编程', /编程|代码生成|代码审查|Claude Code|Codex|Cursor|Copilot|SWE-bench/i],
  ['training', '模型训练', /训练|强化学习|微调|蒸馏|后训练|RLHF|\bGRPO\b/i],
  ['eval', '评测与复现', /评测|复现|基准|benchmark|数据泄漏|数据泄露|答题预测/i],
  ['policy', '监管与政策', /监管|法规|法案|立法|G20|行政令|治理|合规/i],
  ['ai-hardware', 'AI 硬件', /AI\s*(眼镜|硬件|终端|耳机)|smart glasses|consumer AI hardware/i],
  ['ai-capital', '融资与并购', /收购|并购|融资|募资|股权|上市申请|招股|\bipo\b|acquisit|acquires?\b|funding round/i],
  ['ai-economics', 'AI 公司业绩', /营收|年化收入|资本支出|资本开支|revenue|capex/i],
  ['infrastructure', '算力基建', /算力合同|算力采购|算力租赁|数据中心|智算中心|data cent(?:er|re)/i],
  ['chips', '芯片与算力', /GPU|英伟达|NVIDIA|芯片|RISC-V|算力|数据中心|Blackwell/i]
];

function identify(post) {
  const { headline, feed, translation } = post.item;
  const assignments = new Map();
  if (Array.isArray(feed?.topics)) {
    for (const topic of feed.topics.slice(0, 3)) {
      if (typeof topic?.id !== 'string' || !/^[a-z][a-z0-9-]{1,39}$/.test(topic.id)
        || typeof topic.name !== 'string' || !topic.name.trim() || topic.name.length > 32) continue;
      // A similar product's release isn't a new development for the comparison target.
      // Fall back to matching the actual headline if every assignment is contextual.
      if (typeof topic.stage === 'string' && /^(同类|类比|背景回顾|竞品动态)/.test(topic.stage.trim())) continue;
      assignments.set(topic.id, topic);
    }
    if (assignments.size || !feed.topics.length) return assignments;
  }
  const title = [headline, translation?.original?.headline].join(' ');
  const text = [title, ...post.tags].join(' ');
  for (const [id, name, pattern] of desks) {
    if (pattern.test(id === 'jev' ? title : text)) assignments.set(id, { id, name });
  }
  return assignments;
}

function keyFor(url) {
  const source = new URL(url);
  for (const key of [...source.searchParams.keys()]) if (/^(utm_|fbclid$|gclid$)/i.test(key)) source.searchParams.delete(key);
  source.searchParams.sort();
  return source.href;
}

const windows = [1, 7, 30];
const age = (day, date) => (Date.parse(day) - Date.parse(date)) / 86400000;
const names = new Map(desks.map(([id, name]) => [id, name]));

// Only daily issues contribute to momentum. Background readings never revive a series.
function activity(day, entries, counts, changes) {
  const [today, week] = counts;
  if (!week) return 'archived';
  if (today) return 'active';
  const last = entries.find(e => e.day);
  if (week === 1 && age(day, last.day) >= 3) return 'cooling';
  // A drop of at least 50% requires complete coverage of both weeks.
  if (changes[1] !== null && changes[1] <= -week) return 'cooling';
  return 'active';
}

export function buildTopics(issues, day) {
  const topics = new Map();
  function add(id, name, entry) {
    if (!topics.has(id)) topics.set(id, { id, name: names.get(id) ?? name.trim(), entries: [], seen: new Set() });
    const topic = topics.get(id);
    const key = keyFor(entry.sources[0].url);
    if (topic.seen.has(key)) return;
    topic.seen.add(key);
    topic.entries.push(entry);
  }
  const available = issues.filter(issue => issue.date <= day).sort((a, b) => b.date.localeCompare(a.date));
  for (const issue of available) {
    for (const post of editionPosts(issue)) {
      const { item } = post;
      for (const [id, topic] of identify(post)) {
        add(id, topic.name, {
          day: issue.date, date: item.event_date || issue.date,
          stage: typeof topic.stage === 'string' && topic.stage.trim() ? topic.stage.slice(0, 12)
            : post.statusLabel || (id === 'ai-math' && /获独立形式核验/.test(item.headline) ? '独立形式核验' : '动态'),
          headline: item.headline, summary: item.summary, caveat: item.caveat,
          update: typeof topic.update === 'string' ? topic.update.slice(0, 200) : '',
          sources: item.sources, publisher: post.publisher
        });
      }
    }
  }
  for (const [id, date, stage, headline, summary, title, url] of history) {
    if (date <= day) add(id, names.get(id), { date, stage, headline, summary, sources: [{ title, url }] });
  }
  const coverage = windows.map(days => available.filter(issue => age(day, issue.date) < days).length);
  const comparable = windows.map((days, i) => coverage[i] === days
    && available.filter(issue => age(day, issue.date) < 2 * days).length === 2 * days);
  const list = [...topics.values()].map(({ id, name, entries }) => {
    entries.sort((a, b) => (b.day || b.date).localeCompare(a.day || a.date));
    const counts = windows.map(days => entries.filter(e => e.day && age(day, e.day) < days).length);
    const changes = windows.map((days, i) => comparable[i]
      ? counts[i] - entries.filter(e => e.day && age(day, e.day) >= days && age(day, e.day) < 2 * days).length
      : null);
    return { id, name, counts, changes, activity: activity(day, entries, counts, changes), entries };
  });
  return { day, coverage, comparable, list };
}

export function topicResponse({ day, coverage, comparable, list }, id) {
  if (id) return list.find(topic => topic.id === id) ?? null;
  return { day, coverage, comparable, list: list.map(({ entries, ...topic }) => {
    const { headline, stage, date, day: published, update } = entries[0];
    return { ...topic, total: entries.length, latest: { headline, stage, date, published, update } };
  }) };
}
