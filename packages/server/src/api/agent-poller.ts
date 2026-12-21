/**
 * Unified Agent Session Poller.
 *
 * Polls known agent session directories (Claude Code, Pi, Codex) for new/updated
 * JSONL files via mtime comparison. When a change is detected, dispatches to the
 * corresponding sync handler.
 *
 * Design:
 * - Single setInterval loop, configurable interval (default 10s)
 * - Per-agent enable/disable via API
 * - In-memory mtime cache (Map<filePath, mtimeMs>) — no DB needed
 * - Skips sessions spawned by Kywoo (tracked via spawned session IDs)
 */

import { readdirSync, statSync, existsSync, readFileSync } from 'fs'
import { join } from 'path'
import type { Request, Response } from 'express'
import { getDatabase } from '../storage/sessions.js'

// ── Types ──────────────────────────────────────────────────

interface AgentPollerConfig {
  kind: string
  label: string
  sessionDir: string
  /** Glob-like filter for session subdirectories (e.g., project-encoded dirs) */
  recursive: boolean
  /** The sync API path to POST to */
  syncEndpoint: string
  /** Key in the POST body for the JSONL path */
  bodyKey: string
  enabled: boolean
}

interface PollerState {
  running: boolean
  intervalMs: number
  agents: Record<string, { enabled: boolean; lastPollAt: string | null; filesTracked: number }>
}

// ── Spawned session tracking (persisted to DB) ─────────────

const spawnedSessionCache = new Set<string>()

function ensureSpawnedTable(): void {
  const db = getDatabase()
  db.exec(`
    CREATE TABLE IF NOT EXISTS poller_spawned_sessions (
      session_id TEXT PRIMARY KEY,
      created_at TEXT NOT NULL
    )
  `)
}

function loadSpawnedSessions(): void {
  ensureSpawnedTable()
  const db = getDatabase()
  const rows = db.prepare('SELECT session_id FROM poller_spawned_sessions').all() as { session_id: string }[]
  for (const row of rows) {
    spawnedSessionCache.add(row.session_id)
  }
  if (rows.length > 0) {
    console.log(`[poller] Loaded ${rows.length} spawned session IDs from DB`)
  }
}

/** Called by agent adapters to register a Kywoo-spawned session file */
export function markSessionAsSpawned(jsonlPath: string): void {
  spawnedSessionCache.add(jsonlPath)
}

/** Called by agent adapters to register by session ID — persisted to DB */
export function markSessionIdAsSpawned(sessionId: string): void {
  spawnedSessionCache.add(`session:${sessionId}`)
  try {
    ensureSpawnedTable()
    const db = getDatabase()
    db.prepare(`
      INSERT OR IGNORE INTO poller_spawned_sessions (session_id, created_at)
      VALUES (?, ?)
    `).run(sessionId, new Date().toISOString())
  } catch { /* DB might not be ready */ }
}

function isSpawnedSession(jsonlPath: string, sessionId?: string): boolean {
  if (spawnedSessionCache.has(jsonlPath)) return true
  if (sessionId && spawnedSessionCache.has(`session:${sessionId}`)) return true
  return false
}

// ── Default agent configs ──────────────────────────────────

const HOME = process.env.HOME || ''

function getDefaultAgents(): AgentPollerConfig[] {
  return [
    {
      kind: 'claude_code',
      label: 'Claude Code',
      sessionDir: join(HOME, '.claude', 'projects'),
      recursive: true,
      syncEndpoint: '/api/ingest/context-sync',
      bodyKey: 'jsonlPath',
      enabled: false,
    },
    {
      kind: 'pi',
      label: 'Pi',
      sessionDir: join(HOME, '.pi', 'agent', 'sessions'),
      recursive: true,
      syncEndpoint: '/api/ingest/pi-sync',
      bodyKey: 'jsonlPath',
      enabled: false,
    },
  ]
}

// ── Poller core ────────────────────────────────────────────

let pollInterval: ReturnType<typeof setInterval> | null = null
let pollIntervalMs = 10_000
let syncMaxAgeDays = 7
let agents: AgentPollerConfig[] = getDefaultAgents()
const mtimeCache = new Map<string, number>()
const lastPollAt = new Map<string, string>()
const filesTracked = new Map<string, number>()

