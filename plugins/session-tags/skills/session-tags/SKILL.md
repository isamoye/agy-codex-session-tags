---
name: session-tags
description: When the user asks to open SessionTag or manage tags, notes, search, or grouping for local Codex conversations, open the SessionTag panel.
---

# SessionTag

用插件根目录下的 `launch.mjs` 打开管理面板。从本技能文件所在目录向上两级定位插件根目录，然后运行 `node <插件根目录>/launch.mjs`，给含空格的路径加引号。

如果用户想整理当前会话，且当前线程 ID 可以从 Codex 上下文确定，把该 ID 作为最后一个参数传入。用户提供 `codex://threads/…` 时，也可传入链接里的线程 ID。没有可靠 ID 时直接打开全部会话。

启动成功后告知用户管理页已在浏览器打开。打标、备注、批量整理和归档由用户在该面板操作。
