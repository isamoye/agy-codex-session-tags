import { timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyTagPrefix } from './title-sync.mjs';
import { TAG_PALETTE } from './store.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const UI_DIR = join(__dirname, '..', 'ui');
// The installer bundles the shared panel beside the Sidecar template.
const PANEL_DIR = existsSync(join(UI_DIR, 'app.js')) ? UI_DIR : join(__dirname, '../../../../session-tags/ui');

function findPreloadJs(env = process.env) {
  const candidates = [
    env.ANTIGRAVITY_APP_DATA_DIR && join(env.ANTIGRAVITY_APP_DATA_DIR, 'lib', 'node_modules', 'sidecar_sdk', 'preload.js'),
    join(homedir(), '.gemini', 'antigravity', 'lib', 'node_modules', 'sidecar_sdk', 'preload.js'),
  ].filter(Boolean);

  for (const filePath of candidates) {
    if (existsSync(filePath)) {
      try {
        return readFileSync(filePath, 'utf8');
      } catch {}
    }
  }

  // Standalone browser preview fallback
  return `
window.sidecar = window.sidecar || {
  conversationId: new URLSearchParams(window.location.search).get('conversationId') || '',
  fetch(url, options = {}) {
    const token = new URLSearchParams(window.location.search).get('token') || '';
    const headers = new Headers(options.headers || {});
    headers.set('Content-Type', 'application/json');
    if (token) headers.set('X-Sidecar-Token', token);
    return fetch(url, { ...options, headers });
  },
  ui: {
    toggleConversation(id) {
      console.info('[standalone preview] toggleConversation:', id);
    }
  }
};
`;
}

function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

function readJsonBody(req, maxBytes = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error('请求体过大'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw.trim()) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('无效的 JSON 请求体'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(data));
}

export function readTagManagerUi() {
  return {
    html: readFileSync(join(UI_DIR, 'index.html'), 'utf8'),
    css: readFileSync(join(PANEL_DIR, 'styles.css'), 'utf8'),
    js: readFileSync(join(PANEL_DIR, 'app.js'), 'utf8'),
  };
}

function renderHtmlPage() {
  const { html, css, js } = readTagManagerUi();
  return html
    .replace('/*__INLINE_CSS__*/', () => css)
    .replace('/*__INLINE_JS__*/', () => js);
}

