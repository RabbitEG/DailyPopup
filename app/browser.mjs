import { access } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import path from 'node:path';

export async function openBrowser(url) {
  if (process.platform !== 'win32') throw new Error('自动窗口仅支持 Windows；请在浏览器打开本地地址');
  const candidates = [
    path.join(process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    path.join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    path.join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(process.env.LOCALAPPDATA ?? '', 'Microsoft', 'Edge', 'Application', 'msedge.exe')
  ];
  let executable;
  for (const candidate of candidates) {
    if (await access(candidate).then(() => true, () => false)) { executable = candidate; break; }
  }
  const args = executable ? [`--app=${url}`, '--window-size=1240,940'] : ['url.dll,FileProtocolHandler', url];
  await new Promise((resolve, reject) => {
    const child = spawn(executable ?? 'rundll32.exe', args, { detached: true, stdio: 'ignore', windowsHide: false });
    child.once('error', reject);
    child.once('spawn', () => { child.unref(); resolve(); });
  });
}
