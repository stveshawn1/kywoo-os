<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/hero-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/hero-light.svg">
    <img alt="Kywoo 开物 — 本地优先的个人上下文操作系统与主动洞察流" src="docs/assets/hero-light.svg" width="100%">
  </picture>

  <p>
    <a href="https://github.com/stveshawn1/kywoo-os/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/stveshawn1/kywoo-os/ci.yml?branch=main&style=flat-square&label=CI" alt="CI"></a>
    <img src="https://img.shields.io/badge/node-20%2B-339933?style=flat-square" alt="Node 20+">
    <img src="https://img.shields.io/badge/pnpm-12-f69220?style=flat-square" alt="pnpm">
    <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue?style=flat-square" alt="MIT License"></a>
  </p>

  <p>
    <a href="#让-ai-agent-帮你一键安装和接入">Agent 一键安装</a> ·
    <a href="#界面预览">界面预览</a> ·
    <a href="#系统架构">系统架构</a> ·
    <a href="#快速开始">快速开始</a> ·
    <a href="AGENTS.md">AGENTS.md</a> ·
    <a href="README.md">English</a>
  </p>
</div>

编码 Agent 很容易忘掉你昨天刚做过的决定。笔记散落在不同的软件里，Claude Code 对话埋在 `~/.claude` 的 JSONL 日志里，每次新开会话都要把项目背景重新讲一遍。

Kywoo 把这些上下文收敛进本机的一个 SQLite 数据库。它同步你的编码 Agent 会话和随手记录的想法，提炼出长期记忆和行为规律，以洞察卡片的形式主动提醒你，并通过本地 stdio MCP Server 把历史决策反向提供给 Claude Code、Codex 或 Cursor。所有数据留在本地，不需要注册任何云账号。

## 让 AI Agent 帮你一键安装和接入

仓库根目录自带 [`AGENTS.md`](AGENTS.md)、[`CLAUDE.md`](CLAUDE.md)、[`llms.txt`](llms.txt) 以及标准 Skill [`skills/kywoo/SKILL.md`](skills/kywoo/SKILL.md)。如果你正在用 Claude Code、Codex、Antigravity 或 Cursor，直接把下面这句话发给它就行：

```text
请阅读 https://github.com/stveshawn1/kywoo-os 的 AGENTS.md 和 skills/kywoo/SKILL.md，
帮我克隆安装依赖、跑完类型检查和测试、启动本地 Web 和服务端，并把打包好的 MCP Server（packages/server/dist/mcp.mjs）接入当前工作区。
```

也可以直接把 `skills/kywoo/` 复制进你本机的 `.agents/skills/` 或 `~/.claude/skills/` 目录。

## 界面预览

### 主动洞察卡片流

后台结合近期上下文和长期记忆生成四类卡片（`pattern`、`risk`、`nudge`、`win`），支持点赞、收藏、忽略，或直接展开卡片进入沉浸式追问。侧栏右上角内置 3 张离线风景壁纸，并支持本地上传自定义背景图。

![Kywoo 洞察卡片流](docs/assets/screenshot-insight-feed.png)

### 上下文浏览器

按来源（`Claude Code`、`Codex`、`Pi`、`Manual`）和时间窗口（`3d`、`7d`、`30d`）浏览同步进来的会话摘要和随手记录。

![Kywoo 上下文浏览器](docs/assets/screenshot-context-browser.png)

### Persona 与结构化记忆（浅色模式）

在设置面板里直接编辑 Kywoo 的风格（`SOUL`）、个人档案（`USER PROFILE`），以及系统沉淀出的结构化记忆条目（`pattern`、`preference`、`decision`、`blind_spot`）。

![Kywoo Persona 与记忆面板](docs/assets/screenshot-persona-studio.png)

## 系统架构

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/architecture-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/architecture-light.svg">
    <img alt="Kywoo 系统架构图" src="docs/assets/architecture-light.svg" width="100%">
  </picture>
</p>

| 子包 | 职责 | 技术栈 |
| :--- | :--- | :--- |
| [`packages/shared`](packages/shared) | 共享 TypeScript 类型与 ID 工具 | TypeScript, `nanoid` |
| [`packages/server`](packages/server) | 本地 API（`:3001`）、SQLite + FTS5、上下文采集摘要、Persona 与洞察引擎、stdio MCP（`dist/mcp.mjs`） | Express 4, `better-sqlite3`, Claude Agent SDK, MCP SDK |
| [`packages/web`](packages/web) | 洞察卡片流、上下文浏览器、自定义壁纸、Persona 设置与观测面板 | Next.js 16, React 19, Tailwind CSS 4, Zustand |
| [`packages/desktop`](packages/desktop) | 可选 macOS 桌面端（内嵌服务端、菜单栏快捷输入、Swift 上下文守护进程） | Electron 33, `electron-vite`, Swift |
| [`packages/cli`](packages/cli) | 命令行工具（`kywoo`），支持 `config` / `doc` / `push` / `status` / `ingest` | Commander 13, TypeScript |

## 快速开始

环境要求：Node.js 20+、pnpm 9+（已用 pnpm 12 验证），以及 `ANTHROPIC_API_KEY` 或已登录的 `claude` CLI（`KYWOO_AUTH_MODE=oauth`）。

```bash
git clone https://github.com/stveshawn1/kywoo-os.git
cd kywoo-os

pnpm install
cp .env.example .env
pnpm dev
```

- 前端界面：`http://localhost:3000`
- 本地服务端：`http://localhost:3001`（健康检查 `GET /health`）

### 类型检查、测试与构建

```bash
pnpm typecheck
pnpm test
pnpm build
```

### 作为 MCP Server 接入编码工具

```bash
pnpm build:bundle
# 打包产物 ./packages/server/dist/mcp.mjs，暴露 7 个 MCP 工具：
# kywoo_search, kywoo_recent, kywoo_document, kywoo_state,
# kywoo_events, kywoo_list_contracts, kywoo_create_contract
```

### 打包 macOS 桌面端（可选）

```bash
pnpm dev:desktop   # 开发模式（Server + Web + Electron）
pnpm dist:mac      # 打包 arm64 + x64 DMG
```

## 开源协议

基于 [MIT License](LICENSE) 开源。
