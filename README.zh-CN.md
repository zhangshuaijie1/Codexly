<p align="center">
  <img src="./apps/web/public/brand/codexly-mark.svg" alt="Codexly" width="88" />
</p>

<h1 align="center">Codexly（v0.55.1 定制增强版）</h1>

<p align="center">基于 <a href="https://github.com/BryanHoo/Codexly">BryanHoo/Codexly v0.54.0</a>（融合 <code>v0.55.1</code> 核心补丁与安全修复）的本地 AI 编程 Web 工作台与 Windows 便携增强版。</p>

<p align="center">
  <a href="https://github.com/zhangshuaijie1/Codexly/releases">查看 Releases</a> ·
  <a href="#定制增强功能">定制功能</a> ·
  <a href="#快速开始">快速开始</a> ·
  <a href="./docs/README.md">使用文档</a> ·
  <a href="./README.en.md">English</a>
</p>

Codexly 将多引擎 AI 对话、编程任务、项目文件、代码变更与 Git 工作流集中在一个本地工作台。你可以在电脑浏览器中使用，也可以通过局域网在手机、平板浏览器查看进度、审批工具与继续任务。

本项目在保留上游 `v0.54.0` 全新 **ACP v1 统一运行时** 的基础上，完整移植并强化了多项实用定制能力，同时提供内嵌 **Node 24 + npm** 的 Windows 绿色便携版一键打包方案。

![Codexly 工作台：项目列表、任务输入与项目文件面板](docs/images/codexly-preview.png)

## 定制增强功能

在原版 Codexly `v0.54.0`（及 `v0.55.1` 原生 Patch / 大图 Diff / WS 内存安全补丁）之外，本版本（`v0.55.1`）重点新增与保留以下能力：

| 模块                            | 说明                                                                                                                                                                                                      | 主要位置                                                                                                                                                                                                         |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **主模型规划 + 子模型执行**     | 支持在输入框一键开启「规划执行 / 协作复核」，独立选择子模型引擎、模型与思考深度；支持自动执行、验证、手动**停止**、超时看门狗止损、防全盘扫描约束，以及**子任务完成后自动清理原生 Codex/Claude 会话**     | [`composer-collaboration-controls.tsx`](./apps/web/src/features/workbench/components/composer-collaboration-controls.tsx) · [`task-collaboration-service.ts`](./packages/server/src/task-collaboration-service.ts) |
| **Antigravity 风格对话表格**    | 对话 Markdown 表格渲染为圆角网格卡片，右上角菜单支持一键**「复制为 Markdown」**（保留行内代码、链接与列对齐）及**「最大化宽度 / 恢复默认宽度」**                                                         | [`message-table.tsx`](./apps/web/src/shared/components/agent/message-table.tsx) · [`globals.css`](./apps/web/src/shared/styles/globals.css)                                                                      |
| **网页对话推送 + `@` 引用**     | 配套 Chrome / Edge 浏览器扩展，可将 **ChatGPT / Gemini / DeepSeek** 网页对话一键推送进 Codexly，并在输入框通过 `@` 检索引用上下文                                                                         | [`extension/`](./extension) · [`external-chat-routes.ts`](./packages/server/src/routes/external-chat-routes.ts)                                                                                                  |
| **一体化扩展中心**              | 保留并适配的左侧栏「扩展中心」（按路由懒加载，守住首屏体积），统一管理 **Codex / Claude / Antigravity** 的 Skills 市场、已安装技能、官方插件与 MCP                                                        | [`skills-market/`](./apps/web/src/features/skills-market) · [`extension-center.tsx`](./packages/ui/src/core/extension-center.tsx)                                                                                |
| **项目待办清单（Todo）**        | 支持按项目维护待办条目与附件，可在工作台直接查看、筛选并带入对话执行                                                                                                                                      | [`workbench-inspector.tsx`](./apps/web/src/features/workbench/components/workbench-inspector.tsx)                                                                                                                |
| **Node 24 Windows 便携打包**    | 一键打包绿色目录与 `.zip`：内嵌完整 Node 24 + npm、前台/无黑框/停止脚本与 `extension/`；数据完全隔离至 `data/.codexly`，二次更新不覆盖用户数据                                                            | [`tools/pack-portable.mjs`](./tools/pack-portable.mjs)                                                                                                                                                           |
| **多引擎与安全兼容加固**        | 自动迁移 `v0.53` 旧版记录、过滤无法加载的桌面端 URI 会话、修复便携版配置与网关问题；合入 `ws@8.23.0` / `glob@14.0.6` 安全修复，并将更新检查指向本仓库 Releases                                            | [`provider-acp`](./packages/provider-acp/src) · [`src/app-update-github.ts`](./src/app-update-github.ts)                                                                                                         |

