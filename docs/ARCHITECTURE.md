# Kywoo Architecture

## 1. Local-First Data Flow

1. **Context Capture (`packages/server/src/context/`)**:
   - Reads coding-agent JSONL transcripts (`jsonl-reader.ts`), extracts user/assistant turns and image attachments, and summarizes them into lightweight `context_captures` rows (`summarizer.ts`, `capture.ts`).
2. **Persona & Memory (`packages/server/src/persona/`)**:
   - Maintains editable persona documents (`SOUL`, `USER`, `SYSTEM`) and structured long-term memories (`memory.ts`) that calibrate insight tone and relevance.
3. **Insight & Heartbeat Engine (`packages/server/src/insight/`, `packages/server/src/dejavu/`)**:
   - Periodically evaluates recent captures + memories to generate proactive insight cards (`nudge`, `pattern`, `risk`, `win`), tracks interactions (`dismiss`, `save`, `chat`), and logs token/cost telemetry in `dejavu/stats.ts`.
4. **Feed, Contracts & Agent Orchestration (`packages/server/src/feed/`, `packages/server/src/agents/`, `packages/server/src/contracts/`)**:
   - Supports event feeds, stigmergy evaluation, background agent polling, and contract-driven automation.
5. **MCP Surface (`packages/server/src/mcp.ts`)**:
   - Exposes read-only full-text search (SQLite FTS5) and context queries over stdio MCP so external coding agents can pull Kywoo context without re-briefing.

## 2. Storage Layout

By default, all runtime state lives under a single cross-platform directory resolved by `packages/server/src/paths.ts`:
- macOS: `~/Library/Application Support/kywoo` (automatically detects legacy `@kywoo/desktop` if present)
- Linux: `$XDG_DATA_HOME/kywoo` (or `~/.local/share/kywoo`)
- Windows: `%APPDATA%/kywoo`
- Override anywhere via `KYWOO_DATA_DIR`, `KYWOO_NOTES_DIR`, `KYWOO_IMAGES_DIR`.
