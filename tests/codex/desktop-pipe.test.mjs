import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { connectPipe } from '../../plugins/session-tags/desktop/pipe.mjs';

test('私有调试管道支持拆分的响应和带会话 ID 的事件', async () => {
  const toApp = new PassThrough();
  const fromApp = new PassThrough();
  const cdp = connectPipe(toApp, fromApp);
  const messages = [];
  toApp.on('data', (chunk) => messages.push(JSON.parse(chunk.toString().slice(0, -1))));
  let event;
  cdp.on('Runtime.bindingCalled', (params, sessionId) => { event = { params, sessionId }; });

  const reply = cdp.call('Runtime.enable', {}, 'session');
  assert.deepEqual(messages, [{ id: 1, method: 'Runtime.enable', params: {}, sessionId: 'session' }]);
  fromApp.write('{"id":1,"res');
  fromApp.write('ult":{}}\0{"method":"Runtime.bindingCalled","params":{},"sessionId":"session"}\0');
  assert.deepEqual(await reply, {});
  assert.deepEqual(event, { params: {}, sessionId: 'session' });

  const pending = cdp.call('Target.getTargets');
  fromApp.end();
  await assert.rejects(pending, /调试管道已关闭/);
  await assert.rejects(cdp.call('Target.getTargets'), /调试管道已关闭/);
});

test('桌面桥只接受 Codex 主框架隔离环境发出的面板请求', async () => {
  const { mountSidebar } = await import('../../plugins/session-tags/desktop/launch.mjs');
  const handlers = {};
  const replies = [];
  const cdp = {
    on(name, callback) { handlers[name] = callback; },
    async call(name, params) {
      if (name === 'Target.attachToTarget') return { sessionId: 'app' };
      if (name === 'Page.getFrameTree') return { frameTree: { frame: { id: 'main' } } };
      if (name === 'Runtime.evaluate') replies.push(params);
    },
  };
  let requests = 0;
  await mountSidebar(cdp, async () => { requests++; throw new Error('测试服务未启动'); }, assert.fail);
  const attach = handlers['Target.targetCreated'];
  attach({ targetInfo: { type: 'page', targetId: 'window', url: 'app://-/index.html' } });
  await new Promise(resolve => setImmediate(resolve));
  function context(id, frameId) {
    handlers['Runtime.executionContextCreated']({
      context: { id, name: 'sessiontag-sidebar', auxData: { frameId } },
    }, 'app');
  }
  const send = (executionContextId, path) => handlers['Runtime.bindingCalled']({
    name: 'sessionTagRequest', executionContextId, payload: JSON.stringify({ id: 1, method: 'GET', path }),
  }, 'app');
  context(1, 'main');
  context(2, 'iframe');
  await send(2, '/api/export');
  assert.equal(replies.length, 0);
  await send(1, 'https://example.org');
  assert.equal(requests, 0);
  assert.match(replies[0].expression, /无效的 SessionTag 请求/);
  await send(1, '/api/bootstrap?archived=1');
  assert.equal(requests, 1);
  assert.equal(replies[1].contextId, 1);
  handlers['Runtime.executionContextsCleared']({}, 'app');
  await send(1, '/api/export');
  assert.equal(requests, 1);
});