## 基础核心能力（基于 v0.54.0 ACP v1）

- **统一 ACP v1 多引擎接入**：支持 **Codex**、**Claude**、**Google Antigravity**（`agy acp`）、OpenCode、Gemini CLI 等官方/Registry ACP 智能体；默认配置与单会话配置独立保存。
- **执行过程追踪与队列控制**：流式查看回复、思考、命令执行、工具调用、文件差异与子代理详情；支持持久任务队列、任务分支（Fork）以及跨智能体接续对话。
- **工作台文件与 Git 工作流**：最多 4 窗格分屏，项目树文件新建/编辑/查找替换/对比，Markdown/图片/PDF 预览，`@` 引用项目文件；内建 Git Diff 审阅、分支与 worktree 管理、选择性提交与推送。
- **任务看板、定时任务与局域网模式**：支持任务看板（Board）、ACP 定时计划任务，以及 `--lan` 局域网访问与访问口令保护。

> 说明：本仓库主要聚焦 **Web 端与 Windows 便携化运行环境**；各模型的可用性、额度与权限以你本机或自定义网关配置为准。

## 快速开始

### 环境要求

- **Node.js >= 24.0.0**
- **pnpm >= 11.0.0**（从源码构建时需要）
- 本机需按需登录/配置对应 CLI（例如 Codex CLI / Claude Code / `agy` CLI）。

### 1. 从源码构建并启动 Web 工作台

```bash
git clone https://github.com/zhangshuaijie1/Codexly.git
cd Codexly
pnpm install
pnpm run build
node ./dist/cli.js start --port 3220
```

启动后浏览器会自动打开 `http://127.0.0.1:3220`（若需隔离数据目录，可设置环境变量 `CODEXLY_APP_DATA_DIR`）。

如需同一局域网下的手机或平板访问：

```bash
node ./dist/cli.js start --port 3220 --lan
```

### 2. 一键生成 Windows 绿色便携版

完成 `pnpm run build` 后执行：

```bash
node tools/pack-portable.mjs
```

默认会在同级目录生成 `Codexly-v0.55.1-Portable` 与 `Codexly-v0.55.1-Portable.zip`（可通过 `--out <路径>` 指定输出目录，或传 `--no-zip` 跳过压缩）：

- 双击 **`启动 Codexly v0.55.1.bat`**：前台启动 Web 服务并打开 `http://127.0.0.1:3220`；
- 双击 **`后台启动 Codexly v0.55.1 (无黑框).vbs`**：静默后台运行；
- 双击 **`停止 Codexly v0.55.1.bat`**：仅停止当前便携目录下的服务进程；
- 所有对话记录与 ACP 缓存隔离保存在便携目录内的 **`data/.codexly`**，重新运行打包脚本升级程序时会自动保留现有 `data/`。

> **安全提示**：便携目录生成后若已运行过并包含 `data/`，切勿将整包直接上传至公开仓库或网盘分享，避免泄露本地对话与凭据。

### 3. 安装浏览器网页对话同步扩展

1. 打开 Chrome 或 Edge 的扩展管理页（`chrome://extensions` / `edge://extensions`），开启**开发者模式**；
2. 点击**加载已解压的扩展程序**，选择本仓库根目录的 [`extension/`](./extension) 文件夹；
3. 打开 ChatGPT / Gemini / DeepSeek 网页，在扩展弹窗确认 Codexly 服务地址（默认 `http://127.0.0.1:3220`）并推送对话，随后即可在 Codexly 输入框中输入 `@` 引用已推送的网页对话。

## 常用开发与校验命令

```bash
pnpm run typecheck          # 全仓 TypeScript 类型检查
pnpm run lint               # oxlint 静态检查
pnpm run lint:architecture  # 依赖边界与弹窗规范检查
pnpm run test               # 运行 Vitest 单元测试
pnpm run bundle:check       # Web 产物体积预算校验
```

## 文档与致谢

- 上游原版项目：[BryanHoo/Codexly](https://github.com/BryanHoo/Codexly)
- 原生文档导航：[docs/README.md](./docs/README.md) · [首次使用](./docs/getting-started.md) · [工作台使用](./docs/usage.md) · [Web 使用指南](./docs/web.md) · [常见问题](./docs/faq.md)
- [更新日志](./CHANGELOG.md) · [安全策略](./SECURITY.md) · [参与贡献](./CONTRIBUTING.md)

## 许可证

[MIT](LICENSE)
