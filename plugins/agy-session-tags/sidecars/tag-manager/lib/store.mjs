import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

export const TAG_PALETTE = [
  '#3b82f6', // Blue
  '#10b981', // Emerald
  '#f59e0b', // Amber
  '#ef4444', // Red
  '#8b5cf6', // Violet
  '#ec4899', // Pink
  '#06b6d4', // Cyan
  '#f97316', // Orange
  '#6366f1', // Indigo
  '#64748b', // Slate
];

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

function defaultData() {
  return {
    version: 1,
    tags: [],
    conversationTags: {},
    conversationNotes: {},
    settings: {
      groupByProject: false,
      syncTitlePrefix: false,
      syncNativeTags: true,
    },
  };
}

function sanitizeColor(color) {
  if (typeof color === 'string' && HEX_COLOR_RE.test(color.trim())) {
    return color.trim().toLowerCase();
  }
  return TAG_PALETTE[0];
}

function sanitizeTagName(name) {
  if (typeof name !== 'string') return '';
  return name.trim().replace(/\s+/g, ' ').slice(0, 32);
}

function sanitizeNote(note) {
  if (typeof note !== 'string') return '';
  return note.trim().slice(0, 500);
}

export function createTagStore(dataDir) {
  const filePath = join(dataDir, 'tags-store.json');
  const changes = new EventTarget();
  let state;
  try {
    state = normalizeState(JSON.parse(readFileSync(filePath, 'utf8')));
  } catch (error) {
    if (error.code !== 'ENOENT') throw new Error('无法读取 SessionTag 数据文件', { cause: error });
    state = defaultData();
  }
  let saved = structuredClone(state);

  function normalizeState(raw) {
    if (raw?.app != null || (raw?.version != null && raw.version !== 1) || !Array.isArray(raw?.tags)) {
      throw new Error('无效的 Antigravity SessionTag 备份');
    }

    const tags = [];
    const validIds = new Set();
    const seenNames = new Set();
    if (Array.isArray(raw.tags)) {
      for (const item of raw.tags) {
        if (!item || typeof item !== 'object') continue;
        const name = sanitizeTagName(item.name);
        if (!name || seenNames.has(name.toLowerCase())) continue;
        const id = typeof item.id === 'string' && item.id.trim()
          ? item.id.trim()
          : `tag_${randomUUID().slice(0, 8)}`;
        if (validIds.has(id)) continue;
        validIds.add(id);
        seenNames.add(name.toLowerCase());
        tags.push({
          id,
          name,
          color: sanitizeColor(item.color),
          createdAt: typeof item.createdAt === 'string' ? item.createdAt : new Date().toISOString(),
        });
      }
    }

    const conversationTags = {};
    if (raw.conversationTags && typeof raw.conversationTags === 'object') {
      for (const [convId, ids] of Object.entries(raw.conversationTags)) {
        if (!convId || !Array.isArray(ids)) continue;
        const filtered = [...new Set(ids.filter((id) => typeof id === 'string' && validIds.has(id)))];
        if (filtered.length > 0) {
          conversationTags[convId] = filtered;
        }
      }
    }

    const conversationNotes = {};
    if (raw.conversationNotes && typeof raw.conversationNotes === 'object') {
      for (const [convId, note] of Object.entries(raw.conversationNotes)) {
        const clean = sanitizeNote(note);
        if (convId && clean) {
          conversationNotes[convId] = clean;
        }
      }
    }

    const settings = {
      groupByProject: raw.settings?.groupByProject === true,
      syncTitlePrefix: Boolean(raw.settings?.syncTitlePrefix),
      syncNativeTags: raw.settings?.syncNativeTags !== false,
    };

    return {
      version: 1,
      tags,
      conversationTags,
      conversationNotes,
      settings,
    };
  }

  function saveToDisk() {
    const tmpPath = `${filePath}.${randomUUID()}.tmp`;
    try {
      mkdirSync(dirname(filePath), { recursive: true, mode: 0o700 });
      writeFileSync(tmpPath, JSON.stringify(state, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
      renameSync(tmpPath, filePath);
      saved = structuredClone(state);
    } catch (error) {
      state = structuredClone(saved);
      try { rmSync(tmpPath, { force: true }); } catch {}
      throw error;
    }
    changes.dispatchEvent(new Event('change'));
  }

  function getState() {
    const snapshot = structuredClone(state);
    const order = new Map(snapshot.tags.map((tag, index) => [tag.id, index]));
    for (const ids of Object.values(snapshot.conversationTags)) {
      if (ids.length > 1) ids.sort((a, b) => order.get(a) - order.get(b));
    }
    return snapshot;
  }

  function reorderTags(ids) {
    const byId = new Map(state.tags.map(tag => [tag.id, tag]));
    if (!Array.isArray(ids) || ids.length !== byId.size || new Set(ids).size !== ids.length ||
        !ids.every(id => byId.has(id))) {
      throw new Error('无效的标签顺序，请刷新后重试');
    }
    state.tags = ids.map(id => byId.get(id));
    saveToDisk();
  }

  function getAllTagNames() {
    return state.tags.map((t) => t.name);
  }

  function getConversationTagNames(conversationId) {
    const ids = new Set(state.conversationTags[conversationId]);
    return state.tags.filter(tag => ids.has(tag.id)).map(tag => tag.name);
  }

  function createTag({ name, color } = {}) {
    const cleanName = sanitizeTagName(name);
    if (!cleanName) {
      throw new Error('标签名称不能为空');
    }
    const existing = state.tags.find((t) => t.name.toLowerCase() === cleanName.toLowerCase());
    if (existing) {
      throw new Error(`标签「${cleanName}」已存在`);
    }
    const nextColor = color
      ? sanitizeColor(color)
      : TAG_PALETTE[state.tags.length % TAG_PALETTE.length];
    const tag = {
      id: `tag_${randomUUID().slice(0, 8)}`,
      name: cleanName,
      color: nextColor,
      createdAt: new Date().toISOString(),
    };
    state.tags.push(tag);
    saveToDisk();
    return structuredClone(tag);
  }

  function updateTag(id, { name, color } = {}) {
    const idx = state.tags.findIndex((t) => t.id === id);
    if (idx === -1) {
      throw new Error('未找到指定标签');
    }
    const prev = state.tags[idx];
    const prevName = prev.name;

    let nextName = prev.name;
    if (name !== undefined) {
      const cleanName = sanitizeTagName(name);
      if (!cleanName) throw new Error('标签名称不能为空');
      const dup = state.tags.find((t) => t.id !== id && t.name.toLowerCase() === cleanName.toLowerCase());
      if (dup) throw new Error(`标签「${cleanName}」已存在`);
      nextName = cleanName;
    }

    const nextColor = color !== undefined ? sanitizeColor(color) : prev.color;
    state.tags[idx] = { ...prev, name: nextName, color: nextColor };
    saveToDisk();

    const affectedConversationIds = Object.entries(state.conversationTags)
      .filter(([, ids]) => ids.includes(id))
      .map(([convId]) => convId);

    return {
      tag: structuredClone(state.tags[idx]),
      prevName,
      affectedConversationIds,
    };
  }

  function deleteTag(id) {
    const idx = state.tags.findIndex((t) => t.id === id);
    if (idx === -1) {
      throw new Error('未找到指定标签');
    }
    const [removedTag] = state.tags.splice(idx, 1);
    const affectedConversationIds = [];

    for (const [convId, ids] of Object.entries(state.conversationTags)) {
      if (ids.includes(id)) {
        affectedConversationIds.push(convId);
        const remaining = ids.filter((item) => item !== id);
        if (remaining.length > 0) {
          state.conversationTags[convId] = remaining;
        } else {
          delete state.conversationTags[convId];
        }
      }
    }

    saveToDisk();
    return {
      removedTag: structuredClone(removedTag),
      affectedConversationIds,
    };
  }

  function setConversationTags(conversationId, tagIds) {
    if (!conversationId || typeof conversationId !== 'string') {
      throw new Error('无效的会话 ID');
    }
    const validIds = new Set(state.tags.map((t) => t.id));
    const nextIds = [...new Set((Array.isArray(tagIds) ? tagIds : []).filter((id) => validIds.has(id)))];
    if (nextIds.length > 0) {
      state.conversationTags[conversationId] = nextIds;
    } else {
      delete state.conversationTags[conversationId];
    }
    saveToDisk();
    return nextIds;
  }

  function toggleConversationTag(conversationId, tagId) {
    if (!conversationId || typeof conversationId !== 'string') {
      throw new Error('无效的会话 ID');
    }
    if (!state.tags.some((t) => t.id === tagId)) {
      throw new Error('未找到指定标签');
    }
    const current = state.conversationTags[conversationId] || [];
    const has = current.includes(tagId);
    const next = has ? current.filter((id) => id !== tagId) : [...current, tagId];
    return setConversationTags(conversationId, next);
  }

  function batchModifyTags(conversationIds, { addTagIds = [], removeTagIds = [] } = {}) {
    const validIds = new Set(state.tags.map((t) => t.id));
    const toAdd = (Array.isArray(addTagIds) ? addTagIds : []).filter((id) => validIds.has(id));
    const toRemove = new Set((Array.isArray(removeTagIds) ? removeTagIds : []).filter((id) => validIds.has(id)));
    const updatedIds = [];

    for (const convId of conversationIds || []) {
      if (!convId || typeof convId !== 'string') continue;
      const current = state.conversationTags[convId] || [];
      const nextSet = new Set(current.filter((id) => !toRemove.has(id)));
      for (const id of toAdd) nextSet.add(id);
      const nextArr = [...nextSet];
      if (nextArr.length > 0) {
        state.conversationTags[convId] = nextArr;
      } else {
        delete state.conversationTags[convId];
      }
      updatedIds.push(convId);
    }

    saveToDisk();
    return updatedIds;
  }

  function setConversationNote(conversationId, note) {
    if (!conversationId || typeof conversationId !== 'string') {
      throw new Error('无效的会话 ID');
    }
    const clean = sanitizeNote(note);
    if (clean) {
      state.conversationNotes[conversationId] = clean;
    } else {
      delete state.conversationNotes[conversationId];
    }
    saveToDisk();
    return clean;
  }

  function forgetConversation(id) {
    if (!Object.hasOwn(state.conversationTags, id) && !Object.hasOwn(state.conversationNotes, id)) return;
    delete state.conversationTags[id];
    delete state.conversationNotes[id];
    saveToDisk();
  }

  function updateSettings(patch = {}) {
    if (typeof patch.groupByProject === 'boolean') {
      state.settings.groupByProject = patch.groupByProject;
    }
    if (typeof patch.syncTitlePrefix === 'boolean') {
      state.settings.syncTitlePrefix = patch.syncTitlePrefix;
    }
    if (typeof patch.syncNativeTags === 'boolean') {
      state.settings.syncNativeTags = patch.syncNativeTags;
    }
    saveToDisk();
    return structuredClone(state.settings);
  }

  function importData(payload, { merge = true } = {}) {
    const incoming = normalizeState(payload);
    if (!merge) {
      state = incoming;
      saveToDisk();
      return getState();
    }

    // Merge tags by lowercase name, remapping incoming tag IDs to existing ones if matched.
    const existingByName = new Map(state.tags.map((t) => [t.name.toLowerCase(), t]));
    const idMap = new Map();
    for (const tag of incoming.tags) {
      const match = existingByName.get(tag.name.toLowerCase());
      if (match) {
        idMap.set(tag.id, match.id);
      } else {
        const uniqueId = state.tags.some((t) => t.id === tag.id)
          ? `tag_${randomUUID().slice(0, 8)}`
          : tag.id;
        const nextTag = { ...tag, id: uniqueId };
        state.tags.push(nextTag);
        existingByName.set(nextTag.name.toLowerCase(), nextTag);
        idMap.set(tag.id, uniqueId);
      }
    }

    for (const [convId, ids] of Object.entries(incoming.conversationTags)) {
      const merged = new Set(state.conversationTags[convId] || []);
      for (const oldId of ids) {
        const mapped = idMap.get(oldId);
        if (mapped) merged.add(mapped);
      }
      if (merged.size > 0) {
        state.conversationTags[convId] = [...merged];
      }
    }

    for (const [convId, note] of Object.entries(incoming.conversationNotes)) {
      if (!state.conversationNotes[convId] && note) {
        state.conversationNotes[convId] = note;
      }
    }

    saveToDisk();
    return getState();
  }

  return {
    filePath,
    changes,
    getState,
    getAllTagNames,
    getConversationTagNames,
    createTag,
    reorderTags,
    updateTag,
    deleteTag,
    setConversationTags,
    toggleConversationTag,
    batchModifyTags,
    setConversationNote,
    forgetConversation,
    updateSettings,
    importData,
  };
}
