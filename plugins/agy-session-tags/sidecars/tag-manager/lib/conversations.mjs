/**
 * Client for Antigravity's local Connect HTTP+JSON ConversationService.
 */

export function normalizeConversation(conv) {
  if (!conv || typeof conv !== 'object') return null;
  const annotations = conv.annotations || {};
  const metadata = conv.metadata || {};
  const state = conv.state || {};
  const projectId = typeof metadata.projectId === 'string' ? metadata.projectId.trim() : '';
  const title = typeof annotations.title === 'string' ? annotations.title : '';
  const summary = typeof state.summary === 'string' ? state.summary : '';

  return {
    id: String(conv.id || ''),
    title,
    summary,
    displayTitle: title.trim() || summary.trim() || '未命名会话',
    pinned: Boolean(annotations.pinned),
    starred: Boolean(annotations.starred),
    archived: annotations.archived === true,
    conversationGroupId: typeof annotations.conversationGroupId === 'string' ? annotations.conversationGroupId : '',
    nativeTags: Array.isArray(annotations.tags) ? annotations.tags.filter((t) => typeof t === 'string') : [],
    metadataTags: Array.isArray(metadata.tags) ? metadata.tags.filter((t) => typeof t === 'string') : [],
    projectId: projectId === 'outside-of-project' ? '' : projectId,
    parentConversationId: typeof metadata.parentConversationId === 'string' ? metadata.parentConversationId : '',
    runState: typeof state.runState === 'string' ? state.runState : 'RUN_STATE_IDLE',
    createTime: typeof metadata.createTime === 'string' ? metadata.createTime : '',
    updateTime: typeof state.updateTime === 'string'
      ? state.updateTime
      : (typeof metadata.createTime === 'string' ? metadata.createTime : ''),
  };
}

export function createConversationClient({ lsAddress, csrfToken, fetchImpl = fetch } = {}) {
  function isConfigured() {
    return Boolean(lsAddress && csrfToken);
  }

  async function rpc(method, body = {}, service = 'product.v1.ConversationService') {
    if (!lsAddress || !csrfToken) {
      throw new Error('未检测到 Antigravity 本地服务环境变量 (ANTIGRAVITY_LS_ADDRESS / ANTIGRAVITY_CSRF_TOKEN)');
    }
    const url = `http://${lsAddress}/${service}/${method}`;
    const res = await fetchImpl(url, {
      method: 'POST',
      redirect: 'error',
      headers: {
        'Content-Type': 'application/json',
        'Connect-Protocol-Version': '1',
        'x-antigravity-csrf-token': csrfToken,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    });

    const text = await res.text();
    let json = {};
    try {
      json = text ? JSON.parse(text) : {};
    } catch {
      if (!res.ok) throw new Error(`${service}.${method} 失败 (${res.status}): ${text.slice(0, 200)}`);
    }

    if (!res.ok) {
      const msg = json?.message || json?.error || text.slice(0, 200) || `HTTP ${res.status}`;
      throw new Error(`${service}.${method} 失败: ${msg}`);
    }

    return json;
  }

  async function listAll({ includeArchived = true, pageSize = 100, maxPages = 15 } = {}) {
    const items = [];
    const seen = new Set();
    let pageToken = '';

    for (let page = 0; page < maxPages; page++) {
      const payload = { pageSize, includeArchived };
      if (pageToken) payload.pageToken = pageToken;

      const data = await rpc('ListConversations', payload);
      const batch = Array.isArray(data.conversations) ? data.conversations : [];
      for (const raw of batch) {
        const norm = normalizeConversation(raw);
        if (norm && norm.id && !seen.has(norm.id)) {
          seen.add(norm.id);
          items.push(norm);
        }
      }

      if (!data.nextPageToken || batch.length === 0) break;
      pageToken = data.nextPageToken;
    }

    return items;
  }

  async function readProjectNames(conversations) {
    const ids = [...new Set(conversations.map(conv => conv.projectId).filter(Boolean))];
    if (!ids.length) return {};
    const { projects = [] } = await rpc('ReadProjects', { ids }, 'exa.language_server_pb.LanguageServerService');
    return Object.fromEntries(projects
      .filter(project => project.id && typeof project.name === 'string' && project.name.trim())
      .map(project => [project.id, project.name.trim()]));
  }

  async function get(conversationId) {
    const data = await rpc('GetConversation', { conversationId });
    return normalizeConversation(data.conversation || data);
  }

  async function update(conversationId, annotations) {
    const clean = {};
    if (typeof annotations.title === 'string') clean.title = annotations.title;
    if (typeof annotations.archived === 'boolean') clean.archived = annotations.archived;
    if (typeof annotations.pinned === 'boolean') clean.pinned = annotations.pinned;
    if (typeof annotations.starred === 'boolean') clean.starred = annotations.starred;
    if (typeof annotations.conversationGroupId === 'string') {
      clean.conversationGroupId = annotations.conversationGroupId;
    }
    // Note: ConversationService only updates annotations.tags when non-empty.
    if (Array.isArray(annotations.tags) && annotations.tags.length > 0) {
      clean.tags = annotations.tags;
    }

    if (Object.keys(clean).length === 0) {
      return get(conversationId);
    }

    const data = await rpc('UpdateConversation', {
      conversationId,
      annotations: clean,
    });
    return normalizeConversation(data.conversation || data);
  }

  return {
    isConfigured,
    listAll,
    readProjectNames,
    get,
    update,
    deleteConversation: conversationId => rpc('DeleteConversation', { conversationId }),
  };
}
