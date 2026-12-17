# Security

Use the repository's **Security → Report a vulnerability** option if available. Otherwise, ask the maintainer for a private reporting channel without posting technical details publicly. Include the affected integration, version or commit, expected behavior, impact, and a minimal reproduction with invented data.

Never attach a launch URL, Sidecar token, real conversation, exported tag store, unredacted logs, or a complete desktop screenshot. A conversation title can contain a message preview.

## Trust boundaries

- The Codex panel uses a loopback listener and a per-process bearer token. The optional sidebar uses a private debugging pipe. Keep the checkout and local data directory writable only by trusted users.
- Antigravity supplies the Sidecar token and local service credentials. The optional desktop integration can connect to an existing local debugging endpoint. Leave debugging disabled if you only need the Sidecar.
- Archiving, native tag updates, title changes, and permanent deletion can modify the host's own data. A SessionTag export cannot restore conversation content.
- Only install from a source you trust. Review changes to local process launchers, desktop bridges, and file writes before running them.
