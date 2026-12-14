import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, rename, stat, unlink } from 'node:fs/promises';
import * as http from 'node:http';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { translateTexts, translationModel, translationPaths } from '../app/local-translator.mjs';

const revision = '046f55aec303cdee3e0318604406d4df20f1e8ea';
const release = 'https://huggingface.co/' + translationModel + '/resolve/' + revision;
const assets = [
  { file: 'config.json', size: 1503, hash: '787a84798a695a75720fa01ad2881c8d193c45f2' },
  { file: 'generation_config.json', size: 293, hash: '015c3e06e8eac3e32e2078ba3140f246e754ae7b' },
  { file: 'tokenizer_config.json', size: 282, hash: '5d963ba4e41e1f0926f052dd3d04678d0819f027' },
  { file: 'tokenizer.json', size: 6380952, hash: '7106ca5b95c748f039dd9adcc13c7542b997762d' },
  { file: 'onnx/encoder_model_quantized.onnx', size: 52899742, hash: 'd3b7912bf6a9bd27e4c074c2df91d4ff3d5b4bc5f7f6c8d7cc9c805c98fbafee' },
  { file: 'onnx/decoder_model_merged_quantized.onnx', size: 60212804, hash: '023be4f841f4c47cd65fffcbaa81c0d99d7f7e0138f7ba0e03fa220a4e688aff' }
];

function createAssetHash({ size, hash }) {
  if (hash.length === 64) return createHash('sha256');
  // Hugging Face uses Git blob IDs for small files and SHA-256 for LFS files.
  return createHash('sha1').update(`blob ${size}\0`);
}

async function installed(file, asset) {
  try {
    if ((await stat(file)).size !== asset.size) return false;
    const digest = createAssetHash(asset);
    for await (const chunk of createReadStream(file)) digest.update(chunk);
    return digest.digest('hex') === asset.hash;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

async function installAsset(directory, asset) {
  const file = path.join(directory, asset.file);
  if (await installed(file, asset)) return;
  const temporary = `${file}.${randomUUID()}.tmp`;
  await mkdir(path.dirname(file), { recursive: true });
  try {
    const response = await fetch(`${release}/${asset.file}`, { signal: AbortSignal.timeout(180000) });
    if (!response.ok || !response.body) throw new Error(`${asset.file} 下载失败 (HTTP ${response.status})`);
    const digest = createAssetHash(asset);
    let size = 0;
    const checksum = new Transform({
      transform(chunk, encoding, callback) {
        size += chunk.length;
        if (size > asset.size) return callback(new Error(`${asset.file} 文件大小异常`));
        digest.update(chunk);
        callback(null, chunk);
      }
    });
    await pipeline(Readable.fromWeb(response.body), checksum, createWriteStream(temporary, { flags: 'wx' }));
    if (size !== asset.size || digest.digest('hex') !== asset.hash) throw new Error(`${asset.file} 文件校验失败`);
    await rename(temporary, file);
    console.log(`已下载 ${asset.file}`);
  } finally {
    await unlink(temporary).catch(error => { if (error.code !== 'ENOENT') throw error; });
  }
}

function installRuntime(directory) {
  const npmCli = process.env.npm_execpath ?? path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js');
  const options = ['install', '--prefix', directory, '--save-exact', '--no-audit', '--no-fund', '--fetch-retries=1', '--fetch-timeout=60000', '@huggingface/transformers@3.8.1'];
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [npmCli, ...options], { stdio: 'inherit', windowsHide: true });
    child.once('error', reject);
    child.once('exit', code => code === 0 ? resolve() : reject(new Error(`本地翻译运行库安装失败 (npm ${code})`)));
  });
}

try {
  http.setGlobalProxyFromEnv?.(process.env);
  const paths = translationPaths();
  await mkdir(paths.directory, { recursive: true });
  console.log('正在准备本地中译。首次运行需下载约 120 MB 模型和翻译运行库。');
  const steps = await Promise.allSettled([
    installRuntime(paths.directory),
    (async () => {
      for (const asset of assets) await installAsset(paths.model, asset);
    })()
  ]);
  const failed = steps.find(step => step.status === 'rejected');
  if (failed) throw failed.reason;
  const [translation] = await translateTexts(['The research team published a new language model.']);
  if (!translation) throw new Error('本地翻译自检失败，请确认运行库和模型文件已正确安装。');
  console.log(`本地翻译自检通过：${translation}`);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