/** Internal server base URL for dispatching sync calls */
let serverBaseUrl = 'http://localhost:3001'

export function setPollerServerUrl(url: string): void {
  serverBaseUrl = url
}

export function getSyncMaxAgeDays(): number {
  return syncMaxAgeDays
}

function collectJsonlFiles(dir: string, recursive: boolean): string[] {
  const files: string[] = []
  if (!existsSync(dir)) return files
  const cutoff = Date.now() - syncMaxAgeDays * 24 * 60 * 60 * 1000

  try {
    const entries = readdirSync(dir, { withFileTypes: true })
    for (const entry of entries) {
      const fullPath = join(dir, entry.name)
      if (entry.isFile() && entry.name.endsWith('.jsonl')) {
        try {
          if (statSync(fullPath).mtimeMs < cutoff) continue
        } catch { continue }
        files.push(fullPath)
      } else if (entry.isDirectory() && recursive) {
        // One level deep for project-encoded subdirs
        // Skip subagent directories — they share the parent sessionId
        // and would cause duplicate document creation
        if (entry.name === 'subagents') continue
        try {
          const subEntries = readdirSync(fullPath)
          for (const sub of subEntries) {
            if (sub.endsWith('.jsonl')) {
              const subPath = join(fullPath, sub)
              try {
                if (statSync(subPath).mtimeMs < cutoff) continue
              } catch { continue }
              files.push(subPath)
            }
          }
        } catch { /* permission denied, etc */ }
      }
    }
  } catch { /* dir not readable */ }

  return files
}

function extractSessionId(jsonlPath: string): string | undefined {
  try {
    const head = readFileSync(jsonlPath, { encoding: 'utf-8', flag: 'r' }).slice(0, 500)
    const firstLine = head.split('\n')[0]
    const parsed = JSON.parse(firstLine)
    return parsed.id || parsed.sessionId || undefined
  } catch {
    return undefined
  }
}

