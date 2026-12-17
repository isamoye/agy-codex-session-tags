import { execFile, spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { THREAD_ID } from '../lib/store.mjs';
import { connectPipe } from './pipe.mjs';

const execute = promisify(execFile);
const app = '/Applications/ChatGPT.app';
const desktop = app + '/Contents/MacOS/ChatGPT';
const panelLauncher = fileURLToPath(new URL('../launch.mjs', import.meta.url));
const worldName = 'sessiontag-sidebar';
const bindingName = 'sessionTagRequest';
const panelOrigin = 'http://127.0.0.1:47827';
const appFrame = /^app:\/\/-\/index\.html(?:[?#]|$)/;
const routes = {
  GET: /^\/api\/(bootstrap(\?archived=1)?|export)$/,
  POST: /^\/api\/(tags|batch|import|conversations\/[\w-]+\/(tags|note))$/,
  PATCH: /^\/api\/(settings|tags|tags\/[^/?#]+|conversations\/[\w-]+\/annotations)$/,
  DELETE: /^\/api\/tags\/[^/?#]+$/,
};

export async function mountSidebar(cdp, getPanelUrl, reportError) {
  const [sidebar, script, markup, css] = await Promise.all(
    ['./sidebar.js', '../ui/app.js', '../ui/index.html', '../ui/styles.css']
      .map(file => readFile(new URL(file, import.meta.url), 'utf8')));
  const source = `(() => {
    if (window !== window.top || location.protocol !== 'app:' || location.hostname !== '-' ||
        location.pathname !== '/index.html' || globalThis.sessionTagReply) return;
    ${script}
    ${sidebar}
    mountSidebarUI(${JSON.stringify(markup)}, ${JSON.stringify(css)}, ${THREAD_ID});
  })()`;
  const targets = new Map();
  const contexts = new Map();
  const frames = new Map();
  let token;

  async function attach(info) {
    if (info.type !== 'page' || !appFrame.test(info.url) || targets.has(info.targetId)) return;
    targets.set(info.targetId, null);
    try {
      const { sessionId } = await cdp.call('Target.attachToTarget', { targetId: info.targetId, flatten: true });
      targets.set(info.targetId, sessionId);
      const { frameTree } = await cdp.call('Page.getFrameTree', {}, sessionId);
      frames.set(sessionId, frameTree.frame.id);
      await cdp.call('Runtime.enable', {}, sessionId);
      await cdp.call('Runtime.addBinding', { name: bindingName, executionContextName: worldName }, sessionId);
      await cdp.call('Page.addScriptToEvaluateOnNewDocument', { source, worldName, runImmediately: true }, sessionId);
    } catch (error) {
      targets.delete(info.targetId);
      reportError(error.message);
    }
  }

  async function request({ method, path, body }) {
    if (method === 'OPEN' && typeof path === 'string' && THREAD_ID.test(path)) {
      await execute('/usr/bin/open', ['codex://threads/' + path]);
      return {};
    }
    if (typeof method !== 'string' || !Object.hasOwn(routes, method) || typeof path !== 'string' || !routes[method].test(path)) {
      throw new Error('无效的 SessionTag 请求');
    }
    if (!token) {
      const url = new URL(await getPanelUrl());
      const auth = new URLSearchParams(url.hash.slice(1)).get('token');
      if (url.origin !== panelOrigin || !/^[\w-]{43}$/.test(auth ?? '')) throw new Error('无效的本地 SessionTag 地址');
      token = auth;
    }
    const response = await fetch(panelOrigin + path, {
      method, body: JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(40000),
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    }).catch(error => { token = undefined; throw error; });
    if (response.status === 401) token = undefined;
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'SessionTag 请求失败');
    return data;
  }

  async function reply({ name, payload, executionContextId }, sessionId) {
    if (name !== bindingName || !Number.isInteger(executionContextId) || contexts.get(sessionId) !== executionContextId) return;
    let message;
    try { message = JSON.parse(payload); } catch { return; }
    if (!Number.isSafeInteger(message?.id)) return;
    let data, error;
    try { data = await request(message); } catch (cause) { error = cause.message; }
    if (contexts.get(sessionId) !== executionContextId) return;
    await cdp.call('Runtime.evaluate', {
      expression: `globalThis.sessionTagReply?.(...${JSON.stringify([message.id, error, data])})`,
      contextId: executionContextId,
    }, sessionId).catch(cause => reportError(cause.message));
  }

  cdp.on('Runtime.executionContextCreated', ({ context }, sid) => {
    if (context.name === worldName && context.auxData?.frameId === frames.get(sid)) contexts.set(sid, context.id);
  });
  cdp.on('Runtime.executionContextDestroyed', ({ executionContextId }, sid) => {
    if (contexts.get(sid) === executionContextId) contexts.delete(sid);
  });
  cdp.on('Runtime.executionContextsCleared', (_, sid) => contexts.delete(sid));
  cdp.on('Target.targetCreated', ({ targetInfo }) => void attach(targetInfo));
  cdp.on('Target.targetInfoChanged', ({ targetInfo }) => void attach(targetInfo));
  cdp.on('Target.targetDestroyed', ({ targetId }) => {
    frames.delete(targets.get(targetId));
    contexts.delete(targets.get(targetId));
    targets.delete(targetId);
  });
  cdp.on('Runtime.bindingCalled', reply);
  await cdp.call('Target.setDiscoverTargets', { discover: true });
}

async function launch() {
  const processes = await execute('/bin/ps', ['-ax', '-o', 'comm=']);
  if (processes.stdout.split('\n').some((item) => item.trim() === desktop)) {
    await execute('/usr/bin/open', ['-a', app]);
    return;
  }

  const child = spawn(desktop, ['--remote-debugging-pipe'], {
    stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'],
  });
  child.on('error', (error) => console.error(error.message));
  child.on('exit', (code) => { if (code) process.exitCode = code; });
  const cdp = connectPipe(child.stdio[3], child.stdio[4]);
  try {
    await mountSidebar(cdp, async () => {
      const { stdout } = await execute(process.execPath, [panelLauncher, '--print-url'], { timeout: 12000 });
      return stdout.trim();
    }, (message) => console.error('SessionTag:', message));
  } catch (error) {
    console.error('SessionTag 侧栏初始化失败，保留原窗口');
    throw error;
  }
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  if (process.argv[2] === '--detach') {
    const runner = spawn(process.execPath, [process.argv[1]], { detached: true, stdio: 'inherit' });
    runner.on('error', (error) => {
      console.error(error.message);
      process.exitCode = 1;
    });
    runner.unref();
  } else {
    try { await launch(); } catch (error) {
      console.error(error.message);
      process.exitCode = 1;
    }
  }
}
