# Changelog

All notable milestones in Kywoo's development.

## [0.2.0] - 2026-12-22

### Added
- v2 Context Redesign: lightweight JSONL context capture & summarizer, Insight Card Feed (`pattern`, `risk`, `nudge`, `win`) with immersive follow-up chat, Persona/Soul/Memory studio, and Dejavu observability panel.
- Isolated Claude Agent SDK runtime (`claude-runtime.ts`) preventing internal calls from polluting user coding sessions.
- Cross-platform storage resolver (`packages/server/src/paths.ts`), automated unit tests, `AGENTS.md`, `CLAUDE.md`, `llms.txt`, dual-theme SVG architecture diagrams, and Dependabot/CI workflows.

### Fixed & Hardened
- Fixed `/api/image` path traversal vulnerability using canonical `path.resolve()` and image extension allowlists.
- Restricted local API CORS to localhost / `127.0.0.1` / Electron `file://` origins.
- Fixed ESM `require('child_process')` runtime crash in `sdk-client.ts` and `screenRecording` TypeScript mismatch in `packages/desktop/src/main/permissions.ts`.
- Unified `KYWOO_AUTH_MODE=auto|oauth` so both `ANTHROPIC_API_KEY` and Claude CLI OAuth work cleanly.
- Removed destructive port-3001 `kill -9` calls during dev and Electron startup.

## [0.1.0] - 2026-04-14

### Added
- Monorepo architecture (`@kywoo/shared`, `@kywoo/server`, `@kywoo/web`, `@kywoo/desktop`, `@kywoo/cli`).
- Local SQLite + FTS5 document store, Markdown shadow files, stdio MCP server, Feed/Contracts engine, Claude Agent SDK integration, and macOS Electron + Swift context daemon packaging.

## [0.0.1] - 2026-01-16

### Added
- Initial local-first AI context & annotated reading prototype.
