import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { readJson } from './storage.mjs';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export async function loadConfig() {
  const settings = await readJson(path.join(root, 'config.json'), {});
  const runtime = await readJson(path.join(root, '.local', 'runtime.json'), {});
  const port = Number(process.env.DAILYPOPUP_PORT ?? settings.port ?? 4317);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('端口必须是 1024–65535 的整数');
  return {
    root,
    host: '127.0.0.1',
    port,
    repositoryPath: path.resolve(root, process.env.DAILYPOPUP_REPOSITORY ?? settings.repositoryPath ?? '../DailyAI'),
    dataDirectory: process.env.DAILYPOPUP_DATA_DIR ?? path.join(process.env.LOCALAPPDATA ?? path.join(os.homedir(), '.local', 'share'), 'DailyPopup'),
    fallbackEnabled: settings.fallbackEnabled !== false,
    fallbackTranslationEnabled: settings.fallbackTranslationEnabled !== false,
    syncTimeoutMs: Math.min(Math.max(Number(settings.syncTimeoutMs) || 25000, 1000), 60000),
    gitPath: runtime.gitPath ?? 'git'
  };
}
