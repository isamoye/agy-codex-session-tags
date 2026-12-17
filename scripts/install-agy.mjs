import { copyFileSync, cpSync, existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const name = 'agy-session-tags';
const source = new URL('../plugins/agy-session-tags/', import.meta.url);
const target = join(homedir(), '.gemini', 'config', 'plugins', name);
if (existsSync(target) && JSON.parse(readFileSync(join(target, 'plugin.json'), 'utf8')).name !== name) {
  throw new Error('Refusing to overwrite a different plugin at ' + target);
}
cpSync(source, target, { recursive: true });
for (const file of ['app.js', 'styles.css']) {
  copyFileSync(new URL('../plugins/session-tags/ui/' + file, import.meta.url),
    join(target, 'sidecars', 'tag-manager', 'ui', file));
}
console.log('Installed SessionTag at ' + target);
