function mountSidebarUI(markup, css, threadIdPattern) {
  const pending = new Map();
  let sequence = 0;
  function request(path, method = 'GET', body) {
    const id = ++sequence;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error('SessionTag 响应超时，请刷新'));
      }, 55000);
      pending.set(id, (error, data) => {
        clearTimeout(timer);
        if (error) reject(new Error(error));
        else resolve(data);
      });
      globalThis.sessionTagRequest(JSON.stringify({ id, path, method, body }));
    });
  }
  globalThis.sessionTagReply = (id, error, data) => {
    pending.get(id)?.(error, data);
    pending.delete(id);
  };

  const button = document.createElement('button');
  button.type = 'button';
  button.dataset.sessiontagSidebar = '';
  button.innerHTML = `<div class="flex min-w-0 items-center gap-nav-row-content text-base flex-1">
    <span class="flex icon-leading-slot min-w-[var(--icon-leading-size)] shrink-0 items-center justify-center">
      <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none"
        stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round">
        <path d="M3 4a1 1 0 0 1 1-1h7.2a2 2 0 0 1 1.4.6l8 8a2 2 0 0 1 0 2.8l-6.2 6.2a2 2 0 0 1-2.8 0l-8-8a2 2 0 0 1-.6-1.4Z M8 8h.01"/>
      </svg>
    </span><span class="text-fade-truncate">SessionTag</span></div>`;
  const quick = document.createElement('button');
  quick.type = 'button';
  quick.dataset.sessiontagQuick = '';
  quick.title = '给当前会话打标签';
  quick.setAttribute('aria-label', quick.title);
  quick.setAttribute('aria-haspopup', 'dialog');
  quick.setAttribute('aria-expanded', 'false');
  quick.append(button.querySelector('svg').cloneNode(true));
  const style = document.createElement('style');
  style.textContent = `
    [data-sessiontag-sidebar]:hover { background: color-mix(in srgb,currentColor 6%,transparent); }
    [data-sessiontag-sidebar][aria-current] {
      background: color-mix(in srgb,currentColor 9%,transparent); font-weight: 600;
    }
    [data-sidebar-navigation-root]:has([data-sessiontag-sidebar][aria-current])
      :is(button,[data-sidebar-archive-thread-id])[aria-current=page]:not([data-sessiontag-sidebar]):not(:hover) {
        background: transparent;
    }
    [data-sessiontag-dots] {
      position: absolute; inset-inline-start: 1px; top: 50%; transform: translateY(-50%);
      display: grid; gap: 1px; pointer-events: none; z-index: 1;
    }
    [data-sidebar-archive-thread-id]:has(.w-4 > div:only-child:empty) > [data-sessiontag-dots] {
      inset-inline-start: calc(var(--padding-row-cell-x, var(--padding-row-x, 8px)) + 4px);
    }
    [data-sessiontag-dots] i { width: 6px; height: 6px; border-radius: 50%; }
    [data-sessiontag-dots] i:only-child { width: 8px; height: 8px; }
    [data-sessiontag-quick] {
      -webkit-app-region: no-drag; pointer-events: auto; flex: none;
      display: inline-flex; align-items: center; justify-content: center;
      width: 28px; height: 28px; border-radius: 7px;
    }
    [data-sessiontag-quick]:last-child { margin-inline-start: auto; }
    [data-sessiontag-quick]:hover, [data-sessiontag-quick][aria-expanded=true] {
      background: color-mix(in srgb,currentColor 8%,transparent);
    }
    [data-sessiontag-picker] {
      position: absolute; inset: 0; z-index: 80; pointer-events: auto; -webkit-app-region: no-drag;
    }
    [data-sessiontag-page] {
      position: absolute; z-index: 29; inset-block: var(--app-shell-titlebar-height,46px) 0;
      inset-inline-end: 0; overflow: hidden; pointer-events: auto;
      -webkit-app-region: no-drag;
    }
  `;

  let sidebar, page, view, picker, content, loadedTags = false;
  const dashboard = document.createElement('section');
  dashboard.dataset.sessiontagPage = '';
  dashboard.setAttribute('aria-label', 'SessionTag');
  const resize = new ResizeObserver(([entry]) => {
    if (page) page.style.insetInlineStart = entry.target.offsetWidth + 'px';
  });
  let tags = new Map();
  const rowSelector = '[data-sidebar-archive-thread-id][data-app-action-sidebar-thread-host-id="local"]';
  function syncTags({ tags: palette, conversationTags }) {
    button.removeAttribute('title');
    const lookup = new Map(palette.map(tag => [tag.id, tag]));
    tags = new Map(Object.entries(conversationTags).map(([id, ids]) =>
      [id, ids.map(key => lookup.get(key)).filter(Boolean)]));
    renderDots();
  }

  function renderDots() {
    if (!sidebar) return;
    for (const row of sidebar.querySelectorAll(rowSelector)) {
      const labels = tags.get(row.dataset.sidebarArchiveThreadId);
      const old = row.querySelector('[data-sessiontag-dots]');
      if (!labels?.length) { old?.remove(); continue; }
      const title = '标签：' + labels.map(tag => tag.name).join('、');
      const colors = labels.slice(0, 3).map(tag => tag.color);
      if (old?.title === title && old.dataset.sessiontagDots === colors.join()) continue;
      const dots = document.createElement('span');
      dots.dataset.sessiontagDots = colors.join();
      dots.title = title;
      dots.setAttribute('aria-label', title);
      dots.setAttribute('role', 'img');
      for (const color of colors) {
        const dot = document.createElement('i');
        dot.style.backgroundColor = color;
        dots.append(dot);
      }
      if (old) old.replaceWith(dots);
      else row.append(dots);
    }
  }

  function close(restore = true) {
    resize.disconnect();
    if (page) view.hide();
    page?.remove();
    page = undefined;
    content?.removeAttribute('inert');
    content = undefined;
    button.removeAttribute('aria-current');
    if (restore) button.focus({ preventScroll: true });
  }

  async function openThread(id) {
    const row = [...sidebar.querySelectorAll(rowSelector)].find(n => n.dataset.sidebarArchiveThreadId === id);
    const target = row?.querySelector('button[data-interactive-row-button]');
    if (target) target.click();
    else await request(id, 'OPEN');
    close(false);
  }

  function mountView(host, currentThread, desktop) {
    const root = host.attachShadow({ mode: 'closed' });
    const sheet = document.createElement('style');
    sheet.textContent = css.replaceAll(':root', ':host').replace('html, body', ':host')
      + ':host { --background: var(--color-surface,light-dark(white,#1b1c20)); --foreground: var(--color-text-default,light-dark(#191c25,#f2f3f6)); height:auto; font-size:var(--text-base,14px); }';
    const template = new DOMParser().parseFromString(markup, 'text/html');
    root.append(sheet, ...[...template.body.children].map(child => document.importNode(child, true)));
    if (desktop.anchor) sheet.textContent += ':host { background:transparent; }';
    return mountSessionTags(root, {
      codex: true, conversationId: currentThread, request, syncTags, ...desktop,
    }, desktop.anchor ? 'quick' : 'dashboard');
  }

  // Inactive tabs stay mounted, including their title bars and conversation IDs.
  function onPage(selector) {
    return document.querySelector('[data-app-shell-active-page="true"] ' + selector +
      ':not([data-app-shell-active-page="false"] *, [hidden], [hidden] *, [inert], [inert] *)');
  }

  function activeThread() {
    const active = sidebar?.querySelector('[data-app-action-sidebar-thread-active="true"]');
    if (active && !active.matches(rowSelector)) return;
    const message = onPage('main [data-response-update-thread]')?.dataset;
    if (message?.responseUpdateHost && message.responseUpdateHost !== 'local') return;
    const composer = onPage('[data-above-composer-conversation-id]')?.dataset.aboveComposerConversationId;
    const id = composer || message?.responseUpdateThread || active?.dataset.sidebarArchiveThreadId;
    if (active && active.dataset.sidebarArchiveThreadId !== id) return;
    if (id && threadIdPattern.test(id)) return id;
  }

  function closePicker(restore = false) {
    picker?.remove();
    picker = undefined;
    quick.removeAttribute('data-open');
    quick.setAttribute('aria-expanded', 'false');
    if (restore) quick.focus({ preventScroll: true });
  }

  quick.addEventListener('click', () => {
    const id = activeThread();
    const workspace = quick.closest('[data-app-shell-workspace]');
    if (!id || !workspace || page || picker) return;
    picker = document.createElement('section');
    picker.dataset.sessiontagPicker = id;
    workspace.append(picker);
    quick.setAttribute('aria-expanded', 'true');
    mountView(picker, id, {
      anchor: quick, close: () => closePicker(true), onChange: next => view?.updateTags(next),
    });
  });

  function mountQuick() {
    const header = !page && (onPage('[data-app-shell-titlebar]') || onPage('[data-app-shell-header-toolbar]'));
    const id = header && activeThread();
    if (picker && picker.dataset.sessiontagPicker !== id) closePicker();
    if (!id) { quick.remove(); return; }
    const first = header.querySelector(
      '[data-control-group] button.conversation-header-control:not([data-sessiontag-quick], [hidden], [hidden] *, [inert] *)');
    if (first && quick.nextElementSibling !== first) {
      quick.className = first.className;
      first.before(quick);
    } else if (!first) {
      const toolbar = header.querySelector('[data-app-shell-header-toolbar]:not([inert], [inert] *, [hidden], [hidden] *)') || header;
      if (quick.parentElement !== toolbar) {
        quick.className = 'conversation-header-control';
        toolbar.append(quick);
      }
    }
  }

  button.addEventListener('click', () => {
    if (page) return close();
    const workspace = button.closest('[data-app-shell-workspace]');
    const surface = onPage('[data-app-shell-page-surface]');
    if (!surface || !workspace) return;
    page = dashboard;
    const left = button.closest('aside') || sidebar;
    page.style.insetInlineStart = left.offsetWidth + 'px';
    resize.observe(left);
    workspace.append(page);
    button.setAttribute('aria-current', 'page');
    const id = activeThread();
    view ??= mountView(page, id, { close: () => close(), openThread });
    view.show(id);
    const main = surface.querySelector('main');
    if (main && !main.inert) {
      content = main;
      main.inert = true;
    }
  });

  function leave(event) {
    if (page && !button.contains(event.target) && event.target.closest('button,a,[role=button]')) close(false);
  }
  const rows = new MutationObserver(() => { if (tags.size) renderDots(); });
  function mount() {
    const anchor = document.querySelector('#app-shell-sidebar [data-sidebar-nav-list] button[data-sidebar-destination="builtin:skills"]');
    const root = anchor?.closest('[data-sidebar-navigation-root]');
    const codex = root && !root.hasAttribute('data-plugin-contextual-navigation') &&
      [...root.querySelectorAll('button[aria-label]')].some(node => node.textContent.trim() === 'Codex');
    const next = codex ? root : null;
    if (sidebar !== next) {
      close(false);
      rows.disconnect();
      sidebar?.removeEventListener('click', leave, true);
      sidebar?.querySelectorAll('[data-sessiontag-dots]').forEach(node => node.remove());
      sidebar = next;
      if (sidebar) {
        sidebar.addEventListener('click', leave, true);
        rows.observe(sidebar, { childList: true, subtree: true, attributeFilter: ['data-sidebar-archive-thread-id'] });
        renderDots();
      }
    }
    if (!style.isConnected) document.head.append(style);
    mountQuick();
    if (!sidebar) { button.remove(); return; }
    if (!loadedTags) {
      loadedTags = true;
      request('/api/export').then(syncTags).catch(() => { button.title = '打开 SessionTag 刷新标签'; });
    }
    if (anchor.nextElementSibling !== button) {
      button.className = anchor.className;
      anchor.after(button);
    }
  }
  // shortcut: Codex has no plugin slot here, recheck the navigation attributes after desktop updates.
  let frame;
  new MutationObserver(() => {
    if (!frame) frame = requestAnimationFrame(() => { frame = 0; mount(); });
  }).observe(document, { subtree: true, childList: true, attributeFilter: [
    'data-sidebar-destination', 'data-app-action-sidebar-thread-active', 'data-sidebar-archive-thread-id',
    'data-app-shell-active-page', 'data-above-composer-conversation-id', 'data-response-update-thread',
    'data-response-update-host', 'hidden', 'inert',
  ] });
  navigation.addEventListener('currententrychange', () => {
    if (picker) closePicker();
    if (page) close(false);
  });
  mount();
}
