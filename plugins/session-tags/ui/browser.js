function openBrowserPanel() {
  const context = new URLSearchParams(location.hash.slice(1));
  const token = context.get('token') || sessionStorage.getItem('sessiontag-token') || '';
  const currentThread = context.get('thread') || sessionStorage.getItem('sessiontag-thread') || '';
  if (context.has('token')) {
    sessionStorage.setItem('sessiontag-token', token);
    sessionStorage.setItem('sessiontag-thread', currentThread);
    history.replaceState(null, '', location.pathname);
  }
  mountSessionTags(document, {
    codex: true,
    conversationId: currentThread,
    fetch: (path, options) => fetch(path, {
      ...options, headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    }),
  });
}

openBrowserPanel();
