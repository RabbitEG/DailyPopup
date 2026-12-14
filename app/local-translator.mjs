import { access } from 'node:fs/promises';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { root as defaultRoot } from './config.mjs';

export const translationModel = 'Xenova/opus-mt-en-zh';

export function translationPaths(root = defaultRoot) {
  const directory = path.join(root, '.local', 'translation');
  const models = path.join(directory, 'models');
  const model = path.join(models, translationModel);
  const library = path.join(directory, 'node_modules', '@huggingface', 'transformers', 'dist', 'transformers.node.mjs');
  return { directory, models, model, library };
}

export async function translateTexts(texts, { root = defaultRoot } = {}) {
  const results = texts.map(() => null);
  const inputs = texts
    .map((text, index) => ({ index, text: typeof text === 'string' ? text.trim() : '' }))
    .filter(({ text }) => text && text.length <= 2000 && /[A-Za-z]/.test(text));
  if (!inputs.length) return results;

  const paths = translationPaths(root);
  try {
    await Promise.all([
      access(paths.library),
      access(path.join(paths.model, 'onnx', 'encoder_model_quantized.onnx')),
      access(path.join(paths.model, 'onnx', 'decoder_model_merged_quantized.onnx'))
    ]);
  } catch {
    return results;
  }

  return new Promise(resolve => {
    const worker = new Worker(new URL('./translation-worker.mjs', import.meta.url), {
      workerData: { inputs, paths, model: translationModel }, execArgv: []
    });
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      clearTimeout(deadline);
      resolve(results);
    };
    const deadline = setTimeout(() => {
      finish();
      void worker.terminate();
    }, 120000);
    worker.on('message', ({ index, text }) => {
      if (!finished && typeof text === 'string') results[index] = text;
    });
    worker.once('error', finish);
    worker.once('exit', finish);
  });
}
