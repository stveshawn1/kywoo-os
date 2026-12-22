<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/hero-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/hero-light.svg">
    <img alt="Kywoo — Local-first Context OS and proactive insight feed" src="docs/assets/hero-light.svg" width="100%">
  </picture>

  <p>
    <a href="https://github.com/stveshawn1/kywoo-os/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/stveshawn1/kywoo-os/ci.yml?branch=main&style=flat-square&label=CI" alt="CI"></a>
    <img src="https://img.shields.io/badge/node-20%2B-339933?style=flat-square" alt="Node 20+">
    <img src="https://img.shields.io/badge/pnpm-12-f69220?style=flat-square" alt="pnpm">
    <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue?style=flat-square" alt="MIT License"></a>
  </p>

  <p>
    <a href="#let-your-ai-agent-install-it">Agent Setup</a> ·
    <a href="#product-tour">Screenshots</a> ·
    <a href="#architecture">Architecture</a> ·
    <a href="#quick-start">Quick Start</a> ·
    <a href="AGENTS.md">AGENTS.md</a> ·
    <a href="README_ZH.md">简体中文</a>
  </p>
</div>

Coding agents lose track of what you decided yesterday. Your notes sit in one app, Claude Code transcripts sit buried in `~/.claude`, and every new session starts by re-explaining your own project from scratch.

Kywoo keeps that context in one local SQLite database on your machine. It ingests coding-agent sessions and quick thoughts, distills long-term memory and recurring patterns into short insight cards, and serves your history back to Claude Code, Codex, or Cursor over a local stdio MCP server. No cloud account or remote backend is required.

## Let your AI agent install it

This repository includes [`AGENTS.md`](AGENTS.md), [`CLAUDE.md`](CLAUDE.md), [`llms.txt`](llms.txt), and a drop-in Agent Skill at [`skills/kywoo/SKILL.md`](skills/kywoo/SKILL.md). Paste this directly into Claude Code, Codex, Antigravity, or Cursor:

```text
Read AGENTS.md and skills/kywoo/SKILL.md in https://github.com/stveshawn1/kywoo-os.
Clone the repo, install dependencies with pnpm, run typecheck and tests,
start the local web + server stack, and register the bundled MCP server (packages/server/dist/mcp.mjs) in my workspace.
```

You can also copy `skills/kywoo/` into your `.agents/skills/` or `~/.claude/skills/` directory.

## Product tour

### Proactive insight card feed

Kywoo watches recent captures and surfaces four card types (`pattern`, `risk`, `nudge`, `win`) that you can like, save, dismiss, or expand into an interactive follow-up chat. Built-in local landscape wallpapers and a custom background uploader live in the sidebar header.

![Kywoo Insight Card Feed](docs/assets/screenshot-insight-feed.png)

### Context browser

Filter captured session summaries and manual thoughts across coding agents (`Claude Code`, `Codex`, `Pi`, `Manual`) by time window (`3d`, `7d`, `30d`).

![Kywoo Context Browser](docs/assets/screenshot-context-browser.png)

### Persona and structured memory (light mode)

Edit Kywoo's voice (`SOUL`), your own profile (`USER PROFILE`), and the tagged memories Kywoo extracts from your work (`pattern`, `preference`, `decision`, `blind_spot`).

![Kywoo Persona and Memory Studio](docs/assets/screenshot-persona-studio.png)

## Architecture

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/architecture-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/architecture-light.svg">
    <img alt="Kywoo System Architecture" src="docs/assets/architecture-light.svg" width="100%">
  </picture>
</p>

| Package | Role | Stack |
| :--- | :--- | :--- |
| [`packages/shared`](packages/shared) | Shared TypeScript types and ID utilities | TypeScript, `nanoid` |
| [`packages/server`](packages/server) | Local API (`:3001`), SQLite + FTS5 store, capture/summarizer, persona/insight loop, stdio MCP (`dist/mcp.mjs`) | Express 4, `better-sqlite3`, Claude Agent SDK, MCP SDK |
| [`packages/web`](packages/web) | Insight Card Feed, Context Browser, Persona Studio, custom wallpapers, Observability panel | Next.js 16, React 19, Tailwind CSS 4, Zustand |
| [`packages/desktop`](packages/desktop) | Optional macOS desktop app with embedded server, tray quick-capture, and Swift context daemon | Electron 33, `electron-vite`, Swift |
| [`packages/cli`](packages/cli) | Command-line client (`kywoo`) for config, docs, push, status, and ingestion | Commander 13, TypeScript |

## Quick start

Prerequisites: Node.js 20+, pnpm 9+ (tested with pnpm 12), and either an `ANTHROPIC_API_KEY` or an authenticated `claude` CLI login (`KYWOO_AUTH_MODE=oauth`).

```bash
git clone https://github.com/stveshawn1/kywoo-os.git
cd kywoo-os

pnpm install
cp .env.example .env
pnpm dev
```

- Web app: `http://localhost:3000`
- Local API server: `http://localhost:3001` (`GET /health`)

### Verify build, types, and tests

```bash
pnpm typecheck
pnpm test
pnpm build
```

### Connect Kywoo as an MCP server

Build the standalone stdio MCP bundle and add [`.mcp.json.example`](.mcp.json.example) to your coding workspace:

```bash
pnpm build:bundle
# Exposes 7 MCP tools: kywoo_search, kywoo_recent, kywoo_document,
# kywoo_state, kywoo_events, kywoo_list_contracts, kywoo_create_contract
```

### Optional macOS desktop app

```bash
pnpm dev:desktop   # Server + Web + Electron in dev mode
pnpm dist:mac      # Package arm64 + x64 macOS DMGs
```

## Local-first security defaults

- The local API accepts CORS requests only from `localhost`, `127.0.0.1`, Electron `file://`, or origins listed in `KYWOO_CORS_ORIGIN`.
- `/api/image` resolves canonical paths and restricts reads to allowlisted image directories and image file extensions.
- Data lives in platform-native user directories (`~/Library/Application Support/kywoo` on macOS, `$XDG_DATA_HOME/kywoo` on Linux, `%APPDATA%/kywoo` on Windows) or any custom `KYWOO_DATA_DIR`.
- Internal Claude Agent SDK calls run inside isolated working directories with `--no-session-persistence`, leaving your personal Claude Code session history untouched.

## Documentation

- [`AGENTS.md`](AGENTS.md) and [`skills/kywoo/SKILL.md`](skills/kywoo/SKILL.md)
- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)
- [`CHANGELOG.md`](CHANGELOG.md)
- [`CONTRIBUTING.md`](CONTRIBUTING.md)
- [`SECURITY.md`](SECURITY.md)

## License

[MIT](LICENSE)
