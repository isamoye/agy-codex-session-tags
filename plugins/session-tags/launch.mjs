import { execFile, fork } from 'node:child_process';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startPanel } from './lib/panel.mjs';
import { THREAD_ID } from './lib/store.mjs';

const dataDir = join(homedir(), 'Library', 'Application Support', 'Codex SessionTag');
const runningFile = join(dataDir, 'panel.json');
const port = 47827;
const self = fileURLToPath(import.meta.url);

async function findPanel() {
  try {
    const panel = JSON.parse(await readFile(runningFile, 'utf8'));
    if (panel.origin !== 'http://127.0.0.1:' + port || !/^[\w-]{43}$/.test(panel.token)) return null;
    const response = await fetch(panel.origin + '/api/health', {
      headers: { Authorization: 'Bearer ' + panel.token },
      signal: AbortSignal.timeout(1000),
    });
    if (response.ok && (await response.json()).ok) return panel;
  } catch {}
  return null;
}

function launchPanel() {
  return new Promise((resolve, reject) => {
    const child = fork(self, ['--serve'], { detached: true, stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error('启动 SessionTag 超时'));
    }, 8000);
    child.once('message', (message) => {
      clearTimeout(timer);
      if (message.error) reject(new Error(message.error));
      else resolve(message);
    });
    child.once('error', (error) => { clearTimeout(timer); reject(error); });
    child.once('exit', () => { clearTimeout(timer); reject(new Error('SessionTag 服务提前退出')); });
    child.once('disconnect', () => child.unref());
  });
}

async function serve() {
  try {
    await mkdir(dataDir, { recursive: true, mode: 0o700 });
    const { origin, token } = await startPanel({ dataDir, port });
    const tmp = runningFile + '.' + process.pid;
    await writeFile(tmp, JSON.stringify({ origin, token }), { flag: 'wx', mode: 0o600 });
    await rename(tmp, runningFile);
    process.send({ origin, token }, () => process.disconnect());
  } catch (error) {
    process.send({ error: error.code === 'EADDRINUSE' ? 'SessionTag 的本地端口已被占用' : error.message },
      () => process.exit(1));
  }
}

async function openPanel() {
  const [, , ...args] = process.argv;
  const printUrl = args[0] === '--print-url';
  const thread = args[printUrl ? 1 : 0];
  if (thread && !THREAD_ID.test(thread)) throw new Error('无效的 Codex 会话 ID');
  let panel = await findPanel();
  if (!panel) {
    try { panel = await launchPanel(); } catch (error) {
      // Another launcher may be publishing the private discovery file.
      await new Promise((resolve) => setTimeout(resolve, 250));
      panel = await findPanel();
      if (!panel) throw error;
    }
  }

  const fragment = new URLSearchParams({ token: panel.token });
  if (thread) fragment.set('thread', thread);
  const url = panel.origin + '/#' + fragment;
  if (printUrl) {
    console.log(url);
    return;
  }
  await new Promise((resolve, reject) =>
    execFile('open', [url], (error) => error ? reject(error) : resolve()));
  console.log('已在浏览器打开 SessionTag');
}

try {
  if (process.argv[2] === '--serve' && process.send) await serve();
  else await openPanel();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
