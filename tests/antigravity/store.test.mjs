import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createTagStore } from '../../plugins/agy-session-tags/sidecars/tag-manager/lib/store.mjs';

function withTempStore(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'agy-session-tags-test-'));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe('TagStore', () => {
  it('creates, updates, toggles, persists, and deletes tags atomically', () => {
    withTempStore((dir) => {
      const store = createTagStore(dir);
      const t1 = store.createTag({ name: '工作', color: '#3b82f6' });
      const t2 = store.createTag({ name: 'Bug', color: '#ef4444' });

      assert.throws(() => store.createTag({ name: 'bug' }), /已存在/);

      const changes = [];
      store.changes.addEventListener('change', () => changes.push(store.getConversationTagNames('conv-1')));
      store.toggleConversationTag('conv-1', t1.id);
      store.toggleConversationTag('conv-1', t2.id);
      assert.deepEqual(changes, [['工作'], ['工作', 'Bug']]);
      assert.deepEqual(store.getConversationTagNames('conv-1'), ['工作', 'Bug']);

      // Reload from disk to verify persistence
      const reloaded = createTagStore(dir);
      assert.deepEqual(reloaded.getConversationTagNames('conv-1'), ['工作', 'Bug']);

      const updated = reloaded.updateTag(t1.id, { name: '核心工作', color: '#10b981' });
      assert.equal(updated.prevName, '工作');
      assert.deepEqual(updated.affectedConversationIds, ['conv-1']);
      assert.deepEqual(reloaded.getConversationTagNames('conv-1'), ['核心工作', 'Bug']);

      const removed = reloaded.deleteTag(t2.id);
      assert.equal(removed.removedTag.name, 'Bug');
      assert.deepEqual(reloaded.getConversationTagNames('conv-1'), ['核心工作']);
    });
  });

  it('supports batch modifications, notes, settings, and merge import', () => {
    withTempStore((dir) => {
      const store = createTagStore(dir);
      const t1 = store.createTag({ name: '调研' });
      const t2 = store.createTag({ name: '归档候选' });

      store.batchModifyTags(['c1', 'c2'], { addTagIds: [t1.id, t2.id] });
      store.batchModifyTags(['c2'], { removeTagIds: [t2.id] });

      assert.deepEqual(store.getConversationTagNames('c1'), ['调研', '归档候选']);
      assert.deepEqual(store.getConversationTagNames('c2'), ['调研']);

      store.setConversationNote('c1', '需要下周评审');
      assert.equal(store.getState().conversationNotes['c1'], '需要下周评审');

      assert.equal(store.getState().settings.groupByProject, false);
      store.updateSettings({ groupByProject: true });
      store.updateSettings({ syncTitlePrefix: true });
      assert.equal(store.getState().settings.syncTitlePrefix, true);
      assert.equal(createTagStore(dir).getState().settings.groupByProject, true);

      // Merge import
      const merged = store.importData({
        tags: [
          { id: 'ext_1', name: '调研', color: '#000000' },
          { id: 'ext_2', name: '新分类', color: '#8b5cf6' },
        ],
        conversationTags: {
          c3: ['ext_1', 'ext_2'],
        },
        conversationNotes: {
          c3: '导入备注',
        },
      }, { merge: true });

      assert.equal(merged.tags.length, 3);
      assert.deepEqual(store.getConversationTagNames('c3'), ['调研', '新分类']);
      assert.equal(merged.conversationNotes['c3'], '导入备注');
    });
  });
});

it('rejects Codex imports and refuses to overwrite unreadable data', () => {
  withTempStore(dir => {
    const store = createTagStore(dir);
    assert.throws(() => store.importData({ app: 'codex-session-tags', version: 1, tags: [] }), /无效/);
    writeFileSync(store.filePath, '{');
    assert.throws(() => createTagStore(dir), /无法读取/);
  });
});
