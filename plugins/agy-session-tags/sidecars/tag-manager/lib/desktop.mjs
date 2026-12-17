import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { readTagManagerUi } from './server.mjs';

const WORLD = 'agy-session-tags';
const BINDING = 'sessionTagsCall';
const PORT_FILE = join(homedir(), 'Library', 'Application Support', 'Antigravity', 'DevToolsActivePort');
const API_ROUTES = {
  GET: /^\/api\/(bootstrap|export|conversations\/[a-z\d-]+\/tags)$/i,
  POST: /^\/api\/(tags|batch|import|sync-titles|conversations\/[a-z\d-]+\/(tags|note))$/i,
  PATCH: /^\/api\/(settings|tags|tags\/[^/?#]+|conversations\/[a-z\d-]+\/annotations)$/i,
  DELETE: /^\/api\/(tags\/[^/?#]+|conversations\/[a-z\d-]+)$/i,
};

async function attach(url, source, apiOrigin, uiToken, store) {
  const socket = new WebSocket(url);
  const pending = new Map();
  const contexts = new Set();
  const timeout = AbortSignal.timeout(5000);
  let nextId = 0;
  let mainFrameId;

  function send(method, params = {}) {
    return new Promise((resolve, reject) => {
      if (socket.readyState !== WebSocket.OPEN) {
        reject(new Error('Antigravity 调试连接已关闭'));
        return;
      }
      const id = ++nextId;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(method + ' 调用超时'));
      }, 5000);
      pending.set(id, (error, result) => {
        clearTimeout(timer);
        if (error) reject(new Error(error.message));
        else resolve(result);
      });
      socket.send(JSON.stringify({ id, method, params }));
    });
  }

  function syncSidebar() {
    const { tags, conversationTags } = store.getState();
    const expression = `globalThis.sessionTagsDesktop?.setSidebarTags(${JSON.stringify(tags)},${JSON.stringify(Object.entries(conversationTags))})`;
    for (const contextId of contexts) {
      send('Runtime.evaluate', { expression, contextId }).catch(() => {});
    }
  }

  async function reply({ executionContextId, payload }) {
    if (!contexts.has(executionContextId)) return;
    if (payload === 'sidebar-ready') return syncSidebar();
    let request;
    try { request = JSON.parse(payload); } catch { return; }
    const { id, path, method, body } = request || {};
    if (!Number.isSafeInteger(id)) return;
    let status = 400;
    let data = { error: '无效的标签服务请求' };
    if (typeof method === 'string' && Object.hasOwn(API_ROUTES, method)
      && typeof path === 'string' && API_ROUTES[method].test(path)
      && (body === undefined || (method !== 'GET' && typeof body === 'string' && body.length <= 1024 * 1024))) {
      try {
        const res = await fetch(apiOrigin + path, {
          method, body, signal: AbortSignal.timeout(25000), redirect: 'error',
          headers: { 'Content-Type': 'application/json', 'X-Sidecar-Token': uiToken },
        });
        status = res.status;
        data = await res.json();
      } catch {
        status = 503;
        data = { error: '标签服务暂不可用' };
      }
    }
    if (!contexts.has(executionContextId)) return;
    await send('Runtime.evaluate', {
      expression: `globalThis.sessionTagsDesktop?.reply(${id},${status},${JSON.stringify(data)})`,
      contextId: executionContextId,
    }).catch(() => {});
  }

  socket.addEventListener('message', event => {
    const { id, error, result, method, params } = JSON.parse(event.data);
    if (id) {
      const complete = pending.get(id);
      pending.delete(id);
      complete?.(error, result);
      return;
    }
    if (method === 'Runtime.executionContextCreated' && params.context.name === WORLD &&
        mainFrameId && params.context.auxData?.frameId === mainFrameId) contexts.add(params.context.id);
    if (method === 'Runtime.executionContextDestroyed') contexts.delete(params.executionContextId);
    if (method === 'Runtime.executionContextsCleared') contexts.clear();
    if (method === 'Runtime.bindingCalled' && params.name === BINDING) void reply(params);
  });
  socket.addEventListener('close', () => {
    store.changes.removeEventListener('change', syncSidebar);
    contexts.clear();
    for (const complete of pending.values()) complete({ message: 'Antigravity 调试连接已关闭' });
    pending.clear();
  }, { once: true });

  try {
    await new Promise((resolve, reject) => {
      socket.addEventListener('open', resolve, { once: true });
      socket.addEventListener('error', () => reject(new Error('无法连接 Antigravity 调试端口')), { once: true });
      timeout.addEventListener('abort', () => reject(timeout.reason), { once: true });
    });
    mainFrameId = (await send('Page.getFrameTree')).frameTree.frame.id;
    await send('Runtime.enable');
    await send('Runtime.addBinding', { name: BINDING, executionContextName: WORLD });
    store.changes.addEventListener('change', syncSidebar);
    const { identifier } = await send('Page.addScriptToEvaluateOnNewDocument', {
      source, worldName: WORLD, runImmediately: true,
    });
    return {
      isOpen: () => socket.readyState === WebSocket.OPEN,
      async ensureMounted() {
        if (!contexts.size) return;
        const checks = await Promise.allSettled([...contexts].map(contextId => send('Runtime.evaluate', {
          expression: "window === window.top && document.readyState !== 'loading' && !globalThis.sessionTagsDesktop",
          contextId,
          returnByValue: true,
        }).then(result => {
          if (result.result.value === true) {
            return send('Runtime.evaluate', { expression: source, contextId });
          }
        })));
        for (const check of checks) {
          if (check.status === 'fulfilled' && check.value?.exceptionDetails) {
            throw new Error(check.value.exceptionDetails.exception?.description || '桌面标签初始化失败');
          }
        }
      },
      async close() {
        await Promise.allSettled([
          send('Page.removeScriptToEvaluateOnNewDocument', { identifier }),
          ...[...contexts].map(contextId => send('Runtime.evaluate', {
            expression: 'globalThis.sessionTagsDesktop?.dispose()', contextId,
          })),
        ]);
        socket.close();
      },
    };
  } catch (err) {
    socket.close();
    throw err;
  }
}

export function startDesktopTags({ apiPort, uiToken, store }) {
  if (process.platform !== 'darwin' || typeof WebSocket !== 'function' || !uiToken) return async () => {};
  const { html, css, js } = readTagManagerUi();
  const desktop = readFileSync(new URL('../ui/desktop.js', import.meta.url), 'utf8');
  const source = `(() => {
    if (window !== window.top) return;
    ${js}
    ${desktop}
    const init = () => mountDesktopTags(${JSON.stringify(html)}, ${JSON.stringify(css)}, ${JSON.stringify(BINDING)});
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
    else init();
  })();`;
  const clients = new Map();
  const apiOrigin = 'http://127.0.0.1:' + apiPort;
  let stopped = false;
  let timer;
  let warned = false;

  async function findWindows() {
    try {
      let port;
      try {
        port = readFileSync(PORT_FILE, 'utf8').split(/\s+/, 1)[0];
      } catch (err) {
        if (err.code === 'ENOENT') return;
        throw err;
      }
      if (!/^\d{1,5}$/.test(port) || Number(port) < 1 || Number(port) > 65535) return;
      const endpoint = `127.0.0.1:${port}`;
      const response = await fetch('http://' + endpoint + '/json/list', {
        signal: AbortSignal.timeout(1500), redirect: 'error',
      });
      if (!response.ok) return;
      const windows = (await response.json()).filter(target => target.type === 'page'
        && /^http:\/\/127\.0\.0\.1:\d+\//.test(target.url)
        && /^ws:\/\/127\.0\.0\.1:\d+\/devtools\/page\/[a-f\d]+$/i.test(target.webSocketDebuggerUrl)
        && new URL(target.webSocketDebuggerUrl).host === endpoint);
      for (const [url, client] of clients) {
        if (!client.isOpen() || !windows.some(window => window.webSocketDebuggerUrl === url)) {
          clients.delete(url);
          await client.close();
        } else {
          await client.ensureMounted();
        }
      }
      for (const { webSocketDebuggerUrl: url } of windows) {
        if (stopped || clients.has(url)) continue;
        const client = await attach(url, source, apiOrigin, uiToken, store);
        if (stopped) await client.close();
        else {
          clients.set(url, client);
          console.log('[agy-session-tags] Desktop UI connected');
        }
      }
      warned = false;
    } catch (err) {
      if (!warned && !['ECONNREFUSED', 'ETIMEDOUT'].includes(err.cause?.code)) {
        console.warn('[agy-session-tags] Desktop UI:', err.message);
        warned = true;
      }
    } finally {
      if (!stopped) {
        timer = setTimeout(findWindows, 3000);
        timer.unref();
      }
    }
  }

  void findWindows();
  return async () => {
    stopped = true;
    clearTimeout(timer);
    await Promise.allSettled([...clients.values()].map(client => client.close()));
    clients.clear();
  };
}
