---
name: session-tags
description: >-
  Open the SessionTag sidecar panel or help the user manage Antigravity
  conversation tags, search tagged conversations, and organize sessions.
  Use when the user asks to open the tag manager panel, tag/untag conversations,
  or filter/list conversations by tag.
---

# SessionTag 管理助手

SessionTag 通过右侧 Sidecar 面板管理 Antigravity 会话的标签。

## 打开可视化管理面板

当用户想打开、查看或配置 SessionTag 面板时，在回复中直接输出以下可点击的 Sidecar 面板入口链接：

```markdown
[SessionTag](sidecar://agy-session-tags/tag-manager/)
```

> 仅在插件已启用且运行中时输出该入口，每次回复只输出一次即可。

## 本地数据位置

标签与会话绑定关系持久化在本地插件数据目录（`~/.gemini/antigravity/sidecar_data/agy-session-tags/tag-manager/data/tags-store.json` 或 `~/.gemini/antigravity/plugin_data/agy-session-tags/tags-store.json`）。

如果用户希望在对话里直接快速列出或调整原生会话属性（置顶、星标、归档、标题等），可结合 Antigravity 的 `ConversationService` 完成，并引导用户在右侧面板 `[SessionTag](sidecar://agy-session-tags/tag-manager/)` 中进行可视化筛选与一键跳转。
