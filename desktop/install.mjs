import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const app = join(homedir(), 'Library', 'Application Support', 'Codex SessionTag', 'plugins.noindex', 'session-tags', 'ChatGPT.app');
const contents = join(app, 'Contents');
const resources = join(contents, 'Resources');
const binary = join(contents, 'MacOS', 'sessiontag-codex');
const plist = join(contents, 'Info.plist');
const launcher = fileURLToPath(new URL('../plugins/session-tags/desktop/launch.mjs', import.meta.url));
const quote = (value) => "'" + value.replaceAll("'", "'\\''") + "'";

const manifest = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "https://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleExecutable</key><string>sessiontag-codex</string>
  <key>CFBundleIdentifier</key><string>local.sessiontag.codex-launcher</string>
  <key>CFBundleName</key><string>ChatGPT</string>
  <key>CFBundleDisplayName</key><string>ChatGPT</string>
  <key>CFBundleIconFile</key><string>electron.icns</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleVersion</key><string>1</string>
  <key>LSUIElement</key><true/>
</dict>
</plist>
`;
try {
  const previous = await readFile(plist, 'utf8');
  if (!previous.includes('<string>local.sessiontag.codex-launcher</string>')) {
    throw new Error('同名应用已存在，未覆盖：' + app);
  }
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}

await mkdir(join(contents, 'MacOS'), { recursive: true });
await mkdir(resources, { recursive: true });
await copyFile('/Applications/ChatGPT.app/Contents/Resources/electron.icns', join(resources, 'electron.icns'));
await writeFile(plist, manifest);
await writeFile(binary, `#!/bin/sh
umask 077
export PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"
log_dir="$HOME/Library/Application Support/Codex SessionTag"
mkdir -p "$log_dir"
if [ ! -x ${quote(process.execPath)} ] || [ ! -r ${quote(launcher)} ]; then
  exec /usr/bin/open /Applications/ChatGPT.app
fi
exec ${quote(process.execPath)} ${quote(launcher)} --detach >>"$log_dir/desktop.log" 2>&1
`, { mode: 0o755 });
console.log(app);
