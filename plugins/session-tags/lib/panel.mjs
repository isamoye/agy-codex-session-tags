import { randomBytes, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createTagStore, TAG_PALETTE, THREAD_ID } from './store.mjs';
import { listConversations, readConversation, setArchived } from './codex.mjs';

const assets = new Map([
  ['/', ['index.html', 'text/html']],
  ['/styles.css', ['styles.css', 'text/css']],
  ['/app.js', ['app.js', 'text/javascript']],
  ['/browser.js', ['browser.js', 'text/javascript']],
]);

class InputError extends Error {}

async function readJson(request) {
  if (request.headers['content-type'] !== 'application/json') throw new InputError('需要 JSON 请求体');
  const chunks = [];
  let size = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > 2 * 1024 * 1024) {
      request.resume();
      throw new InputError('请求体超过 2 MB');
    }
    chunks.push(chunk);
  }
  let data;
  try { data = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch {}
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new InputError('无效的 JSON 请求体');
  return data;
}

function sendJson(response, status, data) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(data));
}

export async function startPanel({ dataDir, port, list = listConversations, read = readConversation, archive = setArchived }) {
  const store = createTagStore(dataDir);
  const token = randomBytes(32).toString('base64url');
  const secret = Buffer.from('Bearer ' + token);
  const known = new Map();
  const pending = new Set();
  let origin;

  function requireThread(id) {
    const item = THREAD_ID.test(id) && known.get(id);
    if (!item) throw new InputError('未找到该会话，请刷新列表');
    return item;
  }

  async function archiveThreads(items, archived) {
    if (items.some((item) => pending.has(item.id))) {
      throw new InputError('所选会话有操作正在处理，请稍后再试');
    }
    for (const item of items) pending.add(item.id);
    try {
      const result = await archive(items, archived);
      for (const item of result.updatedConversations) known.set(item.id, item);
      return result;
    } finally {
      for (const item of items) pending.delete(item.id);
    }
  }

  const server = createServer(async (request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Content-Security-Policy',
      "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    if (request.headers.host !== new URL(origin).host ||
        (request.headers.origin && request.headers.origin !== origin) ||
        request.headers['sec-fetch-site'] === 'cross-site' && request.url.startsWith('/api/')) {
      return sendJson(response, 403, { error: '仅接受面板本地请求' });
    }

    try {
      const url = new URL(request.url, origin);
      const path = url.pathname;
      const method = request.method;
      if (method === 'GET' && assets.has(path)) {
        const [file, type] = assets.get(path);
        const content = await readFile(new URL('../ui/' + file, import.meta.url));
        response.writeHead(200, { 'Content-Type': type + '; charset=utf-8' });
        return response.end(content);
      }
      const supplied = Buffer.from(request.headers.authorization || '');
      if (supplied.length !== secret.length || !timingSafeEqual(supplied, secret)) {
        return sendJson(response, 401, { error: '请从 Codex 重新打开 SessionTag' });
      }
      if (method === 'GET' && path === '/api/health') return sendJson(response, 200, { ok: true });
      if (method === 'GET' && path === '/api/bootstrap') {
        const result = await list(url.searchParams.get('archived') === '1');
        for (const item of result.conversations) known.set(item.id, item);
        return sendJson(response, 200, { ...store.getState(), ...result, palette: TAG_PALETTE });
      }
      if (method === 'GET' && path === '/api/export') return sendJson(response, 200, store.getState());

      const stateResponse = (extra = {}, status = 200) =>
        sendJson(response, status, { ...extra, state: store.getState() });
      const tag = path.match(/^\/api\/tags\/([^/]+)$/);
      const conversation = path.match(/^\/api\/conversations\/([^/]+)\/(tags|note|annotations)$/);
      if (method === 'POST' && path === '/api/tags') {
        return stateResponse({ tag: store.createTag(await readJson(request)) }, 201);
      }
      if (method === 'PATCH' && path === '/api/tags') {
        store.reorderTags((await readJson(request))?.tagIds);
        return stateResponse();
      }
      if (tag && method === 'PATCH') {
        return stateResponse({ tag: store.updateTag(decodeURIComponent(tag[1]), await readJson(request)) });
      }
      if (tag && method === 'DELETE') {
        store.deleteTag(decodeURIComponent(tag[1]));
        return stateResponse();
      }
      if (conversation && ['POST', 'PATCH'].includes(method)) {
        const id = decodeURIComponent(conversation[1]);
        if (method === 'POST' && conversation[2] === 'tags' && THREAD_ID.test(id) && !known.has(id)) {
          const thread = await read(id);
          if (thread?.id === id) known.set(id, thread);
        }
        const item = requireThread(id);
        const body = await readJson(request);
        if (method === 'POST' && conversation[2] === 'tags' &&
            typeof body.selected === 'boolean' && typeof body.tagId === 'string') {
          store.batchModifyTags([item.id], { [body.selected ? 'addTagIds' : 'removeTagIds']: [body.tagId] });
          return stateResponse();
        }
        if (method === 'POST' && conversation[2] === 'note' && typeof body.note === 'string') {
          store.setConversationNote(item.id, body.note);
          return stateResponse();
        }
        if (method === 'PATCH' && conversation[2] === 'annotations' && typeof body.archived === 'boolean') {
          const result = await archiveThreads([requireThread(item.id)], body.archived);
          if (result.warnings.length) throw new Error(result.warnings[0]);
          return stateResponse({ conversation: result.updatedConversations[0] ?? requireThread(item.id) });
        }
        throw new InputError('无效的会话操作');
      }
      if (method === 'POST' && path === '/api/batch') {
        const { conversationIds, action, tagIds } = await readJson(request);
        if (!Array.isArray(conversationIds) || !conversationIds.length) throw new InputError('请先选择会话');
        const items = [...new Set(conversationIds)].map(requireThread);
        if (action === 'archive') return stateResponse(await archiveThreads(items, true));
        if (['addTags', 'removeTags'].includes(action) && Array.isArray(tagIds) && tagIds.length) {
          store.batchModifyTags(items.map((item) => item.id), {
            [action === 'addTags' ? 'addTagIds' : 'removeTagIds']: tagIds,
          });
          return stateResponse();
        }
        throw new InputError('无效的批量操作');
      }
      if (method === 'PATCH' && path === '/api/settings') {
        const { groupByProject } = await readJson(request);
        if (typeof groupByProject !== 'boolean') throw new InputError('需要指定分组方式');
        store.updateSettings(groupByProject);
        return stateResponse();
      }
      if (method === 'POST' && path === '/api/import') {
        store.importData(await readJson(request));
        return stateResponse();
      }
      return sendJson(response, 404, { error: '未找到面板接口' });
    } catch (error) {
      const invalid = error instanceof InputError || error instanceof URIError ||
        /^(无效|标签名称不能为空|标签「|未找到)/.test(error.message);
      return sendJson(response, invalid ? 400 : 500, { error: error.message });
    }
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  origin = 'http://127.0.0.1:' + server.address().port;
  return { server, origin, token };
}
