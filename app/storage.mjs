import { mkdir, readFile, rename, writeFile, appendFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

export async function readJson(file, fallback = null) {
  try { return JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, '')); }
  catch (error) {
    if (error.code === 'ENOENT' || error instanceof SyntaxError) return fallback;
    throw error;
  }
}

export async function writeJson(file, value) {
  await mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.${randomUUID()}.tmp`;
  await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
    // Windows can briefly deny replacement while another reader has the old file open.
    for (let attempt = 0; ; attempt++) {
      try {
        await rename(temporary, file);
        break;
      } catch (error) {
        if (process.platform !== 'win32' || !['EPERM', 'EBUSY', 'EACCES'].includes(error.code) || attempt >= 4) throw error;
        await delay(25 * (attempt + 1));
      }
    }
}

export async function log(directory, event, detail = '') {
  try {
    await mkdir(directory, { recursive: true });
    const file = path.join(directory, 'application.log');
    if ((await stat(file).catch(() => ({ size: 0 }))).size > 1024 * 1024) {
      await rename(file, `${file}.previous`).catch(() => {});
    }
    await appendFile(file, `${new Date().toISOString()} ${event} ${detail}\n`, 'utf8');
  } catch { /* Logging must not prevent the briefing from opening. */ }
}