export function createTagManagerServer({
  store,
  conversations,
  uiToken = '',
  env = process.env,
} = {}) {
  const preloadJs = findPreloadJs(env);

  function isAuthorized(req, url) {
    if (!uiToken) return false;
    const headerToken = req.headers['x-sidecar-token'];
    const queryToken = url.searchParams.get('token');
    const provided = typeof headerToken === 'string' ? headerToken : (queryToken || '');
    return safeEqual(provided, uiToken);
  }

  async function syncConversationToAntigravity(conversationId, { extraKnownNames = [] } = {}) {
    if (!conversations?.isConfigured()) return null;
    const state = store.getState();
    const { syncTitlePrefix, syncNativeTags } = state.settings;
    if (!syncTitlePrefix && !syncNativeTags) return null;

    const activeNames = store.getConversationTagNames(conversationId);
    const patch = {};

    if (syncNativeTags && activeNames.length > 0) {
      patch.tags = activeNames;
    }

    if (syncTitlePrefix) {
      const current = await conversations.get(conversationId);
      const baseSource = current.title || current.summary || '';
      const known = [...store.getAllTagNames(), ...extraKnownNames];
      const nextTitle = applyTagPrefix(baseSource, activeNames, known);
      if (nextTitle && nextTitle !== current.title) {
        patch.title = nextTitle;
      }
    }

    if (Object.keys(patch).length === 0) return null;
    return conversations.update(conversationId, patch);
  }

  async function safeSyncMany(conversationIds, options = {}) {
    const warnings = [];
    const updatedConversations = [];
    for (const convId of conversationIds) {
      try {
        const updated = await syncConversationToAntigravity(convId, options);
        if (updated) updatedConversations.push(updated);
      } catch (err) {
        warnings.push(`${convId}: ${err.message}`);
      }
    }
    return { updatedConversations, warnings };
  }

  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', 'http://127.0.0.1');
      const pathname = url.pathname;
      const method = (req.method || 'GET').toUpperCase();
      // Static page & preload
      if (method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
        const html = renderHtmlPage();
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
        });
        res.end(html);
        return;
      }

      if (method === 'GET' && pathname === '/preload.js') {
        res.writeHead(200, {
          'Content-Type': 'application/javascript; charset=utf-8',
          'Cache-Control': 'no-store',
        });
        res.end(preloadJs);
        return;
      }

      // Fail closed even if the host did not supply a token.
      if (pathname.startsWith('/api/')) {
        if (!isAuthorized(req, url)) {
          sendJson(res, 401, { error: '未授权访问 (Invalid X-Sidecar-Token)' });
          return;
        }
      }

      if (method === 'GET' && pathname === '/api/health') {
        sendJson(res, 200, {
          ok: true,
          connectedToLs: Boolean(conversations?.isConfigured()),
        });
        return;
      }

      if (method === 'GET' && pathname === '/api/bootstrap') {
        const state = store.getState();
        let list = [];
        let lsError = '';
        if (conversations?.isConfigured()) {
          try {
            list = await conversations.listAll({ includeArchived: true });
          } catch (err) {
            lsError = err.message || '无法拉取会话列表';
          }
        } else {
          lsError = '未连接到 Antigravity 本地服务';
        }

        let projectNames = {};
        if (state.settings.groupByProject && list.length) {
          try {
            projectNames = await conversations.readProjectNames(list);
          } catch (err) {
            lsError = '项目名称读取失败，暂用项目编号。' + err.message;
          }
        }

        sendJson(res, 200, {
          ...state,
          projectNames,
          palette: TAG_PALETTE,
          conversations: list,
          lsError,
        });
        return;
      }

      // Create tag
      if (method === 'POST' && pathname === '/api/tags') {
        const body = await readJsonBody(req);
        const tag = store.createTag({ name: body.name, color: body.color });
        sendJson(res, 201, { tag, state: store.getState() });
        return;
      }

      if (method === 'PATCH' && pathname === '/api/tags') {
        store.reorderTags((await readJsonBody(req))?.tagIds);
        sendJson(res, 200, { state: store.getState() });
        return;
      }

      // Update / Delete tag: /api/tags/:id
      const tagMatch = pathname.match(/^\/api\/tags\/([^/]+)$/);
      if (tagMatch) {
        const tagId = decodeURIComponent(tagMatch[1]);
        if (method === 'PATCH') {
          const body = await readJsonBody(req);
          const { tag, prevName, affectedConversationIds } = store.updateTag(tagId, {
            name: body.name,
            color: body.color,
          });
          const sync = await safeSyncMany(affectedConversationIds, {
            extraKnownNames: [prevName],
          });
          sendJson(res, 200, {
            tag,
            state: store.getState(),
            updatedConversations: sync.updatedConversations,
            warnings: sync.warnings,
          });
          return;
        }

        if (method === 'DELETE') {
          const { removedTag, affectedConversationIds } = store.deleteTag(tagId);
          const sync = await safeSyncMany(affectedConversationIds, {
            extraKnownNames: [removedTag.name],
          });
          sendJson(res, 200, {
            removedTag,
            state: store.getState(),
            updatedConversations: sync.updatedConversations,
            warnings: sync.warnings,
          });
          return;
        }
      }

      const conversationMatch = pathname.match(/^\/api\/conversations\/([a-z\d-]+)$/i);
      if (conversationMatch && method === 'DELETE') {
        const id = conversationMatch[1];
        const current = await conversations.get(id);
        if (current?.id !== id || !current.archived) {
          sendJson(res, 409, { error: '仅可彻底删除已归档的会话，请刷新后重试' });
          return;
        }
        await conversations.deleteConversation(id);
        let warning;
        try {
          store.forgetConversation(id);
        } catch {
          warning = '会话已删除，但本地标签关联和备注清理失败';
        }
        sendJson(res, 200, { conversationId: id, warning });
        return;
      }

      const convTagsMatch = pathname.match(/^\/api\/conversations\/([^/]+)\/tags$/);
      if (convTagsMatch && method === 'GET') {
        const convId = decodeURIComponent(convTagsMatch[1]);
        const { tags, conversationTags } = store.getState();
        sendJson(res, 200, {
          tags,
          conversationTags: { [convId]: conversationTags[convId] || [] },
        });
        return;
      }

      if (convTagsMatch && method === 'POST') {
        const convId = decodeURIComponent(convTagsMatch[1]);
        const body = await readJsonBody(req);
        let nextTagIds;
        if (typeof body.toggleTagId === 'string') {
          nextTagIds = store.toggleConversationTag(convId, body.toggleTagId);
        } else if (Array.isArray(body.tagIds)) {
          nextTagIds = store.setConversationTags(convId, body.tagIds);
        } else {
          sendJson(res, 400, { error: '请提供 tagIds 或 toggleTagId' });
          return;
        }

        const sync = await safeSyncMany([convId]);
        sendJson(res, 200, {
          conversationId: convId,
          tagIds: nextTagIds,
          state: store.getState(),
          updatedConversation: sync.updatedConversations[0] || null,
          warnings: sync.warnings,
        });
        return;
      }

      // Conversation note: POST /api/conversations/:id/note
      const convNoteMatch = pathname.match(/^\/api\/conversations\/([^/]+)\/note$/);
      if (convNoteMatch && method === 'POST') {
        const convId = decodeURIComponent(convNoteMatch[1]);
        const body = await readJsonBody(req);
        const note = store.setConversationNote(convId, body.note ?? '');
        sendJson(res, 200, { conversationId: convId, note, state: store.getState() });
        return;
      }

      // Native annotations update: PATCH /api/conversations/:id/annotations
      const convAnnMatch = pathname.match(/^\/api\/conversations\/([^/]+)\/annotations$/);
      if (convAnnMatch && method === 'PATCH') {
        const convId = decodeURIComponent(convAnnMatch[1]);
        const body = await readJsonBody(req);
        const updated = await conversations.update(convId, body);
        sendJson(res, 200, { conversation: updated });
        return;
      }

      // Batch operations: POST /api/batch
      if (method === 'POST' && pathname === '/api/batch') {
        const body = await readJsonBody(req);
        const ids = Array.isArray(body.conversationIds)
          ? [...new Set(body.conversationIds.filter((id) => typeof id === 'string' && id))]
          : [];
        if (ids.length === 0) {
          sendJson(res, 400, { error: '请至少选择一个会话' });
          return;
        }

        const action = body.action;
        const warnings = [];
        const updatedConversations = [];

        if (action === 'addTags' || action === 'removeTags') {
          const tagIds = Array.isArray(body.tagIds) ? body.tagIds : [];
          store.batchModifyTags(ids, {
            addTagIds: action === 'addTags' ? tagIds : [],
            removeTagIds: action === 'removeTags' ? tagIds : [],
          });
          const sync = await safeSyncMany(ids);
          updatedConversations.push(...sync.updatedConversations);
          warnings.push(...sync.warnings);
        } else if (['archive', 'unarchive', 'pin', 'unpin', 'star', 'unstar'].includes(action)) {
          const patchMap = {
            archive: { archived: true },
            unarchive: { archived: false },
            pin: { pinned: true },
            unpin: { pinned: false },
            star: { starred: true },
            unstar: { starred: false },
          };
          for (const convId of ids) {
            try {
              const updated = await conversations.update(convId, patchMap[action]);
              if (updated) updatedConversations.push(updated);
            } catch (err) {
              warnings.push(`${convId}: ${err.message}`);
            }
          }
        } else {
          sendJson(res, 400, { error: `不支持的批量操作: ${action}` });
          return;
        }

        sendJson(res, 200, {
          state: store.getState(),
          updatedConversations,
          warnings,
        });
        return;
      }

      // Settings: PATCH /api/settings
      if (method === 'PATCH' && pathname === '/api/settings') {
        const body = await readJsonBody(req);
        const settings = store.updateSettings(body);
        sendJson(res, 200, { settings, state: store.getState() });
        return;
      }

      // Sync all tagged conversation title prefixes: POST /api/sync-titles
      if (method === 'POST' && pathname === '/api/sync-titles') {
        const state = store.getState();
        const convIds = Object.keys(state.conversationTags);
        const warnings = [];
        const updatedConversations = [];
        const known = store.getAllTagNames();

        for (const convId of convIds) {
          try {
            const current = await conversations.get(convId);
            const activeNames = store.getConversationTagNames(convId);
            const baseSource = current.title || current.summary || '';
            const nextTitle = applyTagPrefix(baseSource, activeNames, known);
            if (nextTitle && nextTitle !== current.title) {
              const updated = await conversations.update(convId, { title: nextTitle });
              updatedConversations.push(updated);
            }
          } catch (err) {
            warnings.push(`${convId}: ${err.message}`);
          }
        }

        sendJson(res, 200, {
          syncedCount: updatedConversations.length,
          updatedConversations,
          warnings,
        });
        return;
      }

      // Export / Import
      if (method === 'GET' && pathname === '/api/export') {
        sendJson(res, 200, store.getState());
        return;
      }

      if (method === 'POST' && pathname === '/api/import') {
        const body = await readJsonBody(req);
        const merge = body.merge !== false;
        const nextState = store.importData(body.data || body, { merge });
        sendJson(res, 200, { state: nextState });
        return;
      }

      sendJson(res, 404, { error: 'Not found' });
    } catch (err) {
      const status = err?.message?.includes('不能为空') || err?.message?.includes('已存在') || err?.message?.includes('无效')
        ? 400
        : (err?.message?.includes('未找到') ? 404 : 500);
      sendJson(res, status, { error: err?.message || '服务器内部错误' });
    }
  });

  return {
    server,
    listen(port = 0, host = '127.0.0.1') {
      return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, host, () => {
          server.removeListener('error', reject);
          resolve(server.address());
        });
      });
    },
    close() {
      return new Promise((resolve) => server.close(() => resolve()));
    },
  };
}