async function pollOnce(): Promise<void> {
  for (const agent of agents) {
    if (!agent.enabled) continue

    const jsonlFiles = collectJsonlFiles(agent.sessionDir, agent.recursive)
    let count = 0

    for (const filePath of jsonlFiles) {
      try {
        const stat = statSync(filePath)
        const mtimeMs = stat.mtimeMs
        const prevMtime = mtimeCache.get(filePath)

        if (prevMtime !== undefined && prevMtime === mtimeMs) {
          count++
          continue // No change
        }

        // Check if this is a Kywoo-spawned session
        const sessionId = extractSessionId(filePath)
        if (isSpawnedSession(filePath, sessionId)) {
          mtimeCache.set(filePath, mtimeMs)
          persistMtime(filePath, mtimeMs, agent.kind)
          count++
          continue
        }

        // mtime changed or first seen → dispatch sync
        mtimeCache.set(filePath, mtimeMs)
        persistMtime(filePath, mtimeMs, agent.kind)
        count++

        // Fire-and-forget POST to the sync endpoint
        fetch(`${serverBaseUrl}${agent.syncEndpoint}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ [agent.bodyKey]: filePath }),
        }).catch(() => { /* silent — server might be restarting */ })
      } catch { /* stat failed, file deleted, etc */ }
    }

    filesTracked.set(agent.kind, count)
    lastPollAt.set(agent.kind, new Date().toISOString())
  }
}

function startPoller(): void {
  if (pollInterval) return
  // Run once immediately, then on interval
  pollOnce()
  pollInterval = setInterval(pollOnce, pollIntervalMs)
}

function stopPoller(): void {
  if (pollInterval) {
    clearInterval(pollInterval)
    pollInterval = null
  }
}

function isAnyEnabled(): boolean {
  return agents.some((a) => a.enabled)
}

// ── Persistence (lightweight — store in main DB) ───────────

function ensurePollerTable(): void {
  const db = getDatabase()
  db.exec(`
    CREATE TABLE IF NOT EXISTS agent_poller_config (
      kind TEXT PRIMARY KEY,
      enabled INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL
    )
  `)
}

function ensureMtimeCacheTable(): void {
  const db = getDatabase()
  db.exec(`
    CREATE TABLE IF NOT EXISTS poller_mtime_cache (
      file_path TEXT PRIMARY KEY,
      mtime_ms REAL NOT NULL,
      agent_kind TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `)
}

function loadPersistedMtimeCache(): void {
  ensureMtimeCacheTable()
  const db = getDatabase()
  const rows = db.prepare('SELECT file_path, mtime_ms FROM poller_mtime_cache').all() as { file_path: string; mtime_ms: number }[]
  for (const row of rows) {
    mtimeCache.set(row.file_path, row.mtime_ms)
  }
  if (rows.length > 0) {
    console.log(`[poller] Loaded ${rows.length} cached mtimes from DB`)
  }
}

function persistMtime(filePath: string, mtimeMs: number, agentKind: string): void {
  try {
    const db = getDatabase()
    db.prepare(`
      INSERT INTO poller_mtime_cache (file_path, mtime_ms, agent_kind, updated_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(file_path) DO UPDATE SET mtime_ms = excluded.mtime_ms, updated_at = excluded.updated_at
    `).run(filePath, mtimeMs, agentKind, new Date().toISOString())
  } catch { /* DB might not be ready */ }
}

function loadPersistedConfig(): void {
  ensurePollerTable()
  const db = getDatabase()
  const rows = db.prepare('SELECT kind, enabled FROM agent_poller_config').all() as { kind: string; enabled: number }[]
  for (const row of rows) {
    const agent = agents.find((a) => a.kind === row.kind)
    if (agent) agent.enabled = !!row.enabled
  }
}

function persistAgentEnabled(kind: string, enabled: boolean): void {
  ensurePollerTable()
  const db = getDatabase()
  db.prepare(`
    INSERT INTO agent_poller_config (kind, enabled, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(kind) DO UPDATE SET enabled = excluded.enabled, updated_at = excluded.updated_at
  `).run(kind, enabled ? 1 : 0, new Date().toISOString())
}

// ── Public init ────────────────────────────────────────────

export function initPoller(baseUrl?: string): void {
  if (baseUrl) serverBaseUrl = baseUrl
  loadPersistedConfig()
  loadPersistedMtimeCache()
  loadSpawnedSessions()
  if (isAnyEnabled()) {
    startPoller()
  }
}

export function shutdownPoller(): void {
  stopPoller()
  mtimeCache.clear()
}

// ── API handlers ───────────────────────────────────────────

export function handlePollerStatus(_req: Request, res: Response): void {
  const state: PollerState = {
    running: !!pollInterval,
    intervalMs: pollIntervalMs,
    agents: {},
  }
  for (const agent of agents) {
    state.agents[agent.kind] = {
      enabled: agent.enabled,
      lastPollAt: lastPollAt.get(agent.kind) || null,
      filesTracked: filesTracked.get(agent.kind) || 0,
    }
  }
  res.json(state)
}

export function handlePollerToggle(req: Request, res: Response): void {
  const { kind } = req.params
  const { enabled } = req.body as { enabled: boolean }

  const agent = agents.find((a) => a.kind === kind)
  if (!agent) {
    res.status(404).json({ error: `Unknown agent: ${kind}` })
    return
  }

  agent.enabled = enabled
  persistAgentEnabled(kind, enabled)

  // Start or stop poller based on overall state
  if (isAnyEnabled()) {
    startPoller()
  } else {
    stopPoller()
  }

  res.json({ kind, enabled, pollerRunning: !!pollInterval })
}

export function handlePollerConfig(req: Request, res: Response): void {
  const { intervalMs, maxAgeDays } = req.body as { intervalMs?: number; maxAgeDays?: number }

  if (intervalMs && intervalMs >= 1000) {
    pollIntervalMs = intervalMs
    // Restart poller with new interval if running
    if (pollInterval) {
      stopPoller()
      startPoller()
    }
  }

  if (maxAgeDays !== undefined && maxAgeDays >= 1) {
    syncMaxAgeDays = maxAgeDays
  }

  res.json({
    intervalMs: pollIntervalMs,
    maxAgeDays: syncMaxAgeDays,
    agents: agents.map((a) => ({
      kind: a.kind,
      label: a.label,
      sessionDir: a.sessionDir,
      dirExists: existsSync(a.sessionDir),
      enabled: a.enabled,
    })),
  })
}
