# Contributing to Kywoo

## Branching, PR, and Release Workflow

`main` is the protected release branch. Do not push feature work directly to `main`.

1. **Branch from `main`**:
   - Personal / agent workstreams: `dev-<topic>` (e.g. `dev-wallpaper-picker`, `dev-mcp-filters`)
   - Open-source contributor PRs: `feat/<topic>`, `fix/<topic>`, or `docs/<topic>`
2. **Verify locally before opening a PR**:
   ```bash
   pnpm typecheck
   pnpm test
   pnpm build
   ```
3. **Merge via Pull Request**:
   - The `verify` GitHub Actions CI check must be green.
   - Use **Squash and merge** into `main`, then delete the merged branch.
4. **Desktop & package releases**:
   - Push a semantic version tag (`v0.2.1`) to trigger `.github/workflows/release-desktop.yml` (macOS arm64 + x64 DMGs) and auto-categorized release notes via `.github/release.yml`.

## Guidelines

- Keep all 5 workspace packages passing `pnpm typecheck` with zero TypeScript errors.
- Add unit tests in `packages/server/src/__tests__/` for storage, path handling, and API route security.
- Never commit `.env`, `.mcp.json`, SQLite files, personal transcripts, or hardcoded local paths.
- Keep macOS-only code inside `packages/desktop/` so `server`, `web`, `shared`, and `cli` remain cross-platform.
