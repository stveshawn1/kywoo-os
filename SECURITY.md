# Security Policy

## Local-First Security Model

- Kywoo binds to `localhost` by default and restricts CORS to local origins (`localhost`, `127.0.0.1`, Electron `file://`, or `KYWOO_CORS_ORIGIN`).
- Local image serving (`/api/image`) resolves canonical paths and enforces strict directory containment + image extension allowlists.
- API keys are loaded solely from local `.env` or environment variables and are never written into SQLite or logs.

## Reporting a Vulnerability

Please report security vulnerabilities privately via GitHub Security Advisories before opening a public issue.
