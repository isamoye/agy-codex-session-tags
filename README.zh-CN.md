# SessionTag

[English](README.md) · **简体中文**

记不清会话标题时，可以按手头的事找回来。SessionTag 为 macOS 上的 **Codex** 和 **Antigravity（Gemini）** 提供彩色标签、可搜索的备注和项目分组。

例如，给会话加上 `Feature` 和 `Review`，再写一句下一步要做什么。下次同时点选这两个标签，就能找到待评审的功能。两个应用各自保存标签和备注。

![Codex 按项目展开会话，展示彩色标签和离线地图的示例备注](docs/images/codex-projects.png)

*Codex 的项目视图。两张图都用虚构数据在实际面板中渲染，插件界面目前为简体中文。*

[安装 Codex 版](#codex) · [安装 Antigravity 版](#antigravity) · [使用方法](#使用方法) · [隐私与备份](#隐私与备份)

## 安装

下载仓库 ZIP 并解压，或克隆仓库。在包含 `package.json` 的根目录打开终端。需要 **macOS、Node.js 22.15 以上版本（含 22.15）和 npm**。无需执行 `npm install`，两端可以单独安装或同时使用。

### Codex

需要支持 `app-server` 的 `codex` 命令行工具，可执行 `codex app-server --help` 检查。直接运行下面的命令即可在浏览器打开本地面板。

```sh
npm run codex
```

如果希望在会话中唤起面板，需要 CLI 支持 `codex plugin marketplace add` 和 `codex plugin add`。执行一次以下命令，注册本地插件市场并安装技能。

```sh
npm run install:codex
```

新开 Codex 会话，输入 **“打开 SessionTag”**。本地插件市场指向当前目录，请保留该目录。技能会打开浏览器面板。桌面侧栏需另行启动。

<details>
<summary>可选的桌面侧栏和快捷打标</summary>

适用于集成在 `/Applications/ChatGPT.app` 中的 Codex。完全退出应用后运行以下命令。

```sh
npm run codex:desktop
```

保持终端开启。启动器通过私有调试管道挂载 SessionTag 侧栏入口、会话打标按钮和每行最多三个标签色点。若应用已在运行，该命令只会把窗口切到前台。退出后正常启动即可恢复原界面。

如需独立启动器，运行 `node desktop/install.mjs`。它会在 SessionTag 数据目录中创建一个同名的 `ChatGPT.app` 启动器，使用原应用图标，指向当前仓库并输出路径。原应用保留在原位。

**可选的 Dock 修改** — `python3 desktop/dock.py` 会备份 Dock 中固定的 ChatGPT 入口，将其切换到启动器并重启 Dock。删除启动器、备份或仓库之前，务必先运行 `python3 desktop/dock.py --restore`。要保留原快捷方式，跳过这两条 Dock 命令即可。

</details>

### Antigravity

需要支持插件和 Sidecar 的 Antigravity。插件使用宿主提供的本地会话服务和面板访问令牌。

```sh
npm run install:agy
```

在 Antigravity 插件页启用 **SessionTag**，重新加载应用。打开右侧 **SessionTag** 面板，或输入 **“打开 SessionTag”**。安装目录为 `~/.gemini/config/plugins/agy-session-tags/`。

如果 Antigravity 已开启本机调试接口，插件还会尝试挂载侧栏管理页、标签色点、会话工具栏按钮和侧栏会话的 **⋯ → 添加标签** 菜单。调试接口关闭时仍可使用右侧面板。请勿将调试接口对外开放。两端的桌面入口都依赖宿主界面，应用升级后可能需要重新适配。

![Antigravity 深色面板中已选 Feature 和 Design 两个标签](docs/images/antigravity-picker.png)

*Antigravity 的标签选择器。再次点击已选标签即可移除。*

## 使用方法

| 目标 | 操作 |
| --- | --- |
| 打标 | 点击会话行的 **+ 标签** 或已有标签。输入新名称后选择 **创建**，操作立即生效。 |
| 查找会话 | 按 `/` 搜索标题、备注或标签。多选标签时，只显示**同时拥有全部所选标签**的会话。点击标题可回到宿主应用中的会话。 |
| 记录下一步 | 点击 **⋯ → 编辑备注**，保存后可在会话标题下看到备注。 |
| 按项目分组 | 点击齿轮，开启 **按项目分组**。搜索会展开命中的项目，清空搜索后恢复原来的展开状态。 |
| 批量整理 | 点 **批量选择**，可添加或移除标签、归档会话。全选只覆盖已展开的会话。 |
| 管理标签 | 点 **管理标签** 查看打标进度与各标签的会话数，修改名称或颜色。 |
| 标签排序 | 在 **管理标签** 中拖动标签左侧的六点手柄，也可聚焦手柄后按 ↑ 或 ↓。松手自动保存，筛选栏、标签选择器、会话标签和侧栏圆点按相同顺序展示。两端各自保存顺序。 |
| 恢复归档 | 勾选 **筛选 → 包含已归档会话**，再点 **⋯ → 取消归档**。 |

**Antigravity 专属功能**包括置顶、星标、原生标签同步和标题前缀。**彻底删除** 会永久删除选中的已归档会话，包括会话内容、本地备注和标签关联。请仔细核对确认列表，标签备份无法恢复被删除的会话。

## 隐私与备份

- SessionTag 没有自建云端服务或统计上报。会话数据来自本地 Codex App Server 或 Antigravity 服务。缺少标题时会使用消息预览或摘要，请勿直接公开个人截图、导出文件或日志。
- Codex 面板监听 `127.0.0.1:47827`，通过令牌鉴权。请勿分享启动链接或 `panel.json`。关闭标签页后，本地服务可能仍在后台运行。
- 归档会改变宿主中的会话状态。**Antigravity 默认开启原生标签同步**。如果只想保存在本地，请在首次打标前关闭 **同步到 Antigravity 标签**。移除最后一个本地标签后，原生标签可能仍保留。标题前缀默认关闭，手动点击 **同步所有已打标的标题** 会改写已打标会话的标题。
- 升级前可用 **⚙ → 导出 JSON** 备份。**导入 JSON** 会按名称合并同一端的标签，保留已有备注。备份包含标签、会话 ID、备注和设置，不含会话正文。两端的备份不能互相导入。

| 版本 | 本地数据位置 |
| --- | --- |
| Codex | `~/Library/Application Support/Codex SessionTag/tags-store.json` |
| Antigravity | Sidecar 数据目录下的 `tags-store.json`，通常在 `~/.gemini/antigravity/sidecar_data/agy-session-tags/tag-manager/data/`。备用目录为 `~/.gemini/antigravity/plugin_data/agy-session-tags/`。 |

## 更新与常见问题

- **更新** — 在原路径替换仓库文件或拉取更新，重新运行对应安装命令并重启宿主。若 Codex 面板仍是旧版，请在活动监视器中确认并退出对应的 Node 进程，再重新打开。
- **找不到 Codex CLI** — 运行 `SESSIONTAG_CODEX="/实际路径/codex" npm run codex`。若端口被占用，先确认占用进程的身份再处理。
- **从旧版 Codex 仓库迁移** — 如果 `local-sessiontag` 已指向其他目录，用下方命令移除旧注册，再从新目录安装。
- **Antigravity 会话列表为空** — 请从 Antigravity 内打开面板，以便 Sidecar 获得访问凭证。当前列表最多读取 15 页，每页 100 条。
- **卸载** — 在 Antigravity 插件页禁用或卸载 SessionTag。移除 Codex 技能可执行下方命令。若修改过 Dock，先还原入口。卸载插件不会清除单独保存的数据，也不会撤销已写入宿主的修改。

```sh
codex plugin remove session-tags@local-sessiontag
codex plugin marketplace remove local-sessiontag
```

## 参与开发

在仓库根目录执行 `npm test`。测试使用临时数据目录和模拟会话。目录结构见[贡献指南](CONTRIBUTING.md)，安全问题请按[安全说明](SECURITY.md)私下报告。

独立社区项目，采用 [MIT 许可证](LICENSE)。
