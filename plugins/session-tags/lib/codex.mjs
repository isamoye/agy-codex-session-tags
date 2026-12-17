import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import { basename } from 'node:path';
import { createInterface } from 'node:readline';
import { THREAD_ID } from './store.mjs';

const localSessionDir = /\/\.codex\/(?:tmp|scratch|sessions)(?:\/|$)/;

function view(thread, archived) {
  const cwd = thread.cwd || '';
  const projectId = cwd !== '/' && cwd !== homedir() && !localSessionDir.test(cwd) ? cwd : '';
  return {
    id: thread.id,
    displayTitle: thread.name || thread.preview?.slice(0, 120) || '未命名会话',
    projectId,
    updateTime: new Date(thread.updatedAt * 1000).toISOString(),
    archived,
    pinned: thread.section?.name === 'Pinned',
    runState: thread.status?.type === 'active' ? 'RUN_STATE_RUNNING' : '',
  };
}

async function withAppServer(run) {
  const child = spawn(process.env.SESSIONTAG_CODEX || 'codex', ['app-server'], {
    stdio: ['pipe', 'pipe', 'ignore'],
  });
  const lines = createInterface({ input: child.stdout });
  const waiting = new Map();
  let nextId = 0;
  let failure;

  function fail(error) {
    failure = error;
    for (const { reject } of waiting.values()) reject(error);
    waiting.clear();
  }

  child.on('error', (error) => fail(new Error('启动 Codex App Server 失败：' + error.message)));
  child.stdin.on('error', (error) => fail(error));
  child.on('exit', () => fail(new Error('Codex App Server 已退出')));
  lines.on('line', (line) => {
    let message;
    try { message = JSON.parse(line); } catch { return; }
    const entry = waiting.get(message.id);
    if (!entry) return;
    waiting.delete(message.id);
    if (message.error) entry.reject(new Error(message.error.message));
    else entry.resolve(message.result);
  });

  function request(method, params) {
    if (failure) return Promise.reject(failure);
    const id = ++nextId;
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        waiting.delete(id);
        reject(new Error(`Codex 接口超时（${method}）`));
      }, 30000);
      waiting.set(id, {
        resolve(value) { clearTimeout(timeout); resolve(value); },
        reject(error) { clearTimeout(timeout); reject(error); },
      });
      child.stdin.write(JSON.stringify({ id, method, params }) + '\n');
    });
  }

  try {
    await request('initialize', { clientInfo: { name: 'codex-session-tags', version: '1.1.0' } });
    child.stdin.write('{"method":"initialized"}\n');
    return await run(request);
  } finally {
    lines.close();
    child.stdin.end();
    child.kill();
  }
}

export function readConversation(threadId) {
  return withAppServer(async request => {
    const { thread } = await request('thread/read', { threadId, includeTurns: false });
    return thread?.id === threadId && !thread.ephemeral ? view(thread, false) : null;
  });
}

export function listConversations(includeArchived) {
  return withAppServer(async (request) => {
    async function list(archived) {
      const items = [];
      let cursor;
      do {
        const page = await request('thread/list', {
          cursor, archived, sortKey: 'updated_at', modelProviders: [], limit: 100,
        });
        for (const thread of page.data) {
          if (!thread.ephemeral && THREAD_ID.test(thread.id)) items.push(view(thread, archived));
        }
        cursor = page.nextCursor;
      } while (cursor);
      return items;
    }

    const active = await list(false);
    const archived = includeArchived ? await list(true) : [];
    const conversations = [...new Map([...active, ...archived].map((item) => [item.id, item])).values()];
    const projectNames = Object.fromEntries(conversations.filter((item) => item.projectId)
      .map((item) => [item.projectId, basename(item.projectId)]));
    return { conversations, projectNames };
  });
}

export function setArchived(conversations, archived) {
  return withAppServer(async (request) => {
    const updatedConversations = [];
    const warnings = [];
    for (const item of conversations) {
      if (item.archived === archived) continue;
      try {
        await request(archived ? 'thread/archive' : 'thread/unarchive', { threadId: item.id });
        updatedConversations.push({ ...item, archived });
      } catch (error) {
        warnings.push(`${item.displayTitle}：${error.message}`);
      }
    }
    return { updatedConversations, warnings };
  });
}
