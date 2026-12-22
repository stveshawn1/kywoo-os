# AGENTS.md — Kywoo

Concise guide for AI coding agents installing, testing, or extending Kywoo.

## Commands

- Install dependencies: `pnpm install`
- Run Web (`:3000`) + Server (`:3001`): `pnpm dev`
- Typecheck all 5 packages: `pnpm typecheck`
- Run unit tests: `pnpm test`
- Build all packages: `pnpm build`
- Build standalone Server + MCP bundles: `pnpm build:bundle` (produces `packages/server/dist/server-bundle.mjs` and `packages/server/dist/mcp.mjs`)
- macOS desktop dev / DMG: `pnpm dev:desktop` / `pnpm dist:mac`

## Package map

- `packages/shared/` — Domain types (`@kywoo/shared`). Build this first after type changes.
- `packages/server/` — Express API, SQLite + FTS5 (`src/storage/`), context capture & sync (`src/context/`, `src/api/context-*.ts`), persona & memory (`src/persona/`), insight heartbeat (`src/insight/`, `src/dejavu/`), Claude Agent SDK client (`src/llm/sdk-client.ts`), cross-platform paths (`src/paths.ts`), MCP server (`src/mcp.ts`).
- `packages/web/` — Next.js 16 app (`app/page.tsx`, `components/card-feed/`, `components/settings/`, `components/observability/`, `lib/card-api.ts`). Static export goes to `packages/web/out/`.
- `packages/desktop/` — Electron 33 macOS wrapper + Swift context daemon (`tools/kywoo-context/`).
- `packages/cli/` — Commander CLI (`kywoo`).

## Auth & configuration

- Copy `.env.example` to `.env`.
- `KYWOO_AUTH_MODE=auto` (default): uses `ANTHROPIC_API_KEY` if set, otherwise falls back to Claude Code CLI OAuth.
- `KYWOO_AUTH_MODE=oauth`: ignores `ANTHROPIC_API_KEY` and always uses `claude auth login` subscription OAuth.
- Override storage location with `KYWOO_DATA_DIR`.

## Boundaries & constraints

- Never commit `.env`, `.mcp.json`, SQLite `.db` files, or personal session transcripts.
- Never broaden CORS back to wildcard `*` or remove canonical path checks in `packages/server/src/paths.ts`.
- Never use `require()` inside ESM modules under `packages/server/` (breaks `node dist/index.js`).
- Keep macOS-only code inside `packages/desktop/`.
- Run `pnpm typecheck && pnpm test` before finishing any change.
- Never push feature work directly to `main`; branch from `main` using `dev-<topic>` (or `feat/<topic>` / `fix/<topic>`) and open a PR into `main`.
