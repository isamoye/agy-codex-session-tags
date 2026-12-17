# Contributing to SessionTag

Start with Node.js 22.15 or later and npm. Run `npm test` at the repository root. The test suite uses the Node.js test runner and has no package dependencies.

## Where changes belong

| Path | Role |
| --- | --- |
| `plugins/session-tags/ui/app.js` and `styles.css` | Shared panel behavior and styles. They live inside the Codex package so the marketplace can install it directly from a checkout. |
| `plugins/session-tags/` | Codex skill, browser entry point, local server, app-server client, and desktop bridge. |
| `plugins/agy-session-tags/` | Antigravity manifest, skill, Sidecar, host-specific template, and desktop bridge. |
| `scripts/install-agy.mjs` | Copies the Sidecar and shared panel files into the local plugin directory. Rerun after editing shared files. |
| `.agents/plugins/marketplace.json` | Codex marketplace registration. |
| `desktop/` | Optional macOS launcher and Dock helper. |
| `tests/` | Store, API, title sync, and desktop pipe checks. |

## Before opening a pull request

- Describe the user-visible change, the affected app, and what you verified. Mention the host and Node versions for integration issues.
- Keep each plugin installable on its own. After changing the shared panel, check both hosts, including a narrow Sidecar and a wide browser view.
- Preserve existing data paths and verify import compatibility when changing a store. Use disposable data for archive, deletion, and title-sync checks.
- Update both READMEs for changes to setup, permissions, or behavior. Use fictional titles, tags, notes, and project names for screenshots. Never submit real conversation data, auth tokens, or local configuration.
- Report vulnerabilities using the [security policy](SECURITY.md).
