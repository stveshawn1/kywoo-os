---
name: kywoo
description: >
  Install, run, verify, and wire Kywoo (local-first Context OS, Insight Card Feed, and stdio MCP
  server) into a developer's workspace. Use when a user asks to set up Kywoo, connect Kywoo MCP
  to Claude Code / Codex / Cursor, customize wallpapers or auth mode, or run local diagnostics.
---

# Kywoo Agent Skill

## 1. Install and verify locally

```bash
git clone https://github.com/stveshawn1/kywoo-os.git
cd kywoo-os
pnpm install
cp .env.example .env
pnpm typecheck
pnpm test
pnpm build:bundle
```

Ask the user which LLM auth mode they prefer before starting:
- **API Key** (`KYWOO_AUTH_MODE=auto`, default): set `ANTHROPIC_API_KEY` in `.env`.
- **Claude Code CLI OAuth** (`KYWOO_AUTH_MODE=oauth`): reuses `claude auth login` without an API key.

## 2. Start local Web + API server

```bash
pnpm dev
```

- Web UI: `http://localhost:3000`
- Local API server: `http://localhost:3001` (`GET /health`)

## 3. Connect Kywoo MCP server to the user's coding agent

Ensure the standalone stdio bundle is built (`pnpm build:bundle`), then register `./packages/server/dist/mcp.mjs` in the user's MCP config (`.mcp.json` or agent MCP settings):

```json
{
  "mcpServers": {
    "kywoo": {
      "command": "node",
      "args": ["/absolute/path/to/kywoo-os/packages/server/dist/mcp.mjs"]
    }
  }
}
```

Available read/write MCP tools exposed by `dist/mcp.mjs`:
`kywoo_search`, `kywoo_recent`, `kywoo_document`, `kywoo_state`, `kywoo_events`, `kywoo_list_contracts`, `kywoo_create_contract`.

## 4. Safety rules

- Never commit `.env`, `.mcp.json`, SQLite `.db` files, or synced personal transcripts.
- Never push directly to `main`; create a `dev-<topic>` (or `feat/<topic>` / `fix/<topic>`) branch and open a PR.
- Keep `pnpm typecheck && pnpm test` passing after any change.
