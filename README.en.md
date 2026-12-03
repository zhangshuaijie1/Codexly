<p align="center">
  <img src="./apps/web/public/brand/codexly-mark.svg" alt="Codexly" width="88" />
</p>

<h1 align="center">Codexly (v0.55.1 Custom Edition)</h1>

<p align="center">A local AI coding Web workspace and Windows portable build based on <a href="https://github.com/BryanHoo/Codexly">BryanHoo/Codexly v0.54.0</a> (with <code>v0.55.1</code> diff &amp; security fixes).</p>

<p align="center">
  <a href="https://github.com/zhangshuaijie1/Codexly/releases">Releases</a> ·
  <a href="#custom-enhancements">Custom Enhancements</a> ·
  <a href="#quick-start">Quick Start</a> ·
  <a href="./docs/README.md">Documentation</a> ·
  <a href="./README.md">简体中文</a>
</p>

Codexly brings multi-agent AI conversations, coding tasks, project files, diffs, and Git workflows into one local Web workspace. Work from your desktop browser, or monitor progress, approve tools, and continue tasks from a phone or tablet on the same trusted LAN.

Built on top of upstream `v0.54.0`'s **ACP v1 unified runtime**, this fork preserves and enhances key custom workflows alongside an embedded **Node 24 + npm** Windows portable packager.

![Codexly workspace showing projects, the task composer, and project files](docs/images/codexly-preview.png)

## Custom Enhancements

Beyond upstream `v0.54.0` (plus `v0.55.1` native patch, large-diff optimization, and WebSocket/static dependency security fixes), `v0.55.1` includes:

| Feature                                | Description                                                                                                                                                                                                                                                                                                                              | Key Files                                                                                                                                                                                                        |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Orchestrator + Sub-agent Execution** | Toggle Orchestrator / Review collaboration directly from the composer with independent engine, model, and reasoning selection, auto-execute/verify options, a Stop control, an idle watchdog, anti-full-disk-scan prompt guards, and automatic native session cleanup after subtask completion                                             | [`composer-collaboration-controls.tsx`](./apps/web/src/features/workbench/components/composer-collaboration-controls.tsx) · [`task-collaboration-service.ts`](./packages/server/src/task-collaboration-service.ts) |
| **Antigravity-Style Chat Tables**      | Renders Markdown tables as rounded grid cards with a top-right menu for **Copy as Markdown** (preserving inline code, links, and alignments) and **Maximize Width / Restore Width**                                                                                                                                                       | [`message-table.tsx`](./apps/web/src/shared/components/agent/message-table.tsx) · [`globals.css`](./apps/web/src/shared/styles/globals.css)                                                                      |
| **Web Chat Push + `@` Mentions**       | Companion Chrome / Edge extension to push **ChatGPT / Gemini / DeepSeek** conversations into Codexly and reference them via `@` in the composer                                                                                                                                                                                          | [`extension/`](./extension) · [`external-chat-routes.ts`](./packages/server/src/routes/external-chat-routes.ts)                                                                                                  |
| **Integrated Extension Center**        | Restored lazy-loaded Extension Center in the sidebar (keeping initial Web bundle budgets intact) to manage Skills, official plugins, and MCP across **Codex / Claude / Antigravity**                                                                                                                                                     | [`skills-market/`](./apps/web/src/features/skills-market) · [`extension-center.tsx`](./packages/ui/src/core/extension-center.tsx)                                                                                |
| **Project Todo Checklist**             | Manage per-project todo items and attachments in the inspector and bring them directly into tasks                                                                                                                                                                                                                                        | [`workbench-inspector.tsx`](./apps/web/src/features/workbench/components/workbench-inspector.tsx)                                                                                                                |
| **Node 24 Windows Portable Packager**  | Packages a self-contained portable directory and `.zip` with embedded Node 24 + npm, start/silent/stop launchers, and `extension/`; runtime data stays isolated under `data/.codexly` and is preserved across rebuilds                                                                                                                   | [`tools/pack-portable.mjs`](./tools/pack-portable.mjs)                                                                                                                                                           |
| **Multi-Engine & Security Hardening**  | Migrates legacy `v0.53` records, filters unloadable desktop URI sessions, fixes portable config & gateway issues, applies `ws@8.23.0` / `glob@14.0.6` security fixes, and checks updates against this fork's GitHub Releases                                                                                                             | [`provider-acp`](./packages/provider-acp/src) · [`src/app-update-github.ts`](./src/app-update-github.ts)                                                                                                         |

## Core Capabilities (from v0.54.0 ACP v1)

- **Unified ACP v1 agents**: connect **Codex**, **Claude**, **Google Antigravity** (`agy acp`), OpenCode, Gemini CLI, and local ACP Registry agents with separate default and per-session settings.
- **Live execution & queueing**: stream replies, thinking, commands, tool calls, diffs, and subagent details; queue follow-ups persistently, fork from completed turns, or continue a conversation with another agent.
- **Workspace files & Git**: up to 4 split panes, project file tree editing/search/diff, `@` file mentions, Git diff review, branches, worktrees, and selective commit/push.
- **Task board, schedules & LAN access**: Kanban board, ACP scheduled tasks, and `--lan` mobile browser access with passphrase protection.

## Quick Start

### Prerequisites

- **Node.js >= 24.0.0**
- **pnpm >= 11.0.0** (for building from source)
- Local CLI authentication for the agents you use (Codex CLI / Claude Code / `agy` CLI).

### 1. Build and Run from Source

```bash
git clone https://github.com/zhangshuaijie1/Codexly.git
cd Codexly
pnpm install
pnpm run build
node ./dist/cli.js start --port 3220
```

Open `http://127.0.0.1:3220` in your browser (set `CODEXLY_APP_DATA_DIR` to isolate storage). Add `--lan` to expose the workbench on your trusted local network.

### 2. Build the Windows Portable Package

After `pnpm run build`, run:

```bash
node tools/pack-portable.mjs
```

This creates `Codexly-v0.55.1-Portable` and `Codexly-v0.55.1-Portable.zip` in the parent directory (supports `--out <dir>` and `--no-zip`), preserving any existing `data/` folder:

- `启动 Codexly v0.55.1.bat`: start Web server on port `3220` and open browser;
- `后台启动 Codexly v0.55.1 (无黑框).vbs`: silent background launch;
- `停止 Codexly v0.55.1.bat`: stop the portable server process.

> **Security note**: Do not upload a portable archive that already contains a live `data/.codexly` folder to a public repository or file share.

### 3. Load the Web Chat Sync Browser Extension

1. Open `chrome://extensions` or `edge://extensions` and enable **Developer mode**.
2. Click **Load unpacked** and select [`extension/`](./extension).
3. On ChatGPT / Gemini / DeepSeek pages, verify the Codexly URL (`http://127.0.0.1:3220` by default) in the popup, push the conversation, and type `@` inside Codexly to reference it.

## Development & Verification

```bash
pnpm run typecheck
pnpm run lint
pnpm run lint:architecture
pnpm run test
pnpm run bundle:check
```

## Documentation & Credits

- Upstream project: [BryanHoo/Codexly](https://github.com/BryanHoo/Codexly)
- Docs: [docs/README.md](./docs/README.md) · [Getting started](./docs/getting-started.en.md) · [Workspace guide](./docs/usage.en.md) · [Web guide](./docs/web.en.md)
- [Changelog](./CHANGELOG.md) · [Security](./SECURITY.md) · [Contributing](./CONTRIBUTING.md)

## License

[MIT](LICENSE)
