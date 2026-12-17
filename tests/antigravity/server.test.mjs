import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createTagStore } from '../../plugins/agy-session-tags/sidecars/tag-manager/lib/store.mjs';
import { createTagManagerServer } from '../../plugins/agy-session-tags/sidecars/tag-manager/lib/server.mjs';
import { createConversationClient } from '../../plugins/agy-session-tags/sidecars/tag-manager/lib/conversations.mjs';

function createMockConversations(initial = []) {
  const map = new Map(initial.map((c) => [c.id, { ...c }]));
  const updates = [];

  return {
    updates,
    isConfigured: () => true,
    async listAll() {
      return [...map.values()];
    },
    async readProjectNames() {
      return { 'proj-1': '测试项目' };
    },
    async get(id) {
      const c = map.get(id);
      if (!c) throw new Error('not found');
      return { ...c };
    },
    async update(id, patch) {
      const prev = map.get(id);
      if (!prev) throw new Error('not found');
      const next = {
        ...prev,
        ...patch,
        displayTitle: (patch.title ?? prev.title) || prev.summary || '未命名会话',
        nativeTags: patch.tags ?? prev.nativeTags,
      };
      map.set(id, next);
      updates.push({ id, patch });
      return { ...next };
    },
  };
}

describe('TagManagerServer HTTP API', () => {
  it('rechecks archive status and clears local data only after native deletion succeeds', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'agy-session-tags-delete-'));
    const store = createTagStore(dir);
    const tag = store.createTag({ name: '保留标签' });
    store.setConversationTags('conv-a', [tag.id]);
    store.setConversationNote('conv-a', '备注');
    store.setConversationNote('conv-b', '其他会话');
    let archived = false;
    let deletes = 0;
    const conversations = createConversationClient({
      lsAddress: 'localhost', csrfToken: 'test',
      async fetchImpl(url, opts) {
        assert.deepEqual(JSON.parse(opts.body), { conversationId: 'conv-a' });
        if (url.endsWith('/GetConversation')) {
          return Response.json({ conversation: { id: 'conv-a', annotations: { archived } } });
        }
        assert.equal(url, 'http://localhost/product.v1.ConversationService/DeleteConversation');
        return ++deletes === 1 ? Response.json({ message: 'failed' }, { status: 500 }) : Response.json({});
      },
    });
    const srv = createTagManagerServer({ store, conversations, uiToken: 'test' });
    const { port } = await srv.listen(0, '127.0.0.1');
    const url = `http://127.0.0.1:${port}/api/conversations/conv-a`;
    const remove = () => fetch(url, { method: 'DELETE', headers: { 'X-Sidecar-Token': 'test' } });
    try {
      assert.equal((await fetch(url, { method: 'DELETE' })).status, 401);
      assert.equal((await remove()).status, 409);
      assert.equal(deletes, 0);
      archived = true;
      assert.equal((await remove()).status, 500);
      assert.equal(store.getState().conversationNotes['conv-a'], '备注');
      assert.deepEqual(store.getConversationTagNames('conv-a'), [tag.name]);
      const result = await remove();
      assert.equal(result.status, 200);
      assert.deepEqual(await result.json(), { conversationId: 'conv-a' });
      const saved = createTagStore(dir).getState();
      assert.deepEqual(saved.conversationNotes, { 'conv-b': '其他会话' });
      assert.deepEqual(saved.conversationTags, {});
      assert.deepEqual(saved.tags, [tag]);
    } finally {
      await srv.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('enforces X-Sidecar-Token, serves UI & preload, and syncs tags/titles', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'agy-session-tags-srv-'));
    const store = createTagStore(dir);
    const mockConvs = createMockConversations([
      {
        id: 'conv-a',
        title: '重构鉴权逻辑',
        summary: '重构鉴权逻辑',
        displayTitle: '重构鉴权逻辑',
        pinned: false,
        starred: false,
        archived: false,
        nativeTags: [],
        projectId: 'proj-1',
        runState: 'RUN_STATE_IDLE',
        updateTime: '2026-12-16T08:00:00Z',
      },
    ]);

    const uiToken = 'secret-test-token';
    const srv = createTagManagerServer({ store, conversations: mockConvs, uiToken });
    const addr = await srv.listen(0, '127.0.0.1');
    const base = `http://127.0.0.1:${addr.port}`;

    try {
      // Static HTML renders with inlined CSS & JS
      const htmlRes = await fetch(`${base}/`);
      assert.equal(htmlRes.status, 200);
      const html = await htmlRes.text();
      assert.ok(html.includes('<title>SessionTag</title>'));
      assert.ok(html.includes('loadBootstrap'));
      assert.ok(!html.includes('/*__INLINE_JS__*/'));

      // Unauthorized API call rejected
      const unauth = await fetch(`${base}/api/bootstrap`);
      assert.equal(unauth.status, 401);

      const headers = {
        'Content-Type': 'application/json',
        'X-Sidecar-Token': uiToken,
      };

      // Authorized bootstrap succeeds
      const bootRes = await fetch(`${base}/api/bootstrap`, { headers });
      assert.equal(bootRes.status, 200);
      const boot = await bootRes.json();
      assert.equal(boot.conversations.length, 1);
      assert.equal(boot.conversations[0].id, 'conv-a');

      assert.deepEqual(boot.projectNames, {});
      const grouping = await fetch(`${base}/api/settings`, {
        method: 'PATCH', headers, body: JSON.stringify({ groupByProject: true }),
      });
      assert.equal(grouping.status, 200);
      const grouped = await (await fetch(`${base}/api/bootstrap`, { headers })).json();
      assert.equal(grouped.settings.groupByProject, true);
      assert.equal(grouped.projectNames[grouped.conversations[0].projectId], '测试项目');

      // Enable title prefix sync
      const setRes = await fetch(`${base}/api/settings`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ syncTitlePrefix: true, syncNativeTags: true }),
      });
      assert.equal(setRes.status, 200);

      // Create tag and attach to conv-a
      const tagRes = await fetch(`${base}/api/tags`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ name: '高优', color: '#ef4444' }),
      });
      assert.equal(tagRes.status, 201);
      const { tag } = await tagRes.json();

      const bindRes = await fetch(`${base}/api/conversations/conv-a/tags`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ toggleTagId: tag.id }),
      });
      assert.equal(bindRes.status, 200);
      const bindData = await bindRes.json();
      assert.equal(bindData.updatedConversation.title, '[高优] 重构鉴权逻辑');
      assert.deepEqual(bindData.updatedConversation.nativeTags, ['高优']);

      const quickPickerUrl = `${base}/api/conversations/conv-a/tags`;
      assert.equal((await fetch(quickPickerUrl)).status, 401);
      const picker = await (await fetch(quickPickerUrl, { headers })).json();
      assert.deepEqual(picker.tags, [tag]);
      assert.deepEqual(picker.conversationTags, { 'conv-a': [tag.id] });

      const other = store.createTag({ name: '评审' });
      store.setConversationTags('conv-a', [tag.id, other.id]);
      const updates = mockConvs.updates.length;
      const reorder = tagIds => fetch(base + '/api/tags', {
        method: 'PATCH', headers, body: JSON.stringify({ tagIds }),
      });
      const ordered = [other.id, tag.id];
      const { state } = await (await reorder(ordered)).json();
      assert.deepEqual(state.tags, [other, tag]);
      assert.deepEqual(state.conversationTags['conv-a'], ordered);
      assert.equal((await reorder([tag.id, tag.id])).status, 400);
      assert.deepEqual(createTagStore(dir).getState(), state);
      assert.equal(mockConvs.updates.length, updates);
      store.deleteTag(other.id);

      // Rename tag propagates to conversation title
      const renRes = await fetch(`${base}/api/tags/${tag.id}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ name: 'P0' }),
      });
      assert.equal(renRes.status, 200);
      const renData = await renRes.json();
      assert.equal(renData.updatedConversations[0].title, '[P0] 重构鉴权逻辑');

      // Batch pin
      const batchRes = await fetch(`${base}/api/batch`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ conversationIds: ['conv-a'], action: 'pin' }),
      });
      assert.equal(batchRes.status, 200);
      const batchData = await batchRes.json();
      assert.equal(batchData.updatedConversations[0].pinned, true);
    } finally {
      await srv.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

it('denies API access if the host omits the Sidecar token', async () => {
  const app = createTagManagerServer();
  const { port } = await app.listen();
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/export`);
    assert.equal(res.status, 401);
  } finally {
    await app.close();
  }
});
