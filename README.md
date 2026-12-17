# SessionTag

**English** · [简体中文](README.zh-CN.md)

Find a conversation by what you were doing, even when you forget its title. SessionTag adds colored tags, searchable notes, and project views to **Codex** and **Antigravity (Gemini)** on macOS.

Tag a conversation with `Feature` and `Review`, leave a note about the next step, then select both tags to pick up where you left off. Each app keeps its own library.

![Codex panel with two expanded projects, colored tags, and a note about offline maps](docs/images/codex-projects.png)

*Codex, grouped by project. Both screenshots use fictional data in the actual panels. The interface is currently in Simplified Chinese.*

[Codex setup](#codex) · [Antigravity setup](#antigravity) · [How to use it](#using-sessiontag) · [Privacy and backups](#privacy-and-backups)

## Install

Download and extract the repository ZIP or clone the repository. Open Terminal in the folder containing `package.json`. Use **macOS and Node.js 22.15+ with npm**. There are no npm dependencies to install. Choose either integration or use both.

### Codex

You need the `codex` CLI with `app-server` support. Check with `codex app-server --help`. To open the local browser panel immediately, run

```sh
npm run codex
```

To open it from a conversation, use a CLI that supports `codex plugin marketplace add` and `codex plugin add`. Install the bundled marketplace and skill once.

```sh
npm run install:codex
```

Start a new Codex session and ask **“Open SessionTag”**. Keep the checkout in place because the marketplace points to it. The skill launches the browser panel. The desktop sidebar requires a separate launch.

<details>
<summary>Optional desktop sidebar and quick tagging</summary>

This integration expects Codex inside `/Applications/ChatGPT.app`. Quit the app completely, then run

```sh
npm run codex:desktop
```

Keep the terminal open. The launcher uses a private debugging pipe to add a SessionTag entry, a tag button, and up to three colored dots per tagged sidebar row. If the app was already running, the command only brings it forward. Quit and launch normally to return to the standard interface.

For a reusable launcher, `node desktop/install.mjs` prints the path of a separate launcher named `ChatGPT.app` inside the SessionTag data directory. It uses the installed app’s icon and points to this checkout. It leaves the original application in place.

**Optional Dock change** — `python3 desktop/dock.py` backs up the pinned ChatGPT entry, switches it to that launcher, and restarts the Dock. Run `python3 desktop/dock.py --restore` **before** removing the launcher, its backup, or this checkout. Skip both Dock commands to keep the current shortcut.

</details>

### Antigravity

Use Antigravity with plugin and Sidecar support. This integration needs the local conversation service and UI token supplied by the host.

```sh
npm run install:agy
```

Enable **SessionTag** in Antigravity’s plugins and reload the app. Open the right-hand **SessionTag** panel or ask **“Open SessionTag”**. The installer copies the plugin into `~/.gemini/config/plugins/agy-session-tags/`.

If Antigravity already exposes a local debugging endpoint, the plugin also tries to add a sidebar dashboard, colored dots, a conversation toolbar button, and **⋯ → 添加标签** on sidebar rows. The Sidecar works without that endpoint. Keep debugging interfaces private. Desktop hooks in both apps depend on the host UI and can break after updates.

![Antigravity tag picker with Feature and Design selected in the dark theme](docs/images/antigravity-picker.png)

*Antigravity, with the tag picker open. Select a tag again to remove it.*

## Using SessionTag

| Goal | Action |
| --- | --- |
| Label a conversation | Click **+ 标签** or an existing tag on its row. Type a new name and choose **创建** to create it. Changes apply immediately. |
| Find a specific conversation | Press `/` to search titles, notes, and tags. Select multiple tag chips to require **all** of them. Click a title to open it in the host app. |
| Leave a reminder | Choose **⋯ → 编辑备注**. The note appears below the title. |
| Group by project | Open the gear menu and turn on **按项目分组**. Search expands matching groups. Clear the search to restore your view. |
| Organize several rows | **批量选择** lets you add or remove tags and archive conversations. Select all covers expanded rows only. |
| Review your library | **管理标签** shows tag usage, lets you rename or recolor a tag, and shows how many conversations have tags. |
| Reorder tags | In **管理标签**, drag the six-dot handle or focus it and press ↑ or ↓. Each app saves its own order for filters, pickers, conversation labels, and sidebar dots. |
| Restore an archive | Enable **筛选 → 包含已归档会话**, then choose **⋯ → 取消归档**. |

**Antigravity only** — Pin or star conversations, sync tags to the host, or prefix titles with tags. **彻底删除** permanently deletes selected archived conversations from Antigravity, including their contents, local notes, and tag links. Review the confirmation list carefully. A tag backup cannot undo deletion.

## Privacy and backups

- SessionTag has no hosted backend or analytics. It reads from the local Codex app server or Antigravity service. A title may fall back to a message preview or summary. Treat screenshots, exports, and logs as private.
- Codex listens on `127.0.0.1:47827` and requires a bearer token. Never share the launch URL or `panel.json`. The local service can keep running after you close the tab.
- Archiving changes the conversation in the host. **Antigravity native tag sync is on by default**. Turn off **同步到 Antigravity 标签** before tagging to keep tags local. Removing the last local tag may leave native tags in place. Title prefixes are off by default. **同步所有已打标的标题** explicitly rewrites tagged titles.
- Use **⚙ → 导出 JSON** before upgrading. **导入 JSON** merges a backup from the same integration by tag name and keeps existing notes. Exports include tag definitions, conversation IDs, notes, and settings. They do not contain conversation transcripts or provide cross-app sync.

| Integration | Local storage |
| --- | --- |
| Codex | `~/Library/Application Support/Codex SessionTag/tags-store.json` |
| Antigravity | `tags-store.json` in the Sidecar data directory, usually `~/.gemini/antigravity/sidecar_data/agy-session-tags/tag-manager/data/`. Fallback location is `~/.gemini/antigravity/plugin_data/agy-session-tags/`. |

## Updates and troubleshooting

- **Update** — Replace the checkout at the same path or pull changes. Rerun the matching install command and restart the host. If an old Codex panel is still running, quit that specific Node process in Activity Monitor before reopening.
- **Codex cannot find the CLI** — Run `SESSIONTAG_CODEX="/absolute/path/to/codex" npm run codex`. If the local port is busy, verify which process owns it before stopping anything.
- **Moving from a previous Codex checkout** — If `local-sessiontag` already points elsewhere, remove the previous registration with the commands below, then reinstall from this folder.
- **Antigravity shows no conversations** — Open the panel through Antigravity so the Sidecar receives its credentials. The list currently fetches up to 15 pages of 100 conversations.
- **Uninstall** — Disable or uninstall SessionTag in Antigravity. For the Codex skill, run the commands below. If you changed the Dock, restore it first. Plugin removal leaves separately stored data and host-side changes in place.

```sh
codex plugin remove session-tags@local-sessiontag
codex plugin marketplace remove local-sessiontag
```

## Development

Run `npm test` from the repository root. The tests use temporary stores and simulated conversations. See [Contributing](CONTRIBUTING.md) for the source layout and [Security](SECURITY.md) for private reporting.

Independent community project. [MIT license](LICENSE).
