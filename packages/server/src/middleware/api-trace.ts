/**
 * API Trace Middleware — records every API call as a structured trace.
 *
 * Per spec §4.1:
 * - Captures method, path, params, query, body summary, response status, duration
 * - Body summary rules: field ≤200 chars → raw value, >200 → {preview, length, hash}
 * - Writes to api_traces SQLite table (append-only, 30-day retention)
 * - Includes tick heartbeat for idle detection
 */
import type { Request, Response, NextFunction } from 'express'
import { createHash } from 'crypto'
import { getDatabase } from '../storage/sessions.js'
import { generateId } from '@kywoo/shared'

const RETENTION_DAYS = 30
const HEARTBEAT_INTERVAL_MS = 5 * 60 * 1000 // 5 minutes
const MAX_FIELD_LENGTH = 200

let heartbeatTimer: ReturnType<typeof setInterval> | null = null
let lastActivityAt: string = new Date().toISOString()

// ---- Schema ----

export function initApiTraceSchema(): void {
  const db = getDatabase()
  db.exec(`
    CREATE TABLE IF NOT EXISTS api_traces (
      id TEXT PRIMARY KEY,
      method TEXT NOT NULL,
      path TEXT NOT NULL,
      route_pattern TEXT NOT NULL,
      params TEXT NOT NULL DEFAULT '{}',
      query TEXT NOT NULL DEFAULT '{}',
      body_summary TEXT NOT NULL DEFAULT '{}',
      response_status INTEGER NOT NULL,
      response_summary TEXT,
      duration_ms INTEGER NOT NULL,
      timestamp TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_api_traces_timestamp ON api_traces(timestamp);
    CREATE INDEX IF NOT EXISTS idx_api_traces_path ON api_traces(route_pattern);
  `)
}

// ---- Body Summary ----

function hashValue(value: string): string {
  return createHash('sha256').update(value).digest('hex').slice(0, 16)
}

function summarizeValue(value: unknown): unknown {
  if (value === null || value === undefined) return value
  if (typeof value === 'string') {
    if (value.length <= MAX_FIELD_LENGTH) return value
    return {
      preview: value.slice(0, 100),
      length: value.length,
      hash: hashValue(value),
    }
  }
  if (Array.isArray(value)) {
    return { type: 'array', length: value.length, preview: value.slice(0, 3).map(summarizeValue) }
  }
  if (typeof value === 'object') {
    const result: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      result[k] = summarizeValue(v)
    }
    return result
  }
  return value
}

function summarizeBody(body: unknown): unknown {
  if (!body || typeof body !== 'object') return {}
  return summarizeValue(body)
}

// ---- Response capture ----

function summarizeResponse(body: unknown, status: number): unknown {
  if (status >= 400) {
    // Keep error responses as-is (usually small)
    return body
  }
  if (!body || typeof body !== 'object') return null
  // Just record top-level keys and basic shape
  const obj = body as Record<string, unknown>
  const shape: Record<string, string> = {}
  for (const [k, v] of Object.entries(obj)) {
    if (Array.isArray(v)) shape[k] = `array[${v.length}]`
    else if (typeof v === 'object' && v !== null) shape[k] = 'object'
    else shape[k] = typeof v
  }
  return shape
}

// ---- Middleware ----

export function apiTraceMiddleware(req: Request, res: Response, next: NextFunction): void {
  // Skip non-API, health check, and internal observability queries
  if (req.path === '/health' || !req.path.startsWith('/api/')) {
    next()
    return
  }
  // Don't trace observability reads — prevents self-referential loop
  if (req.method === 'GET' && (
    req.path.startsWith('/api/feed/') ||
    req.path.startsWith('/api/stigmergy/')
  )) {
    next()
    return
  }

  // For sync endpoints: skip trace if response is "up_to_date" (no new data)
  const isSyncEndpoint = req.path === '/api/ingest/sync' || req.path === '/api/ingest/pi-sync'

  const startTime = Date.now()

  // Capture original json method to intercept response body
  const originalJson = res.json.bind(res)
  let responseBody: unknown = null

  res.json = function (body: unknown) {
    responseBody = body
    return originalJson(body)
  }

  // After response is sent, record the trace
  res.on('finish', () => {
    const durationMs = Date.now() - startTime
    const now = new Date().toISOString()
    lastActivityAt = now

    // Skip trace for sync endpoints that returned "up_to_date" (no new data)
    if (isSyncEndpoint && responseBody && typeof responseBody === 'object') {
      const status = (responseBody as Record<string, unknown>).status
      if (status === 'up_to_date' || status === 'paused' || status === 'no_turns' || status === 'skipped') return
    }

    // Determine route pattern (Express populates req.route after matching)
    const routePattern = req.route
      ? `${req.baseUrl}${req.route.path}`
      : req.path

    try {
      const db = getDatabase()
      const id = generateId('trace')

      db.prepare(`
        INSERT INTO api_traces (id, method, path, route_pattern, params, query, body_summary, response_status, response_summary, duration_ms, timestamp)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        id,
        req.method,
        req.path,
        routePattern,
        JSON.stringify(req.params || {}),
        JSON.stringify(req.query || {}),
        JSON.stringify(summarizeBody(req.body)),
        res.statusCode,
        JSON.stringify(summarizeResponse(responseBody, res.statusCode)),
        durationMs,
        now
      )
    } catch (err) {
      // Never let trace recording break the request
      console.error('[api-trace] Failed to record trace:', err)
    }
  })

  next()
}

// ---- Heartbeat ----

function recordHeartbeat(): void {
  const now = new Date().toISOString()
  const lastMs = new Date(lastActivityAt).getTime()
  const idleMs = Date.now() - lastMs

  try {
    const db = getDatabase()
    const id = generateId('trace')

    db.prepare(`
      INSERT INTO api_traces (id, method, path, route_pattern, params, query, body_summary, response_status, response_summary, duration_ms, timestamp)
      VALUES (?, ?, ?, ?, '{}', '{}', ?, 0, NULL, 0, ?)
    `).run(
      id,
      'HEARTBEAT',
      '/system/heartbeat',
      '/system/heartbeat',
      JSON.stringify({ idle_since: lastActivityAt, idle_ms: idleMs }),
      now
    )
  } catch (err) {
    console.error('[api-trace] Failed to record heartbeat:', err)
  }
}

// ---- Cleanup ----

export function cleanupOldTraces(): void {
  try {
    const db = getDatabase()
    const cutoff = new Date(Date.now() - RETENTION_DAYS * 24 * 60 * 60 * 1000).toISOString()
    const result = db.prepare('DELETE FROM api_traces WHERE timestamp < ?').run(cutoff)
    if (result.changes > 0) {
      console.log(`[api-trace] Cleaned up ${result.changes} traces older than ${RETENTION_DAYS} days`)
    }
  } catch (err) {
    console.error('[api-trace] Failed to cleanup old traces:', err)
  }
}

// ---- Lifecycle ----

export function startTraceHeartbeat(): void {
  heartbeatTimer = setInterval(recordHeartbeat, HEARTBEAT_INTERVAL_MS)
  // Run initial cleanup
  cleanupOldTraces()
  console.log('[api-trace] Heartbeat started (5min interval), 30-day retention')
}

export function stopTraceHeartbeat(): void {
  if (heartbeatTimer) {
    clearInterval(heartbeatTimer)
    heartbeatTimer = null
  }
}
