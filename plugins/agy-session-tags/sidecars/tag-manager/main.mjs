import { homedir } from 'node:os';
import { join } from 'node:path';
import { createTagStore } from './lib/store.mjs';
import { createConversationClient } from './lib/conversations.mjs';
import { createTagManagerServer } from './lib/server.mjs';
import { startDesktopTags } from './lib/desktop.mjs';

function resolveDataDir(env = process.env) {
  if (env.AGY_SESSION_TAGS_DATA_DIR) {
    return env.AGY_SESSION_TAGS_DATA_DIR;
  }
  if (env.ANTIGRAVITY_EXECUTABLE_DATA_DIR) {
    return env.ANTIGRAVITY_EXECUTABLE_DATA_DIR;
  }
  const appDataDir = env.ANTIGRAVITY_APP_DATA_DIR || join(homedir(), '.gemini', 'antigravity');
  return join(appDataDir, 'plugin_data', 'agy-session-tags');
}

async function main() {
  const port = Number.parseInt(process.env.ANTIGRAVITY_SIDECAR_WEB_PORT || process.env.PORT || '0', 10);
  const uiToken = process.env.ANTIGRAVITY_SIDECAR_UI_TOKEN || '';
  const dataDir = resolveDataDir(process.env);

  const store = createTagStore(dataDir);
  const conversations = createConversationClient({
    lsAddress: process.env.ANTIGRAVITY_LS_ADDRESS || '',
    csrfToken: process.env.ANTIGRAVITY_CSRF_TOKEN || '',
  });

  const app = createTagManagerServer({
    store,
    conversations,
    uiToken,
    env: process.env,
  });

  const addr = await app.listen(Number.isFinite(port) ? port : 0, '127.0.0.1');
  console.log(`[agy-session-tags] listening on http://127.0.0.1:${addr.port} (data: ${dataDir})`);

  const stopDesktop = startDesktopTags({ apiPort: addr.port, uiToken, store });
  const shutdown = async () => {
    await stopDesktop();
    await app.close();
    process.exit(0);
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('[agy-session-tags] fatal error:', err);
  process.exit(1);
});
