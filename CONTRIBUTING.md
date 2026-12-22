# Contributing to Kywoo

## Development Workflow

```bash
pnpm install
pnpm typecheck
pnpm test
pnpm dev
```

## Guidelines

- Keep all workspace packages passing `pnpm typecheck` with zero TypeScript errors.
- Add unit tests in `packages/server/src/__tests__/` for storage, path handling, and API route security.
- Never commit `.env`, `.mcp.json`, SQLite files, personal transcripts, or hardcoded local paths.
- Keep desktop macOS-specific code isolated inside `packages/desktop/` so `server`, `web`, `shared`, and `cli` remain cross-platform.
