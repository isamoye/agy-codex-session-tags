import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';

test('the installed Sidecar loads the shared panel without the checkout', async t => {
  const home = mkdtempSync(join(tmpdir(), 'sessiontag-install-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const installer = fileURLToPath(new URL('../../scripts/install-agy.mjs', import.meta.url));
  execFileSync(process.execPath, [installer], { cwd: home, env: { ...process.env, HOME: home, USERPROFILE: home } });
  const root = join(home, '.gemini', 'config', 'plugins', 'agy-session-tags', 'sidecars', 'tag-manager');
  const { readTagManagerUi } = await import(pathToFileURL(join(root, 'lib', 'server.mjs')));
  const { js, css } = readTagManagerUi();
  const shared = new URL('../../plugins/session-tags/ui/', import.meta.url);
  assert.equal(js, readFileSync(new URL('app.js', shared), 'utf8'));
  assert.equal(css, readFileSync(new URL('styles.css', shared), 'utf8'));
});
