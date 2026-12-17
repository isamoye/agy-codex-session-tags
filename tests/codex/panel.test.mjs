import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { startPanel } from '../../plugins/session-tags/lib/panel.mjs';
import { createTagStore } from '../../plugins/session-tags/lib/store.mjs';

test('面板鉴权、单条与批量打标、备份、归档与恢复', async (t) => {
  const dataDir = await mkdtemp(join(tmpdir(), 'codex-sessiontag-test-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const first = { id: 'thr_a', displayTitle: '会话 A', archived: false, projectId: '/demo/a' };
  const second = { ...first, id: 'thr_b', displayTitle: '会话 B' };
  const threads = [first, second];
  const panel = await startPanel({
    dataDir, port: 0,
    async list(includeArchived) {
      return { conversations: threads.filter((item) => includeArchived || !item.archived) };
    },
    async archive(items, archived) {
      const updatedConversations = items.map((item) => {
        const current = threads.find((thread) => thread.id === item.id);
        current.archived = archived;
        return { ...current };
      });
      return { updatedConversations, warnings: [] };
    },
  });
  t.after(() => new Promise((resolve) => panel.server.close(resolve)));

  async function api(path, method = 'GET', body, status = 200) {
    const headers = { Authorization: 'Bearer ' + panel.token };
    if (body) headers['Content-Type'] = 'application/json';
    const response = await fetch(panel.origin + '/api' + path, {
      method, headers, body: body && JSON.stringify(body),
    });
    const result = await response.json();
    assert.equal(response.status, status, JSON.stringify(result));
    return result;
  }

  assert.equal((await fetch(panel.origin + '/api/bootstrap')).status, 401);
  assert.equal((await fetch(panel.origin + '/api/bootstrap', {
    headers: { Origin: 'https://example.org', Authorization: 'Bearer ' + panel.token },
  })).status, 403);
  assert.equal((await api('/bootstrap')).conversations.length, 2);

  const { tag } = await api('/tags', 'POST', { name: '调研' }, 201);
  const { tag: other } = await api('/tags', 'POST', { name: '开发' }, 201);
  await api('/batch', 'POST', { conversationIds: ['thr_a'], action: 'addTags', tagIds: [tag.id, other.id] });
  const tagIds = [other.id, tag.id];
  const { state } = await api('/tags', 'PATCH', { tagIds });
  assert.deepEqual(state.tags, [other, tag]);
  assert.deepEqual(state.conversationTags.thr_a, tagIds);
  for (const invalid of [[tag.id], [tag.id, tag.id], [tag.id, 'unknown'], null]) {
    await api('/tags', 'PATCH', { tagIds: invalid }, 400);
  }
  assert.deepEqual(createTagStore(dataDir).getState(), state);
  await api('/tags/' + other.id, 'DELETE');
  const link = { tagId: tag.id, selected: true };
  await api('/conversations/thr_a/tags', 'POST', link);
  await api('/conversations/thr_a/tags', 'POST', link);
  await api('/conversations/thr_a/note', 'POST', { note: ' 项目结论 ' });
  await api('/settings', 'PATCH', { groupByProject: true });
  await api('/batch', 'POST', { conversationIds: ['thr_a', 'thr_b'], action: 'addTags', tagIds: [tag.id] });
  const backup = await api('/export');
  assert.deepEqual(backup.conversationTags, { thr_a: [tag.id], thr_b: [tag.id] });
  assert.equal(backup.conversationNotes.thr_a, '项目结论');
  assert.equal(backup.settings.groupByProject, true);
  assert.deepEqual(createTagStore(dataDir).getState(), backup);
  await api('/batch', 'POST', { conversationIds: ['thr_b'], action: 'removeTags', tagIds: [tag.id] });
  await api('/import', 'POST', backup);
  assert.deepEqual(await api('/export'), backup);

  await api('/batch', 'POST', { conversationIds: ['thr_a'], action: 'archive' });
  assert.deepEqual((await api('/bootstrap')).conversations.map((item) => item.id), ['thr_b']);
  assert.equal((await api('/bootstrap?archived=1')).conversations[0].archived, true);
  await api('/conversations/thr_a/annotations', 'PATCH', { archived: false });
  assert.equal((await api('/bootstrap')).conversations.length, 2);
  await api('/conversations/thr_unknown/annotations', 'PATCH', { archived: true }, 400);
  await api('/import', 'POST', { tags: [] }, 400);
  assert.deepEqual(await api('/export'), backup);
});

test('未打开管理页也能给本机会话打标签，只校验目标会话，不拉取列表', async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'codex-sessiontag-quick-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const reads = [];
  const panel = await startPanel({
    dataDir, port: 0, list: assert.fail,
    async read(id) {
      reads.push(id);
      return id === 'thr_local' ? { id } : null;
    },
  });
  t.after(() => new Promise(resolve => panel.server.close(resolve)));
  const post = (path, body) => fetch(panel.origin + '/api/' + path, {
    method: 'POST', headers: { Authorization: 'Bearer ' + panel.token, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const { tag } = await (await post('tags', { name: '工作' })).json();
  const set = (id, selected) => post('conversations/' + id + '/tags', { selected, tagId: tag.id });
  assert.equal((await set('bad', true)).status, 400);
  assert.equal((await set('thr_unknown', true)).status, 400);
  assert.deepEqual((await (await set('thr_local', true)).json()).state.conversationTags, { thr_local: [tag.id] });
  assert.deepEqual((await (await set('thr_local', false)).json()).state.conversationTags, {});
  assert.deepEqual(reads, ['thr_unknown', 'thr_local']);
});
