function mountDesktopTags(markup, styles, bridgeBinding) {
  if (window !== window.top || location.hostname !== '127.0.0.1') return;
  globalThis.sessionTagsDesktop?.dispose();

  const life = new AbortController();
  const pending = new Map();
  const template = new DOMParser().parseFromString(markup, 'text/html');
  template.querySelectorAll('script').forEach(script => script.remove());
  const stylesheet = styles.replaceAll(':root', ':host').replace('html, body', ':host');
  const splitSelector = '[data-testid="sidebar-split"]';
  const route = () => location.pathname.match(/^\/c\/([a-z\d-]+)\/?$/i)?.[1] || '';
  const listEntries = new Set();
  let lastEntry = navigation.currentEntry.key;
  let requestId = 0;
  let dashboard;
  let dashboardView;
  let dashboardOpen = false;
  let underlyingPane;
  let underlyingLink;
  const dashboardStyle = document.createElement('style');
  dashboardStyle.textContent = `
    [data-testid="sidebar-split"]:has([data-session-tags-surface="dashboard"])
      ~ * [data-testid="toggle-aux-sidebar"] { visibility: hidden; }
    [data-testid="sidebar-split"]:has([data-session-tags-surface="dashboard"])
      [data-testid="aux-pane-split"] { opacity: 0; }
    [data-testid="sidebar-navigation-items"] :is(a, button):is(.bg-sidebar-muted, .bg-sidebar-secondary):not([data-testid="session-tags-nav"]),
    [aria-label="Sidebar"] .agy-sidebar-row[data-selected="true"] {
      background-color: transparent;
      font-weight: 400;
      box-shadow: none;
      &:hover { background-color: var(--sidebar-muted); }
    }
    [data-testid="session-tags-nav"][aria-current="page"] {
      background-color: var(--sidebar-secondary);
      color: var(--foreground);
      font-weight: 500;
    }
  `;
  let picker;
  let pickerAnchor;

  const rowSelector = '[data-testid="conversation-row-sidebar"]';
  const dotSelector = '[data-session-tag-dots]';
  let sidebar;
  const sidebarTags = new Map();
  const sidebarStyle = document.createElement('style');
  sidebarStyle.textContent = `
    [role="menu"]:has(> [data-testid="session-tags-menu-item"]:focus) > [role="menuitem"][data-highlighted]:not(:focus) {
      background-color: transparent;
      color: var(--secondary-foreground);
    }
    ${rowSelector}:has(> a > ${dotSelector}) { padding-inline-start: 20px; }
    ${dotSelector} {
      position: absolute;
      inset-inline-start: 5px;
      top: 50%;
      transform: translateY(-50%);
      width: 10px;
      padding-block: 3px;
      display: grid;
      justify-items: center;
      gap: 1px;
    }
    ${dotSelector} > i {
      width: 6px;
      height: 6px;
      border-radius: 50%;
      box-shadow: inset 0 0 0 0.5px rgb(0 0 0 / 10%);
    }
    ${dotSelector} > i:only-child { width: 8px; height: 8px; }
  `;
  document.head.append(sidebarStyle);

  function renderSidebarTags() {
    if (!sidebar) return;
    for (const row of sidebar.querySelectorAll(rowSelector)) {
      const link = row.querySelector(':scope > a[href]');
      if (!link) continue;
      const tags = sidebarTags.get(row.dataset.cascadeId);
      const old = link.querySelector(dotSelector);
      if (!tags) {
        old?.remove();
        continue;
      }
      const title = tags.map(tag => tag.name).join('、');
      const colors = tags.slice(0, 3).map(tag => tag.color);
      if (old?.title === title && old.dataset.sessionTagDots === colors.join()) continue;
      const dots = document.createElement('span');
      dots.dataset.sessionTagDots = colors.join();
      dots.title = title;
      dots.setAttribute('role', 'img');
      dots.setAttribute('aria-label', '标签：' + title);
      for (const color of colors) {
        const dot = document.createElement('i');
        dot.style.backgroundColor = color;
        dots.append(dot);
      }
      if (old) old.replaceWith(dots);
      else link.append(dots);
    }
  }

  function callApi(path, { method = 'GET', body } = {}) {
    const id = ++requestId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error('标签服务响应超时'));
      }, 30000);
      pending.set(id, (status, data) => {
        clearTimeout(timer);
        if (status) resolve({ ok: status < 400, status, json: async () => data });
        else reject(new Error('标签服务已断开'));
      });
      globalThis[bridgeBinding](JSON.stringify({ id, path, method, body }));
    });
  }

  function icon() {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const path = document.createElementNS(svg.namespaceURI, 'path');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', '17');
    svg.setAttribute('height', '17');
    svg.setAttribute('aria-hidden', 'true');
    path.setAttribute('d', 'M20 13.5 13.5 20a2 2 0 0 1-2.8 0L3 12.3V4h8.3l8.7 8.1a1 1 0 0 1 0 1.4ZM7.5 8.5h.01');
    path.setAttribute('fill', 'none');
    path.setAttribute('stroke', 'currentColor');
    path.setAttribute('stroke-width', '1.65');
    path.setAttribute('stroke-linecap', 'round');
    path.setAttribute('stroke-linejoin', 'round');
    svg.append(path);
    return svg;
  }

  const nav = document.createElement('button');
  nav.type = 'button';
  nav.dataset.testid = 'session-tags-nav';
  nav.className = 'flex w-full items-center justify-start h-8 min-w-0 gap-2 px-2.5 rounded-lg text-secondary-foreground hover:bg-sidebar-muted focus-visible:ring-2 focus-visible:ring-inset';
  const label = document.createElement('span');
  label.textContent = 'SessionTag';
  nav.append(icon(), label);

  const quick = document.createElement('button');
  quick.type = 'button';
  quick.dataset.testid = 'session-tags-quick';
  quick.title = 'SessionTag';
  quick.setAttribute('aria-label', '给当前会话打标');
  quick.setAttribute('aria-haspopup', 'dialog');
  quick.setAttribute('aria-expanded', 'false');
  quick.append(icon());

  function closeDashboard(restoreFocus = false) {
    if (!dashboardOpen) return;
    dashboardOpen = false;
    if (restoreFocus) listEntries.delete(navigation.currentEntry.key);
    dashboardStyle.remove();
    if (dashboard) {
      dashboardView.hide();
      dashboard.hidden = true;
    }
    if (underlyingPane) {
      underlyingPane.inert = false;
      underlyingPane = undefined;
    }
    nav.removeAttribute('aria-current');
    if (underlyingLink?.isConnected && underlyingLink.pathname === location.pathname) {
      underlyingLink.setAttribute('aria-current', 'page');
    }
    underlyingLink = undefined;
    if (restoreFocus) nav.focus();
  }

  function closePicker(restoreFocus = false) {
    if (!picker) return;
    picker.remove();
    picker = undefined;
    quick.setAttribute('aria-expanded', 'false');
    if (restoreFocus && pickerAnchor?.isConnected) pickerAnchor.focus({ preventScroll: true });
    pickerAnchor = undefined;
  }

  function openConversation(id, { projectId } = {}) {
    if (!/^[a-z\d-]+$/i.test(id)) return;
    const href = '/c/' + id;
    const links = document.querySelectorAll('[aria-label="Sidebar"] a[href]');
    const link = [...links].find(a => a.pathname === href && a.origin === location.origin);
    const entry = navigation.currentEntry;
    if (!listEntries.has(entry.key)) {
      listEntries.add(entry.key);
      entry.addEventListener('dispose', () => listEntries.delete(entry.key), { signal: life.signal, once: true });
    }
    closeDashboard();
    if (link && id !== route()) {
      link.click();
      return;
    }
    // The isolated world can cache an old history.state after the host changes routes.
    const target = id === route() ? location.href : href + (projectId ? '?' + new URLSearchParams({ project: projectId }) : '');
    const key = crypto.randomUUID();
    const index = navigation.entries().filter(e => e.sameDocument && e.index <= entry.index).length;
    const state = { key, __TSR_key: key, __TSR_index: index };
    history.pushState(state, '', target);
    window.dispatchEvent(new PopStateEvent('popstate', { state }));
  }

  function mountSurface(parent, mode, sizing, close, conversationId = route(), conversationTitle) {
    const host = document.createElement('section');
    host.dataset.sessionTagsSurface = mode;
    host.setAttribute('aria-label', mode === 'dashboard' ? 'SessionTag' : '添加标签');
    Object.assign(host.style, sizing);
    const root = host.attachShadow({ mode: 'closed' });
    const css = document.createElement('style');
    css.textContent = stylesheet;
    root.append(css, ...[...template.body.children].map(child => document.importNode(child, true)));
    parent.append(host);
    const view = mountSessionTags(root, {
      conversationId, conversationTitle,
      anchor: pickerAnchor,
      fetch: callApi,
      close,
      ui: { toggleConversation: openConversation },
    }, mode);
    if (mode === 'dashboard') {
      dashboardView = view;
      root.getElementById('conversationList').focus({ preventScroll: true });
    }
    return host;
  }

  function syncDashboard() {
    const currentLink = document.querySelector('[data-testid="sidebar-navigation-items"] a[aria-current="page"]');
    if (currentLink && currentLink.pathname === location.pathname) {
      underlyingLink = currentLink;
      currentLink.removeAttribute('aria-current');
    }
    const sheet = document.querySelector(splitSelector + ' .agy-sheet');
    if (!sheet) return;
    if (!dashboard) {
      dashboard = mountSurface(sheet, 'dashboard', {
        position: 'absolute', inset: '40px 8px 8px 0', height: 'auto',
        zIndex: '45', overflow: 'hidden', borderRadius: '12px',
        border: '1px solid var(--border, #80808033)',
      }, () => closeDashboard(true));
    } else {
      if (dashboard.parentElement !== sheet) sheet.append(dashboard);
      if (dashboard.hidden) {
        dashboard.hidden = false;
        dashboardView.show(route());
      }
    }
    const pane = sheet.querySelector(':scope > [data-testid="aux-pane-split"]');
    if (pane && !pane.inert) {
      if (underlyingPane) underlyingPane.inert = false;
      underlyingPane = pane;
      pane.inert = true;
    }
  }

  function openDashboard() {
    closePicker();
    dashboardOpen = true;
    document.head.append(dashboardStyle);
    nav.setAttribute('aria-current', 'page');
    syncDashboard();
  }

  nav.addEventListener('click', () => dashboardOpen ? closeDashboard(true) : openDashboard(), { signal: life.signal });

  function openPicker(anchor, id, title) {
    closePicker();
    pickerAnchor = anchor;
    picker = mountSurface(document.body, 'quick', {
      position: 'fixed', inset: '0', zIndex: '200', background: 'transparent',
    }, () => closePicker(true), id, title);
    if (anchor === quick) quick.setAttribute('aria-expanded', 'true');
  }

  quick.addEventListener('click', () => {
    if (!route()) return;
    if (picker) return closePicker(true);
    closeDashboard();
    openPicker(quick, route());
  }, { signal: life.signal });

  const tagItem = document.createElement('button');
  tagItem.type = 'button';
  tagItem.tabIndex = -1;
  tagItem.dataset.testid = 'session-tags-menu-item';
  tagItem.setAttribute('role', 'menuitem');
  tagItem.setAttribute('aria-haspopup', 'dialog');
  tagItem.append(icon(), '添加标签');
  tagItem.addEventListener('pointerenter', () => tagItem.focus({ preventScroll: true }));

  function syncConversationMenu() {
    const trigger = sidebar?.querySelector('[data-testid="conversation-kebab"][aria-expanded="true"]');
    const menu = trigger && document.getElementById(trigger.getAttribute('aria-controls'));
    const rename = menu?.querySelector('[data-testid="conversation-rename-menu-item"]');
    const row = trigger?.closest(rowSelector);
    if (!rename || !row) {
      if (tagItem.parentNode) {
        tagItem.remove();
        tagItem.onclick = null;
      }
      return;
    }
    if (menu.contains(tagItem)) return;
    const id = row.dataset.cascadeId;
    if (!/^[a-z\d-]+$/i.test(id)) return;
    tagItem.className = rename.className;
    rename.after(tagItem);
    tagItem.onclick = event => {
      event.stopPropagation();
      if (row.dataset.cascadeId !== id || trigger.ariaExpanded !== 'true') return;
      const title = row.querySelector('a[href]')?.ariaLabel || '添加标签';
      trigger.click();
      requestAnimationFrame(() => {
        if (!life.signal.aborted && trigger.isConnected && row.dataset.cascadeId === id) {
          openPicker(trigger, id, title);
        }
      });
    };
  }

  // The host's keyboard navigation only knows about its own menu items.
  document.addEventListener('keydown', event => {
    if (!tagItem.isConnected) return;
    if (event.target === tagItem && (event.key === 'Enter' || event.key === ' ')) {
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) tagItem.click();
      return;
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const next = event.key === 'ArrowDown' ? event.target.nextElementSibling : event.target.previousElementSibling;
    if (next !== tagItem && event.target !== tagItem) return;
    event.preventDefault();
    event.stopPropagation();
    next?.focus();
  }, { capture: true, signal: life.signal });

  function sync() {
    const entry = navigation.currentEntry.key;
    if (lastEntry !== entry) {
      lastEntry = entry;
      closePicker();
      closeDashboard();
      if (listEntries.has(entry)) openDashboard();
    }
    if (dashboardOpen) syncDashboard();
    const navItems = document.querySelector('[data-testid="sidebar-navigation-items"]');
    const nextSidebar = navItems?.closest('[aria-label="Sidebar"]');
    if (nextSidebar !== sidebar) {
      sidebarObserver.disconnect();
      sidebar = nextSidebar;
      if (sidebar) {
        sidebarObserver.observe(sidebar, { childList: true, subtree: true, attributeFilter: ['data-cascade-id'] });
        renderSidebarTags();
      }
    }
    if (navItems && nav.parentElement !== navItems) {
      const apps = navItems.querySelector(':scope > [data-testid="plugin-nav-items"]');
      navItems.insertBefore(nav, apps);
    }

    syncConversationMenu();
    const menu = document.querySelector('[data-testid="pane-titlebar-toolbar"] [data-testid="titlebar-more-actions"]');
    const active = Boolean(route() && menu);
    if (quick.hidden !== !active) quick.hidden = !active;
    if (!active) return;
    // Other extensions can legitimately insert their button between ours and the menu.
    if (quick.parentElement !== menu.parentElement) {
      quick.className = menu.className;
      menu.before(quick);
    }
  }

  const sidebarObserver = new MutationObserver(() => {
    if (sidebarTags.size) renderSidebarTags();
  });
  const observer = new MutationObserver(sync);
  observer.observe(document.documentElement, { childList: true, subtree: true });
  navigation.addEventListener('currententrychange', sync, { signal: life.signal });
  window.addEventListener('resize', () => closePicker(), { signal: life.signal });
  document.addEventListener('click', event => {
    const target = event.target instanceof Element && event.target.closest('[aria-label="Sidebar"] a, [aria-label="Sidebar"] button');
    if (target && target !== nav) closeDashboard();
  }, { capture: true, signal: life.signal });
  sync();

  globalThis.sessionTagsDesktop = {
    setSidebarTags(tags, entries) {
      const byId = new Map(tags.map(tag => [tag.id, tag]));
      sidebarTags.clear();
      for (const [id, ids] of entries) {
        const labels = ids.map(tagId => byId.get(tagId)).filter(Boolean);
        if (labels.length) sidebarTags.set(id, labels);
      }
      renderSidebarTags();
    },
    reply(id, status, data) {
      const complete = pending.get(id);
      pending.delete(id);
      complete?.(status, data);
    },
    dispose() {
      delete globalThis.sessionTagsDesktop;
      life.abort();
      observer.disconnect();
      sidebarObserver.disconnect();
      sidebarStyle.remove();
      document.querySelectorAll(dotSelector).forEach(dots => dots.remove());
      for (const complete of pending.values()) complete(0);
      pending.clear();
      closeDashboard();
      dashboard?.remove();
      closePicker();
      nav.remove();
      tagItem.remove();
      quick.remove();
    },
  };
  globalThis[bridgeBinding]('sidebar-ready');
}
