export function connectPipe(writer, reader) {
  const callbacks = new Map();
  const listeners = new Map();
  let sequence = 0;
  let buffer = '';
  let disconnected;

  function close(error) {
    if (disconnected) return;
    disconnected = error;
    for (const { reject } of callbacks.values()) reject(error);
    callbacks.clear();
  }

  reader.setEncoding('utf8');
  reader.on('data', (chunk) => {
    buffer += chunk;
    const messages = buffer.split('\0');
    buffer = messages.pop();
    for (const raw of messages) {
      if (!raw) continue;
      const message = JSON.parse(raw);
      const reply = callbacks.get(message.id);
      if (reply) {
        callbacks.delete(message.id);
        if (message.error) reply.reject(new Error(message.error.message));
        else reply.resolve(message.result);
      } else {
        listeners.get(message.method)?.(message.params, message.sessionId);
      }
    }
  });
  writer.on('error', close);
  reader.on('error', close);
  reader.on('end', () => close(new Error('Codex 调试管道已关闭')));

  return {
    on(method, listener) { listeners.set(method, listener); },
    call(method, params = {}, sessionId) {
      if (disconnected) return Promise.reject(disconnected);
      const id = ++sequence;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          callbacks.delete(id);
          reject(new Error('Codex 未响应：' + method));
        }, 8000);
        callbacks.set(id, {
          resolve(value) { clearTimeout(timer); resolve(value); },
          reject(error) { clearTimeout(timer); reject(error); },
        });
        writer.write(JSON.stringify({ id, method, params, sessionId }) + '\0');
      });
    },
  };
}
