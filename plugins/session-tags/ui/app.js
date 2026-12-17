function mountSessionTags(root, host, mode = 'panel') {
  const byId = (id) => root.getElementById(id);
  const codex = host?.codex === true;
  const quick = mode === 'quick';
  const dashboard = mode === 'dashboard';
  byId('app').hidden = quick;
  byId('btnCloseDashboard').hidden = !dashboard;
  const list = byId('conversationList');
  let layer;
  let opener;
  let editingId;
  let saving = false;

  const STARTER_TAGS = [
    { name: '工作', color: '#3b82f6' },
    { name: '调研', color: '#8b5cf6' },
    { name: 'Bug', color: '#ef4444' },
    { name: '待跟进', color: '#f59e0b' },
  ];

  const state = {
    tags: [],
    conversationTags: {},
    conversationNotes: {},
    settings: { groupByProject: false, syncTitlePrefix: false, syncNativeTags: true },
    projectNames: new Map(),
    expandedProjects: new Map(),
    filteredExpansion: new Map(),
    palette: ['#3b82f6', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6', '#ec4899', '#06b6d4', '#f97316', '#6366f1', '#64748b'],
    conversations: [],
    loadError: '',
    loading: true,
    currentConversationId: host?.conversationId || '',

    // Filter state
    search: '',
    filterMode: 'all',
    selectedFilterTagIds: new Set(),
    includeArchived: false,
    onlyCurrentProject: false,

    // Batch mode
    batchMode: false,
    batchSelectedIds: new Set(),

    // Modals
    pickerContext: null, // { mode: 'single' | 'batchAdd' | 'batchRemove', conversationId?: string }
    noteConversationId: null,
    createColor: '#3b82f6',
  };

  let toastTimer = null;

  function el(tag, attrs = {}, children = []) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'class') node.className = v;
      else if (k === 'text') node.textContent = v;
      else if (k === 'style' && typeof v === 'object') {
        for (const [sk, sv] of Object.entries(v)) node.style.setProperty(sk, sv);
      } else if (k.startsWith('on') && typeof v === 'function') {
        node.addEventListener(k.slice(2).toLowerCase(), v);
      } else if (k === 'checked') {
        node.checked = Boolean(v);
      } else if (k === 'value') {
        node.value = String(v);
      } else {
        node.setAttribute(k, v === true ? '' : String(v));
      }
    }
    for (const child of Array.isArray(children) ? children : [children]) {
      if (child === null || child === undefined || child === false) continue;
      node.append(typeof child === 'string' ? document.createTextNode(child) : child);
    }
    return node;
  }

  function showToast(msg) {
    const toast = byId('toast');
    toast.textContent = msg;
    toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toast.hidden = true;
    }, 2400);
  }

  async function api(path, { method = 'GET', body } = {}) {
    if (host?.request && codex) return host.request(path, method, body);
    const fetcher = host?.fetch || fetch;
    const opts = { method };
    if (body !== undefined) {
      opts.body = JSON.stringify(body);
    }
    const res = await fetcher(path, opts);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `请求失败 (${res.status})`);
    }
    return data;
  }

  function getTagById(id) {
    return state.tags.find((t) => t.id === id) || null;
  }

  function getCurrentConversation() {
    if (!state.currentConversationId) return null;
    return state.conversations.find((c) => c.id === state.currentConversationId) || null;
  }

  function upsertConversations(updatedList) {
    if (!Array.isArray(updatedList) || updatedList.length === 0) return;
    const byId = new Map(state.conversations.map((c) => [c.id, c]));
    for (const item of updatedList) {
      if (item && item.id) byId.set(item.id, item);
    }
    state.conversations = [...byId.values()];
  }

  function applyStoreState(next) {
    if (!next) return;
    if (Array.isArray(next.tags)) state.tags = next.tags;
    if (next.conversationTags) state.conversationTags = next.conversationTags;
    if (next.conversationNotes) state.conversationNotes = next.conversationNotes;
    if (next.settings) state.settings = next.settings;
    host?.syncTags?.(state);
    // Prune deleted filter tag IDs
    const validIds = new Set(state.tags.map((t) => t.id));
    for (const id of [...state.selectedFilterTagIds]) {
      if (!validIds.has(id)) state.selectedFilterTagIds.delete(id);
    }
  }

  function getVisibleBaseConversations() {
    const cur = getCurrentConversation();
    const curProjectId = cur?.projectId || '';
    return state.conversations.filter((conv) => {
      if (!state.includeArchived && conv.archived) return false;
      if (state.onlyCurrentProject && curProjectId && conv.projectId !== curProjectId) return false;
      return true;
    });
  }

  // All icons use a 24 px grid and inherit the surrounding control's color.
  const paths = {
    chevron: 'M9 5l7 7-7 7',
    expand: 'm7 8 5-5 5 5M7 16l5 5 5-5',
    collapse: 'm7 3 5 5 5-5M7 21l5-5 5 5',
    inbox: 'M3 14 6 5h12l3 9v5H3ZM3 14h5l2 3h4l2-3h5',
    folder: 'M3 6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z',
    tag: 'M3 4a1 1 0 0 1 1-1h7.2a2 2 0 0 1 1.4.6l8 8a2 2 0 0 1 0 2.8l-6.2 6.2a2 2 0 0 1-2.8 0l-8-8a2 2 0 0 1-.6-1.4Z M8 8h.01',
    tags: 'M2 5h8l9 9-7 7-10-10Z M14 4l8 8 M6.5 9h.01',
    search: 'M18.5 10.5a8 8 0 1 1-16 0 8 8 0 1 1 16 0M16.5 16.5 21 21',
    sliders: 'M3 7h9m6 0h3M3 17h3m6 0h9M18 7a3 3 0 1 1-6 0 3 3 0 1 1 6 0M12 17a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
    select: 'M8 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V9M8 11l4 4L22 4',
    refresh: 'M20 9a8.5 8.5 0 0 0-15-3L3 9m0-6v6h6M4 15a8.5 8.5 0 0 0 15 3l2-3m0 6v-6h-6',
    close: 'M6 6l12 12M6 18 18 6',
    settings: 'M10 2h4l.8 2.6 2.2 1.3 2.7-.5 2 3.4L20 11v2l1.7 2.2-2 3.4-2.7-.5-2.2 1.3L14 22h-4l-.8-2.6L7 18.1l-2.7.5-2-3.4L4 13v-2L2.3 8.8l2-3.4 2.7.5 2.2-1.3Z M15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0',
    plus: 'M5 12h14M12 5v14',
    check: 'M4 12l5 5L20 6',
    message: 'M21 11.5a9 9 0 0 1-9 9 10 10 0 0 1-4-.9L3 21l1.4-4.7A9 9 0 1 1 21 11.5Z',
    grip: 'M9 5h.01M15 5h.01M9 12h.01M15 12h.01M9 19h.01M15 19h.01',
    more: 'M5 12h.01M12 12h.01M19 12h.01',
    edit: 'm15 5 4 4M4 16 17 3a2 2 0 0 1 3 0l1 1a2 2 0 0 1 0 3L8 20l-5 1Z',
    delete: 'M3 6h18M9 6V3h6v3M5 6l1 14a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1l1-14M10 10v7m4-7v7',
    pin: 'M15 3l6 6-3 1-5 5-1 4-7-7 4-1 5-5 1-3ZM8.5 15.5 3 21',
    star: 'M12 2l3 6.4 7 1-5 4.9 1.2 7-6.2-3.4-6.2 3.4 1.2-7-5-4.9 7-1Z',
    archive: 'M3 4h18v5H3ZM5 9v11h14V9M10 13h4',
    note: 'M5 3h14a1 1 0 0 1 1 1v10l-7 7H5a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1Zm8 18v-7h7M8 8h8M8 12h3',
    download: 'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
    upload: 'M12 15V3M7 8l5-5 5 5M4 15v5h16v-5',
  };

  function icon(name) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS(svg.namespaceURI, 'path');
    path.setAttribute('d', paths[name]);
    if (name === 'more' || name === 'grip') path.setAttribute('stroke-width', '3.25');
    svg.append(path);
    return svg;
  }

  for (const node of root.querySelectorAll('[data-icon]')) {
    if (!node.textContent && node.title) {
      node.classList.add('icon-only');
      node.setAttribute('aria-label', node.title);
    }
    node.prepend(icon(node.dataset.icon));
  }

  function iconButton(name, title, onClick) {
    return el('button', { type: 'button', class: 'icon-only', title, 'aria-label': title, onClick }, icon(name));
  }

  function dot(color) {
    return el('span', { class: 'dot', style: { background: color } });
  }

  function closeLayer(restore = true) {
    if (!layer) return;
    if (layer === byId('deleteModal') && saving) return;
    opener?.removeAttribute('data-open');
    layer.hidden = true;
    layer = null;
    byId('btnFilter').setAttribute('aria-expanded', 'false');
    byId('app').inert = false;
    if (quick) return host.close();
    if (restore) (opener?.isConnected ? opener : list).focus({ preventScroll: true });
    opener = null;
  }

  function placePopup() {
    if (!layer?.classList.contains('floating')) return;
    const panel = layer.firstElementChild;
    const rect = layer.getBoundingClientRect();
    const anchor = opener?.getBoundingClientRect();
    if (quick && host.conversationTitle && anchor) {
      const left = Math.min(anchor.right - rect.left + 8, rect.width - panel.offsetWidth - 10);
      panel.style.left = Math.max(10, left) + 'px';
      panel.style.top = Math.max(10, Math.min(anchor.top - rect.top, rect.height - panel.offsetHeight - 10)) + 'px';
      panel.style.transformOrigin = 'top left';
      return;
    }
    const right = anchor ? anchor.right - rect.left : rect.width - 12;
    const below = anchor ? anchor.bottom - rect.top + 6 : 12;
    const height = panel.offsetHeight;
    if (quick && anchor) panel.style.maxHeight = Math.max(0, rect.height - below - 10) + 'px';
    const above = anchor && below + height > rect.height - 10 && anchor.top - rect.top > rect.height - below;
    const y = above ? anchor.top - rect.top - height - 6 : below;
    panel.style.left = Math.max(10, Math.min(right - panel.offsetWidth, rect.width - panel.offsetWidth - 10)) + 'px';
    panel.style.top = Math.max(10, Math.min(y, rect.height - height - 10)) + 'px';
    panel.style.transformOrigin = above ? 'bottom right' : 'top right';
  }

  function openLayer(id, trigger, input) {
    if (layer) closeLayer(false);
    opener = trigger;
    if (!quick || codex) opener?.setAttribute('data-open', '');
    layer = byId(id);
    layer.hidden = false;
    byId('app').inert = true;
    placePopup();
    const first = input || layer.querySelector('button, input:not([disabled])');
    first?.focus({ preventScroll: true });
  }

  function matchesSearch(conv, query) {
    const tags = (state.conversationTags[conv.id] || []).map(id => getTagById(id)?.name).join(' ');
    return [conv.displayTitle, codex ? conv.projectId : conv.summary, state.conversationNotes[conv.id], tags]
      .some(value => value?.toLowerCase().includes(query));
  }

  function tagsFor(conv) {
    return state.conversationTags[conv.id] || [];
  }

  function distribution(conversations) {
    const counts = new Map();
    let tagged = 0;
    for (const conv of conversations) {
      const ids = tagsFor(conv);
      if (ids.length) tagged++;
      for (const id of ids) counts.set(id, (counts.get(id) || 0) + 1);
    }
    return { counts, tagged };
  }

  function changeFilter() {
    state.batchSelectedIds.clear();
    state.filteredExpansion.clear();
    list.scrollTop = 0;
    render();
  }

  function renderTagFilters(counts) {
    const bar = byId('tagFilterBar');
    const selected = state.selectedFilterTagIds;
    const chips = state.tags.map(tag => {
      const active = selected.has(tag.id);
      return el('button', {
        class: 'chip', title: tag.name, 'aria-pressed': String(active),
        style: { '--tone': tag.color },
        onClick: () => {
          if (active) selected.delete(tag.id);
          else selected.add(tag.id);
          if (selected.size) state.filterMode = 'all';
          changeFilter();
          bar.children[state.tags.indexOf(tag)]?.focus({ preventScroll: true });
        },
      }, [
        dot(tag.color), el('span', { class: 'truncate', text: tag.name }),
        el('small', { text: String(counts.get(tag.id) || 0) }), active && icon('check'),
      ]);
    });
    chips.push(el('button', {
      class: 'new-tag', disabled: state.loading, onClick: e => openTagManager(e.currentTarget, true),
    }, [icon('plus'), '新建标签']));
    if (selected.size) chips.push(el('button', {
      class: 'clear', text: '清除标签筛选', onClick: () => {
        selected.clear();
        changeFilter();
      },
    }));
    bar.replaceChildren(...chips);
  }

  function renderStatus(total, tagged) {
    const tabs = [['all', '全部会话', total], ['tagged', '已打标', tagged], ['untagged', '未打标', total - tagged]];
    byId('statusTabs').replaceChildren(...tabs.map(([key, label, count], index) =>
      el('button', {
        'aria-pressed': String(state.filterMode === key),
        onClick: () => {
          state.filterMode = key;
          state.selectedFilterTagIds.clear();
          changeFilter();
          byId('statusTabs').children[index].focus({ preventScroll: true });
        },
      }, [label, el('small', { text: String(count) })])
    ));
  }

  function jumpToConversation(conv) {
    if (codex) {
      host.openThread(conv.id).catch(err => showToast(err.message));
    } else if (host?.ui?.toggleConversation) {
      host.ui.toggleConversation(conv.id, { projectId: conv.projectId });
      if (!dashboard) showToast(`已切换：${conv.displayTitle}`);
    } else if (navigator.clipboard) {
      navigator.clipboard.writeText(conv.id).catch(() => {});
      showToast('已复制会话 ID');
    }
  }

  function groupName(conv, today) {
    if (conv.id === state.currentConversationId) return '当前会话';
    if (conv.pinned) return '置顶';
    const updated = new Date(conv.updateTime);
    if (Number.isNaN(updated.getTime())) return '更早';
    const days = Math.round((today - updated.setHours(0, 0, 0, 0)) / 86400000);
    if (days <= 0) return '今天';
    if (days === 1) return '昨天';
    if (days < 7) return '近 7 天';
    if (days < 30) return '近 30 天';
    return '更早';
  }

  const times = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const dates = new Intl.DateTimeFormat('zh-CN', { month: 'short', day: 'numeric' });
  const timestamps = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' });

  function conversationRow(conv, visible, today) {
    const current = conv.id === state.currentConversationId;
    const selected = state.batchSelectedIds.has(conv.id);
    const note = state.conversationNotes[conv.id];
    const date = new Date(conv.updateTime);
    const labels = tagsFor(conv).map(getTagById).filter(Boolean);
    const toggle = () => {
      if (state.batchSelectedIds.has(conv.id)) state.batchSelectedIds.delete(conv.id);
      else state.batchSelectedIds.add(conv.id);
      checkbox.checked = state.batchSelectedIds.has(conv.id);
      row.classList.toggle('selected', checkbox.checked);
      renderBatchBar(visible);
    };
    const checkbox = state.batchMode && el('input', {
      type: 'checkbox', checked: selected, 'aria-label': '选择 ' + conv.displayTitle, onChange: toggle,
    });
    const link = codex && !dashboard && !state.batchMode;
    const title = el(link ? 'a' : 'button', {
      class: 'title', title: conv.displayTitle,
      href: link && 'codex://threads/' + encodeURIComponent(conv.id),
      onClick: !link && (state.batchMode ? toggle : () => jumpToConversation(conv)),
    }, [
      el('span', { class: 'truncate', text: conv.displayTitle }),
      conv.starred && icon('star'),
      conv.archived && el('small', { text: '已归档' }),
      conv.runState === 'RUN_STATE_RUNNING' && el('small', { class: 'running', text: '运行中' }),
    ]);
    const addButton = el('button', {
      class: 'row-tags', title: labels.length ? labels.map(tag => tag.name).join('、') : '添加标签',
      'aria-label': '编辑标签，' + conv.displayTitle, disabled: state.batchMode,
      onClick: e => openTagPicker({ mode: 'single', conversationId: conv.id }, e.currentTarget),
    }, labels.length ? [
      ...labels.slice(0, 2).map(tag => el('span', { class: 'tag', style: { '--tone': tag.color } },
        [dot(tag.color), el('span', { class: 'truncate', text: tag.name })])),
      labels.length > 2 && el('small', { text: '+' + (labels.length - 2) }),
    ] : [icon('plus'), '标签']);
    if (!labels.length) addButton.classList.add('unassigned');
    const more = iconButton('more', '更多会话操作', e => openActions(conv, e.currentTarget));
    if (layer === byId('tagPickerModal') && state.pickerContext?.conversationId === conv.id) {
      opener = addButton;
      addButton.setAttribute('data-open', '');
    }
    const row = el('article', { class: 'row' }, [
      checkbox || el('span', { class: 'leading' }, icon(conv.pinned ? 'pin' : 'message')),
      el('div', { class: 'details' }, [
        title,
        note && el('button', { class: 'note truncate', title: note, text: note, onClick: e => openNoteModal(conv, e.currentTarget) }),
      ]),
      (!state.batchMode || labels.length > 0) && addButton,
      Number.isFinite(date.getTime()) && el('time', {
        text: date >= today ? times.format(date) : dates.format(date), title: timestamps.format(date),
      }),
      !state.batchMode && more,
    ]);
    row.classList.toggle('selected', selected);
    row.classList.toggle('current', current);
    return row;
  }

  function renderBatchBar(visible) {
    byId('batchBar').hidden = !state.batchMode;
    byId('statusBar').hidden = state.batchMode;
    byId('btnBatchMode').setAttribute('aria-pressed', String(state.batchMode));
    for (const id of state.batchSelectedIds) if (!visible.has(id)) state.batchSelectedIds.delete(id);
    const count = state.batchSelectedIds.size;
    const selectAll = state.settings.groupByProject ? '全选已展开' : '全选';
    byId('batchCount').textContent = count ? '已选 ' + count : selectAll;
    const all = byId('chkSelectAll');
    all.checked = count > 0 && count === visible.size;
    all.indeterminate = count > 0 && count < visible.size;
    all.disabled = !visible.size || saving;
    for (const button of byId('batchBar').querySelectorAll('button:not(#btnExitBatch)')) {
      button.disabled = !count || saving;
    }
    if (!codex) {
      const hasActive = count > 0 && state.conversations.some(c => !c.archived && state.batchSelectedIds.has(c.id));
      byId('btnBatchDelete').disabled = !count || saving || state.loading || hasActive;
      byId('deleteHint').hidden = !hasActive;
    }
    all.onchange = () => {
      state.batchSelectedIds = new Set(all.checked ? visible : []);
      render();
    };
  }

  function render() {
    if (quick) return;
    byId('errorBanner').hidden = !state.loadError;
    byId('errorBanner').textContent = state.loadError;
    const currentProject = getCurrentConversation()?.projectId;
    byId('lblCurrentProject').hidden = !currentProject;
    byId('btnFilter').classList.toggle('active', Boolean(state.onlyCurrentProject && currentProject) || state.includeArchived);
    const base = getVisibleBaseConversations();
    const query = state.search.trim().toLowerCase();
    const results = query ? base.filter(conv => matchesSearch(conv, query)) : base;
    const { counts, tagged } = distribution(results);
    renderTagFilters(counts);
    renderStatus(results.length, tagged);
    const filtered = results.filter(conv => {
      const ids = tagsFor(conv);
      if (state.filterMode === 'untagged') return !ids.length;
      if (state.filterMode === 'tagged' && !ids.length) return false;
      for (const id of state.selectedFilterTagIds) if (!ids.includes(id)) return false;
      return true;
    });
    const narrowed = Boolean(state.filterMode !== 'all' || query || state.selectedFilterTagIds.size || (state.onlyCurrentProject && currentProject));
    const byProject = state.settings.groupByProject;
    byId('toggleProjects').hidden = !byProject || !filtered.length;
    const visible = new Set();
    byId('filteredSummary').textContent = state.selectedFilterTagIds.size || query ? '找到 ' + filtered.length + ' 条' : '';
    if (!filtered.length) {
      renderBatchBar(visible);
      list.replaceChildren(state.loading ? el('p', { class: 'empty', text: '正在加载会话…' }) : el('div', { class: 'empty' }, [
        icon('search'), el('h3', { text: narrowed ? '没有匹配的会话' : '暂无会话' }),
        narrowed && el('button', { class: 'clear', text: '重置筛选', onClick: resetFilters }),
      ]));
      return;
    }
    const today = new Date().setHours(0, 0, 0, 0);
    filtered.sort((a, b) => Date.parse(b.updateTime) - Date.parse(a.updateTime));
    const sections = new Map();
    for (const conv of filtered) {
      const key = byProject ? (conv.projectId || '') : groupName(conv, today);
      if (!sections.has(key)) sections.set(key, []);
      sections.get(key).push(conv);
    }
    const row = conv => {
      visible.add(conv.id);
      return conversationRow(conv, visible, today);
    };
    if (byProject) {
      renderProjects(sections, currentProject, narrowed, visible, row);
    } else {
      const order = ['当前会话', '置顶', '今天', '昨天', '近 7 天', '近 30 天', '更早'];
      list.replaceChildren(...order.filter(key => sections.has(key)).flatMap(key => [
        el('h3', { class: 'group', text: key }), ...sections.get(key).map(row),
      ]));
    }
    renderBatchBar(visible);
  }

  function renderProjects(sections, currentProject, narrowed, visible, row) {
    const keys = [...sections.keys()].filter(Boolean);
    const initial = currentProject && sections.has(currentProject) ? currentProject : keys[0];
    if (sections.has('')) keys.push('');
    const expansion = narrowed ? state.filteredExpansion : state.expandedProjects;
    const isOpen = id => expansion.get(id) ?? (narrowed || id === initial);
    const toggleAll = byId('toggleProjects');
    function updateToggleAll() {
      const expand = !keys.every(isOpen);
      const label = expand ? '全部展开' : '全部收起';
      toggleAll.title = label;
      toggleAll.replaceChildren(icon(expand ? 'expand' : 'collapse'), label);
    }
    updateToggleAll();
    toggleAll.onclick = () => {
      const expand = !keys.every(isOpen);
      for (const id of keys) expansion.set(id, expand);
      list.scrollTop = 0;
      render();
    };
    list.replaceChildren(...keys.map(id => {
      const name = id ? state.projectNames.get(id) || (codex ? id : '项目 ' + id.slice(0, 8)) : '未归属项目';
      const items = sections.get(id);
      const open = isOpen(id);
      expansion.set(id, open);
      const rows = el('div', { class: 'project-rows', hidden: !open }, open ? items.map(row) : []);
      const toggle = el('button', {
        class: 'project-toggle', title: codex && id ? id : name, 'aria-expanded': String(open),
        onClick: () => {
          const expand = rows.hidden;
          expansion.set(id, expand);
          toggle.setAttribute('aria-expanded', String(expand));
          rows.hidden = !expand;
          if (expand) {
            rows.replaceChildren(...items.map(row));
            section.scrollIntoView({ block: 'nearest' });
          } else {
            rows.replaceChildren();
            for (const item of items) visible.delete(item.id);
          }
          updateToggleAll();
          renderBatchBar(visible);
        },
      }, [
        icon('chevron'), icon(id ? 'folder' : 'inbox'),
        el('span', { class: 'truncate', text: name }), el('small', { text: String(items.length) }),
        id && id === currentProject && el('span', { class: 'project-current', text: '当前项目' }),
      ]);
      const section = el('section', { class: 'project' }, [el('h3', {}, toggle), rows]);
      return section;
    }));
  }

  function resetFilters() {
    byId('searchInput').value = state.search = '';
    byId('chkCurrentProject').checked = state.onlyCurrentProject = false;
    state.filterMode = 'all';
    state.selectedFilterTagIds.clear();
    changeFilter();
  }

  function openActions(conv, trigger) {
    const action = (name, label, key) => el('button', {
      onClick: async () => {
        closeLayer();
        try {
          const res = await api('/api/conversations/' + encodeURIComponent(conv.id) + '/annotations', {
            method: 'PATCH', body: { [key]: !conv[key] },
          });
          upsertConversations([res.conversation]);
          render();
          showToast('已' + label);
        } catch (err) {
          showToast(err.message);
        }
      },
    }, [icon(name), label]);
    byId('actionList').replaceChildren(
      el('button', { onClick: () => openTagPicker({ mode: 'single', conversationId: conv.id }, trigger) },
        [icon('tag'), '编辑标签']),
      ...(codex ? [] : [
        action('pin', conv.pinned ? '取消置顶' : '置顶', 'pinned'),
        action('star', conv.starred ? '取消星标' : '加星标', 'starred'),
      ]),
      el('button', { onClick: () => openNoteModal(conv, trigger) }, [icon('note'), '编辑备注']),
      action('archive', conv.archived ? '取消归档' : '归档', 'archived'),
    );
    if (!codex && conv.archived) {
      byId('actionList').append(el('button', {
        class: 'danger', disabled: state.loading || saving, onClick: () => confirmDeletion([conv], trigger),
      }, [icon('delete'), '彻底删除']));
    }
    openLayer('rowActions', trigger);
  }

  function confirmDeletion(items, trigger) {
    if (!items.length || saving || items.some(c => !c.archived)) return;
    const total = items.length;
    byId('deleteTitle').textContent = `彻底删除 ${total} 条已归档会话？`;
    const names = byId('deleteName');
    names.replaceChildren(...items.map(c => el('li', { text: c.displayTitle })));
    const cancel = byId('cancelDelete');
    const confirm = byId('confirmDelete');
    confirm.textContent = total === 1 ? '彻底删除' : `彻底删除 ${total} 条`;
    confirm.onclick = async () => {
      if (saving || state.loading) return;
      saving = confirm.disabled = cancel.disabled = true;
      const removed = new Set();
      let error, warning;
      for (const [i, conv] of items.entries()) {
        confirm.textContent = `正在删除 ${i + 1} / ${total}`;
        try {
          const res = await api('/api/conversations/' + encodeURIComponent(conv.id), { method: 'DELETE' });
          removed.add(conv.id);
          delete state.conversationTags[conv.id];
          delete state.conversationNotes[conv.id];
          warning ||= res.warning;
        } catch (err) {
          error ||= err.message;
        }
      }
      state.conversations = state.conversations.filter(c => !removed.has(c.id));
      saving = confirm.disabled = cancel.disabled = false;
      render();
      closeLayer();
      showToast(error ? `已删除 ${removed.size} 条，${total - removed.size} 条失败。${error}`
        : warning || `已彻底删除 ${total} 条会话`);
    };
    openLayer('deleteModal', trigger, cancel);
    names.scrollTop = 0;
  }

  function openTagPicker(ctx, trigger) {
    state.pickerContext = ctx;
    const input = byId('quickTagName');
    const count = state.batchSelectedIds.size;
    const titles = {
      single: quick ? (host.conversationTitle ? '添加标签' : '给当前会话打标') : '编辑标签',
      batchAdd: '为 ' + count + ' 个会话添加标签',
      batchRemove: '从 ' + count + ' 个会话移除标签',
    };
    byId('tagPickerTitle').textContent = titles[ctx.mode];
    if (quick && host.conversationTitle) {
      const target = byId('tagPickerTarget');
      target.textContent = target.title = host.conversationTitle;
      target.hidden = false;
    }
    input.value = '';
    input.placeholder = ctx.mode === 'batchRemove' ? '搜索要移除的标签' : '搜索或创建标签';
    renderTagPickerList();
    openLayer('tagPickerModal', trigger, input);
  }

  function renderTagPickerList() {
    const { mode, conversationId } = state.pickerContext;
    const options = byId('tagPickerList');
    const name = byId('quickTagName').value.trim().replace(/\s+/g, ' ');
    const query = name.toLowerCase();
    const single = mode === 'single';
    const active = new Set(single ? state.conversationTags[conversationId]
      : [...state.batchSelectedIds].flatMap(id => state.conversationTags[id] || []));
    byId('pickedCount').textContent = single ? '已选 ' + active.size + ' 个标签' : '选择标签后立即生效';
    if (state.loading || (quick && state.loadError)) {
      options.textContent = state.loadError || '正在加载…';
      return;
    }
    const matches = state.tags.filter(tag =>
      tag.name.toLowerCase().includes(query) && (mode !== 'batchRemove' || active.has(tag.id))
    );
    const exact = matches.find(tag => tag.name.toLowerCase() === query);
    if (exact) {
      matches.splice(matches.indexOf(exact), 1);
      matches.unshift(exact);
    }
    const items = matches.map(tag => {
      const selected = single && active.has(tag.id);
      return el('button', {
        class: 'option', title: tag.name, 'data-id': tag.id, 'aria-pressed': single ? String(selected) : null,
        onClick: () => chooseTag(tag),
      }, [
        dot(tag.color), el('span', { class: 'truncate', text: tag.name }),
        single && el('span', { class: 'checkmark' }, selected && icon('check')),
      ]);
    });
    if (mode !== 'batchRemove' && name && !exact) {
      items.push(el('button', { class: 'option create', onClick: () => chooseTag({ name }) },
        [icon('plus'), el('span', { class: 'truncate', text: '创建「' + name + '」' })]));
    }
    if (mode !== 'batchRemove' && !state.tags.length && !name) {
      items.push(el('p', { class: 'hint', text: '快速创建' }));
      for (const preset of STARTER_TAGS) {
        items.push(el('button', { class: 'option', onClick: () => chooseTag(preset) },
          [dot(preset.color), preset.name, icon('plus')]));
      }
    }
    if (!items.length) items.push(el('p', { class: 'hint', text: '没有匹配的标签' }));
    if (query && items[0].matches('button')) items[0].classList.add('suggestion');
    options.replaceChildren(...items);
    if (layer === byId('tagPickerModal')) {
      const panel = layer.firstElementChild;
      const bottomLimit = layer.clientHeight - panel.offsetHeight - 10;
      if (panel.offsetTop > bottomLimit) panel.style.top = Math.max(10, bottomLimit) + 'px';
    }
  }

  async function chooseTag(tag) {
    if (saving || state.loading) return;
    const ctx = state.pickerContext;
    const options = byId('tagPickerList');
    const input = byId('quickTagName');
    const focused = root.activeElement;
    saving = true;
    options.setAttribute('aria-busy', 'true');
    try {
      if (!tag.id) {
        const created = await api('/api/tags', { method: 'POST', body: tag });
        tag = created.tag;
        applyStoreState(created.state);
      }
      if (ctx.mode === 'single') {
        const res = await api('/api/conversations/' + encodeURIComponent(ctx.conversationId) + '/tags', {
          method: 'POST',
          body: codex
            ? { tagId: tag.id, selected: !state.conversationTags[ctx.conversationId]?.includes(tag.id) }
            : { toggleTagId: tag.id },
        });
        applyStoreState(res.state);
        if (quick) host.onChange?.(res.state);
        upsertConversations([res.updatedConversation]);
        if (res.warnings?.length) showToast('已在本地保存，原生同步失败');
        if (state.pickerContext === ctx) input.value = '';
      } else {
        await batchRequest(ctx.mode === 'batchAdd' ? 'addTags' : 'removeTags', { tagIds: [tag.id] });
        if (state.pickerContext === ctx && layer === byId('tagPickerModal')) closeLayer();
      }
    } catch (err) {
      showToast(err.message);
    } finally {
      saving = false;
      options.removeAttribute('aria-busy');
      render();
      if (layer === byId('tagPickerModal')) {
        renderTagPickerList();
        if (state.pickerContext === ctx) {
          const choice = [...options.children].find(button => button.dataset.id === tag.id);
          if (focused === input || !choice) input.focus();
          else choice.focus({ preventScroll: true });
        }
      }
    }
  }

  function editTag(tag) {
    editingId = tag?.id;
    state.createColor = tag?.color || state.palette[state.tags.length % state.palette.length];
    byId('cancelEdit').hidden = !tag;
    byId('saveTag').textContent = tag ? '保存' : '新建';
    byId('newTagName').value = tag?.name || '';
    renderPalette();
    if (tag) byId('newTagName').select();
  }

  function renderPalette() {
    byId('createColorPalette').replaceChildren(...state.palette.map(color => el('button', {
      type: 'button', class: 'swatch', style: { '--tone': color },
      'aria-pressed': String(state.createColor === color), 'aria-label': '颜色 ' + color,
      onClick: () => {
        state.createColor = color;
        renderPalette();
        byId('createColorPalette').querySelector('[aria-pressed="true"]').focus();
      },
    }, state.createColor === color && icon('check'))));
  }

  async function moveTag(from, to) {
    const library = byId('manageTagList');
    if (library.inert || from === to || !state.tags[to]) return;
    const tagIds = state.tags.map(tag => tag.id);
    const [id] = tagIds.splice(from, 1);
    tagIds.splice(to, 0, id);
    library.inert = true;
    try {
      const res = await api('/api/tags', { method: 'PATCH', body: { tagIds } });
      applyStoreState(res.state);
      renderManageTagList();
      render();
      showToast('标签顺序已保存');
    } catch (err) {
      showToast(err.message);
    } finally {
      library.inert = false;
      if (layer === byId('tagManagerModal')) {
        const index = state.tags.findIndex(tag => tag.id === id);
        library.children[index]?.querySelector('.tag-grip')?.focus();
      }
    }
  }

  function renderManageTagList() {
    const total = state.conversations.length;
    const { counts, tagged } = distribution(state.conversations);
    const percent = total ? Math.round(100 * tagged / total) : 0;
    byId('overviewStats').replaceChildren(
      el('div', { class: 'coverage' }, [
        el('span', { text: '已打标 ' + tagged + ' / ' + total + ' 个会话' + (!codex || state.includeArchived ? '（含归档）' : '') }),
        el('strong', { text: percent + '%' }),
      ]),
      el('progress', { value: tagged, max: total || 1, 'aria-label': '会话打标进度' }),
    );
    let dragging;
    const rows = state.tags.map((tag, index) => {
      const count = counts.get(tag.id) || 0;
      const choose = el('button', { class: 'library-tag', title: '查看「' + tag.name + '」的会话', onClick: () => {
        closeLayer(false);
        state.selectedFilterTagIds = new Set([tag.id]);
        state.filterMode = 'all';
        byId('searchInput').value = state.search = '';
        state.onlyCurrentProject = byId('chkCurrentProject').checked = false;
        if (!codex) state.includeArchived = byId('chkIncludeArchived').checked = true;
        changeFilter();
        list.focus();
      } }, [dot(tag.color), el('span', { class: 'truncate', text: tag.name }), el('small', { text: count + ' 个会话' })]);
      const remove = iconButton('delete', '删除标签', () => {
        const cancel = el('button', { text: '取消', onClick: renderManageTagList });
        const confirm = el('button', { class: 'danger', text: '确认删除', onClick: async () => {
          confirm.disabled = true;
          try {
            const res = await api('/api/tags/' + encodeURIComponent(tag.id), { method: 'DELETE' });
            applyStoreState(res.state);
            upsertConversations(res.updatedConversations);
            if (editingId === tag.id) editTag();
            render();
            renderManageTagList();
            showToast(res.warnings?.length ? '已删除，部分会话同步失败' : '标签已删除');
          } catch (err) {
            showToast(err.message);
            confirm.disabled = false;
          }
        } });
        row.replaceChildren(el('span', { class: 'truncate', text: '删除「' + tag.name + '」？' }), cancel, confirm);
        cancel.focus();
      });
      const hint = '拖动「' + tag.name + '」排序，或按上下方向键移动';
      const grip = el('button', {
        type: 'button', class: 'icon-only tag-grip', title: hint, 'aria-label': hint,
        draggable: 'true', disabled: state.tags.length < 2,
        onKeyDown(e) {
          if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
          e.preventDefault();
          moveTag(index, index + (e.key === 'ArrowUp' ? -1 : 1));
        },
        onDragStart(e) {
          dragging = index;
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setDragImage(row, 15, row.offsetHeight / 2);
          row.classList.add('dragging');
        },
        onDragEnd() {
          dragging = undefined;
          row.classList.remove('dragging');
          for (const item of rows) item.removeAttribute('data-drop');
        },
      }, icon('grip'));
      const row = el('div', {
        class: 'library-row',
        onDragOver(e) {
          if (dragging === undefined || dragging === index) return;
          e.preventDefault();
          row.dataset.drop = dragging < index ? 'after' : 'before';
        },
        onDragLeave(e) {
          if (!row.contains(e.relatedTarget)) row.removeAttribute('data-drop');
        },
        onDrop(e) {
          if (dragging === undefined) return;
          e.preventDefault();
          moveTag(dragging, index);
        },
      }, [grip, choose, iconButton('edit', '编辑名称和颜色', () => editTag(tag)), remove]);
      return row;
    });
    if (!rows.length) rows.push(el('p', { class: 'hint', text: '还没有标签' }));
    byId('manageTagList').replaceChildren(...rows);
  }

  function openTagManager(trigger, create = false) {
    editTag();
    renderManageTagList();
    openLayer('tagManagerModal', trigger, create ? byId('newTagName') : null);
  }

  async function saveTag(e) {
    e.preventDefault();
    const name = byId('newTagName').value.trim();
    if (!name || byId('saveTag').disabled) return;
    byId('saveTag').disabled = true;
    try {
      const path = editingId ? '/api/tags/' + encodeURIComponent(editingId) : '/api/tags';
      const res = await api(path, {
        method: editingId ? 'PATCH' : 'POST', body: { name, color: state.createColor },
      });
      applyStoreState(res.state);
      upsertConversations(res.updatedConversations);
      showToast(res.warnings?.length ? '标签已保存，部分会话同步失败' : editingId ? '标签已更新' : '已创建「' + name + '」');
      editTag();
      renderManageTagList();
      render();
      byId('newTagName').focus();
    } catch (err) {
      showToast(err.message);
    } finally {
      byId('saveTag').disabled = false;
    }
  }

  function openNoteModal(conv, trigger) {
    state.noteConversationId = conv.id;
    byId('noteConvTitle').textContent = conv.displayTitle;
    byId('noteTextarea').value = state.conversationNotes[conv.id] || '';
    openLayer('noteModal', trigger, byId('noteTextarea'));
  }

  async function saveNote(noteText) {
    const convId = state.noteConversationId;
    if (!convId || byId('btnSaveNote').disabled) return;
    byId('btnSaveNote').disabled = true;
    try {
      const res = await api('/api/conversations/' + encodeURIComponent(convId) + '/note', {
        method: 'POST', body: { note: noteText },
      });
      applyStoreState(res.state);
      if (layer === byId('noteModal') && state.noteConversationId === convId) closeLayer();
      render();
      showToast(noteText.trim() ? '备注已保存' : '备注已清空');
    } catch (err) {
      showToast(err.message);
    } finally {
      byId('btnSaveNote').disabled = false;
    }
  }

  async function batchRequest(action, extra = {}) {
    const ids = [...state.batchSelectedIds];
    if (!ids.length) return;
    const res = await api('/api/batch', { method: 'POST', body: { conversationIds: ids, action, ...extra } });
    applyStoreState(res.state);
    upsertConversations(res.updatedConversations);
    const failures = res.warnings?.length || 0;
    showToast(failures ? '失败 ' + failures + ' 条。' + res.warnings[0] : '已处理 ' + ids.length + ' 个会话');
  }

  async function runBatchAction(action) {
    if (saving) return;
    saving = true;
    render();
    try {
      await batchRequest(action);
    } catch (err) {
      showToast(err.message);
    } finally {
      saving = false;
      render();
    }
  }

  function showSettings() {
    byId('optGroupByProject').checked = state.settings.groupByProject;
    if (codex) return;
    byId('optSyncNativeTags').checked = Boolean(state.settings.syncNativeTags);
    byId('optSyncTitlePrefix').checked = Boolean(state.settings.syncTitlePrefix);
  }

  async function loadBootstrap() {
    state.loading = true;
    if (!codex) byId('btnBatchDelete').disabled = true;
    byId('btnRefresh').setAttribute('aria-busy', 'true');
    if (!state.conversations.length) render();
    const controls = ['btnManageTags', 'btnSettings', 'btnRefresh', 'chkIncludeArchived'].map(byId);
    controls.forEach(button => { button.disabled = true; });
    try {
      let path = '/api/bootstrap';
      if (codex && state.includeArchived) path += '?archived=1';
      if (quick) {
        path = codex ? '/api/export' : `/api/conversations/${encodeURIComponent(state.currentConversationId)}/tags`;
      }
      const data = await api(path);
      if (quick && !root.host.isConnected) return;
      applyStoreState(data);
      if (Array.isArray(data.palette) && data.palette.length > 0) {
        state.palette = data.palette;
      }
      state.projectNames = new Map(Object.entries(data.projectNames || {}));
      state.conversations = Array.isArray(data.conversations) ? data.conversations : [];
      state.loadError = data.lsError || '';
    } catch (err) {
      state.loadError = err.message || '加载失败';
    } finally {
      state.loading = false;
      byId('btnRefresh').removeAttribute('aria-busy');
      controls.forEach(button => { button.disabled = false; });
      render();
      if (quick) {
        renderTagPickerList();
        placePopup();
      }
    }
  }

  function bindEvents() {
    byId('btnRefresh').onclick = loadBootstrap;
    byId('btnCloseDashboard').onclick = () => host.close();
    byId('btnManageTags').onclick = e => openTagManager(e.currentTarget);
    byId('createTagForm').onsubmit = saveTag;
    byId('cancelEdit').onclick = () => editTag();
    byId('btnSettings').onclick = e => {
      showSettings();
      openLayer('settingsModal', e.currentTarget);
    };
    byId('btnFilter').onclick = e => {
      const first = byId('lblCurrentProject').hidden ? byId('chkIncludeArchived') : byId('chkCurrentProject');
      openLayer('scope', e.currentTarget, first);
      e.currentTarget.setAttribute('aria-expanded', 'true');
    };
    byId('btnBatchMode').onclick = byId('btnExitBatch').onclick = () => {
      state.batchMode = !state.batchMode;
      state.batchSelectedIds.clear();
      render();
    };
    byId('searchInput').oninput = e => {
      state.search = e.target.value;
      changeFilter();
    };
    byId('chkIncludeArchived').onchange = e => {
      state.includeArchived = e.target.checked;
      if (codex) loadBootstrap();
      changeFilter();
    };
    byId('chkCurrentProject').onchange = e => {
      state.onlyCurrentProject = e.target.checked;
      changeFilter();
    };
    byId('btnBatchAddTag').onclick = e => openTagPicker({ mode: 'batchAdd' }, e.currentTarget);
    byId('btnBatchRemoveTag').onclick = e => openTagPicker({ mode: 'batchRemove' }, e.currentTarget);
    byId('btnBatchArchive').onclick = () => runBatchAction('archive');
    if (!codex) {
      byId('btnBatchDelete').onclick = e => confirmDeletion(
        state.conversations.filter(c => state.batchSelectedIds.has(c.id)), e.currentTarget,
      );
      byId('btnBatchPin').onclick = () => runBatchAction('pin');
    }
    byId('quickTagName').oninput = renderTagPickerList;
    byId('btnSaveNote').onclick = () => saveNote(byId('noteTextarea').value);
    byId('btnClearNote').onclick = () => saveNote('');

    for (const [key, id] of [
      ['groupByProject', 'optGroupByProject'],
      ['syncNativeTags', 'optSyncNativeTags'],
      ['syncTitlePrefix', 'optSyncTitlePrefix'],
    ]) {
      const checkbox = byId(id);
      if (!checkbox) continue;
      checkbox.onchange = async () => {
        checkbox.disabled = true;
        try {
          const res = await api('/api/settings', { method: 'PATCH', body: { [key]: checkbox.checked } });
          applyStoreState(res.state);
          if (key === 'groupByProject') {
            list.scrollTop = 0;
            if (codex) render();
            else await loadBootstrap();
          }
          showToast('设置已保存');
        } catch (err) {
          showSettings();
          showToast(err.message);
        } finally {
          checkbox.disabled = false;
        }
      };
    }
    byId('btnImportJson').onclick = () => byId('fileImportJson').click();
    byId('btnSyncAllTitles')?.addEventListener('click', async () => {
      byId('btnSyncAllTitles').disabled = true;
      try {
        const res = await api('/api/sync-titles', { method: 'POST', body: {} });
        upsertConversations(res.updatedConversations);
        render();
        const failed = res.warnings?.length || 0;
        showToast('已同步 ' + res.syncedCount + ' 个标题' + (failed ? '，' + failed + ' 个失败' : ''));
      } catch (err) {
        showToast(err.message);
      } finally {
        byId('btnSyncAllTitles').disabled = false;
      }
    });

    byId('btnExportJson').addEventListener('click', async () => {
      try {
        const data = await api('/api/export');
        const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = el('a', { href: url, download: `${codex ? 'codex' : 'agy'}-session-tags-${new Date().toISOString().slice(0, 10)}.json` });
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        showToast('已导出标签备份');
      } catch (err) {
        showToast(err.message);
      }
    });

    byId('fileImportJson').addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      try {
        const text = await file.text();
        const parsed = JSON.parse(text);
        const res = await api('/api/import', { method: 'POST', body: codex ? parsed : { data: parsed, merge: true } });
        applyStoreState(res.state);
        render();
        showSettings();
        showToast('已合并导入标签备份');
      } catch (err) {
        showToast(`导入失败：${err.message}`);
      }
    });

    for (const modal of root.querySelectorAll('.layer')) {
      modal.addEventListener('click', e => {
        if (e.target === modal || e.target.closest('[data-close]')) closeLayer();
      });
    }

    root.addEventListener('keydown', e => {
      if (e.isComposing) return;
      if (e.key === 'Escape') {
        if (layer) closeLayer();
        else if (state.search) {
          state.search = byId('searchInput').value = '';
          changeFilter();
        } else if (state.batchMode) byId('btnExitBatch').click();
        else if (dashboard) host.close();
        else return;
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      if (e.key === '/' && !layer && !e.target.matches('input, textarea')) {
        e.preventDefault();
        e.stopPropagation();
        byId('searchInput').focus();
      }
      if (!layer && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
        const search = byId('searchInput');
        const titles = [...list.querySelectorAll('.project-toggle, .title')];
        const index = titles.indexOf(e.target);
        if (index !== -1 || e.target === search) {
          e.preventDefault();
          e.stopPropagation();
          const next = index + (e.key === 'ArrowDown' ? 1 : -1);
          if (next < 0) search.focus();
          else titles[next]?.focus();
        }
      }
      if (!layer) return;
      if (layer === byId('tagPickerModal')) {
        const choices = [...byId('tagPickerList').querySelectorAll('button')];
        if (e.key === 'Enter' && e.target === byId('quickTagName')) {
          e.preventDefault();
          if (e.target.value.trim()) choices[0]?.click();
        } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          const controls = [byId('quickTagName'), ...choices];
          const index = controls.indexOf(e.target);
          const next = index < 0 ? 0 : index + (e.key === 'ArrowDown' ? 1 : -1);
          controls[(next + controls.length) % controls.length].focus();
        }
      }
      if (e.key === 'Tab') {
        const controls = [...layer.querySelectorAll('button, input, textarea')]
          .filter(node => !node.disabled && node.getClientRects().length);
        const start = controls[0];
        const end = controls.at(-1);
        if (start && (e.shiftKey ? root.activeElement === start : root.activeElement === end)) {
          e.preventDefault();
          (e.shiftKey ? end : start).focus();
        }
      }
      e.stopPropagation();
    });
  }

  bindEvents();
  if (quick) openTagPicker({ mode: 'single', conversationId: state.currentConversationId }, host.anchor);
  loadBootstrap();

  if (dashboard) {
    let scrollTop = 0;
    return {
      hide() {
        scrollTop = list.scrollTop;
        if (!codex || layer?.classList.contains('floating')) closeLayer(false);
      },
      show(conversationId) {
        state.currentConversationId = conversationId;
        list.scrollTop = scrollTop;
        (layer?.querySelector('input,textarea,button') || list).focus({ preventScroll: true });
        if (codex) render();
        else if (!state.loading && !saving) loadBootstrap();
      },
      updateTags(next) {
        applyStoreState(next);
        if (layer === byId('tagManagerModal')) renderManageTagList();
        render();
      },
    };
  }
}
