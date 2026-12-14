import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parentPort, workerData } from 'node:worker_threads';

const { inputs, paths, model } = workerData;
const { env, pipeline } = await import(pathToFileURL(paths.library).href);
env.allowLocalModels = true;
env.allowRemoteModels = false;
env.localModelPath = paths.models + path.sep;
env.useFSCache = false;

const translate = await pipeline('translation', model, {
  device: 'cpu', dtype: 'q8', local_files_only: true,
  session_options: { intraOpNumThreads: 2, interOpNumThreads: 1 }
});

const glossary = [
  [/\bretrieval[- ]augmented generation\b/gi, '检索增强生成'],
  [/\blarge language model(s)?\b/gi, '大语言模型'],
  [/\blanguage model(s)?\b/gi, '语言模型'],
  [/\bLLM[- ]agents?\b/gi, '大语言模型智能体'],
  [/\bAI[- ]agents?\b/gi, 'AI 智能体'],
  [/\bmulti[- ]agent systems?\b/gi, '多智能体系统'],
  [/\bvision[- ]language[- ]action models?\b/gi, '视觉语言动作模型'],
  [/\bspeculative decoding\b/gi, '推测解码'],
  [/\blong[- ]context\b/gi, '长上下文'],
  [/\bRAG\b/g, '检索增强生成（RAG）'],
  [/\bLLMs?\b/g, '大语言模型（LLM）']
];

async function translateInput(original) {
  let input = original;
  const replacements = new Map();
  let index = 0;
  for (const [pattern, chinese] of glossary) {
    input = input.replace(pattern, () => {
      let marker;
      do { marker = `XY${String(++index).padStart(4, '0')}`; } while (original.includes(marker));
      replacements.set(marker, chinese);
      return marker;
    });
  }
  if (replacements.has(input)) return replacements.get(input);

  const [result] = await translate(`>>cmn_Hans<< ${input}`, {
    num_beams: 1, max_new_tokens: 256, no_repeat_ngram_size: 4
  });
  let output = result?.translation_text?.trim();
  if (!output) return null;
  for (const [marker, chinese] of replacements) {
    // A dropped or repeated marker makes the original source safer to display.
    const position = output.indexOf(marker);
    if (position === -1 || output.lastIndexOf(marker) !== position) return null;
    output = output.replace(marker, chinese);
  }
  if (!/\p{Script=Han}/u.test(output)) return null;
  return output
    .replace(/(?<=[\p{Script=Han}）])\s+(?=\p{Script=Han})/gu, '')
    .replace(/\s+([，。！？、；：])/g, '$1');
}

try {
  for (const { index, text } of inputs) {
    try {
      const translated = await translateInput(text);
      if (translated) parentPort.postMessage({ index, text: translated });
    } catch { /* The original source text remains available for this item. */ }
  }
} finally {
  await translate.dispose();
}
