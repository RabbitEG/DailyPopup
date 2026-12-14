import { loadConfig } from './config.mjs';
import { createApplication } from './server.mjs';
import { log } from './storage.mjs';
import { setTimeout as delay } from 'node:timers/promises';
import http from 'node:http';

const config = await loadConfig();
const base = `http://${config.host}:${config.port}`;
const mode = process.argv.includes('--startup') ? 'startup' : process.argv.includes('--open') ? 'open' : 'serve';

async function existingServer() {
  try {
    const response = await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(1500) });
    const health = await response.json();
    if (health.application !== 'DailyPopup' || health.root !== config.root) throw new Error(`端口 ${config.port} 已被其他程序占用，请修改 config.json`);
    return true;
  } catch (error) {
    if (error.message.includes('已被其他程序占用')) throw error;
    return false;
  }
}

async function notifyExisting() {
  if (mode === 'serve') return;
  const response = await fetch(`${base}/api/launch`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-DailyPopup-Request': '1' },
    body: JSON.stringify({ mode }), signal: AbortSignal.timeout(75000)
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error ?? '启动请求失败');
  console.log(JSON.stringify(result));
}

try {
  if (http.setGlobalProxyFromEnv && (process.env.https_proxy || process.env.HTTPS_PROXY)) {
    // Public feeds may use the user's proxy. The local app always stays on loopback.
    const noProxy = [process.env.no_proxy ?? process.env.NO_PROXY, 'localhost', '127.0.0.1'].filter(Boolean).join(',');
    try { http.setGlobalProxyFromEnv({ ...process.env, no_proxy: noProxy, NO_PROXY: noProxy }); }
    catch { await log(config.dataDirectory, 'proxy-config-invalid', '无法使用代理配置，将尝试直接访问订阅源'); }
  }
  if (await existingServer()) {
    await notifyExisting();
  } else {
    const application = await createApplication(config);
    try {
      const address = await application.listen();
      console.log(`DailyPopup: ${address}`);
      await log(config.dataDirectory, 'server-started', `${address} PID=${process.pid}`);
      for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { void application.close(); });
      if (mode !== 'serve') await application.launch(mode);
    } catch (error) {
      if (error.code !== 'EADDRINUSE') throw error;
      let found = false;
      for (let attempt = 0; attempt < 10; attempt++) {
        await delay(300);
        if (await existingServer()) { found = true; break; }
      }
      if (!found) throw new Error(`端口 ${config.port} 不可用，请检查 config.json`);
      await notifyExisting();
    }
  }
} catch (error) {
  await log(config.dataDirectory, 'fatal', error.stack ?? error.message);
  console.error(error.message);
  process.exitCode = 1;
}
