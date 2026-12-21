import { generateId } from '@kywoo/shared'
import { getDatabase } from '../storage/sessions.js'

// ── Types ──────────────────────────────────────────────────

export interface CaptureRecord {
  id: string
  agentKind: string
  sessionId: string | null
  captureType: string
  content: string
  weight: number
  timestamp: string
  metadataJson: string | null
}

interface CaptureRow {
  id: string
  agent_kind: string
  session_id: string | null
  capture_type: string
  content: string
  weight: number
  timestamp: string
  metadata_json: string | null
}

interface SaveCaptureInput {
  agentKind: string
  sessionId?: string
  captureType: string
  content: string
  weight?: number
  metadata?: Record<string, unknown>
  /** Original timestamp of the event (e.g., when the user actually sent the message).
   * Defaults to now() if omitted. */
  timestamp?: string
}

interface RecentCapturesOpts {
  days?: number
  types?: string[]
  agentKind?: string
  sessionId?: string
  limit?: number
}

// ── Extraction ─────────────────────────────────────────────

export function extractUserMessage(line: string, agentKind: string): string | null {
  try {
    const obj = JSON.parse(line)

    if (agentKind === 'claude_code' || agentKind === 'claude-code') {
      if (obj.type === 'user' && !obj.isMeta) {
        const content = typeof obj.content === 'string' ? obj.content : ''
        if (!content) return null
        // Skip system-reminder and local-command injections
        if (content.startsWith('<system-reminder') || content.startsWith('<local-command')) {
          return null
        }
        return content
      }
    }

    if (agentKind === 'codex') {
      if (obj.type === 'response_item' && obj.payload?.role === 'user') {
        const parts = obj.payload.content
        if (Array.isArray(parts)) {
          const textParts = parts
            .filter((p: { type: string; text?: string }) => p.type === 'input_text')
            .map((p: { text: string }) => p.text)
          if (textParts.length > 0) return textParts.join('\n')
        }
      }
    }

    return null
  } catch {
    return null
  }
}

// ── Persistence ────────────────────────────────────────────

function rowToCapture(row: CaptureRow): CaptureRecord {
  return {
    id: row.id,
    agentKind: row.agent_kind,
    sessionId: row.session_id,
    captureType: row.capture_type,
    content: row.content,
    weight: row.weight,
    timestamp: row.timestamp,
    metadataJson: row.metadata_json,
  }
}

export function saveCapture(input: SaveCaptureInput): string {
  const db = getDatabase()
  const id = generateId('cc')
  const ts = input.timestamp ?? new Date().toISOString()

  db.prepare(`
    INSERT INTO context_captures (id, agent_kind, session_id, capture_type, content, weight, timestamp, metadata_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    input.agentKind,
    input.sessionId ?? null,
    input.captureType,
    input.content,
    input.weight ?? 1.0,
    ts,
    input.metadata ? JSON.stringify(input.metadata) : null,
  )

  return id
}

export function getRecentCaptures(opts: RecentCapturesOpts = {}): CaptureRecord[] {
  const db = getDatabase()
  const days = opts.days ?? 3
  const limit = opts.limit ?? 100

  const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString()

  const conditions: string[] = ['timestamp >= ?']
  const params: unknown[] = [cutoff]

  if (opts.types && opts.types.length > 0) {
    conditions.push(`capture_type IN (${opts.types.map(() => '?').join(',')})`)
    params.push(...opts.types)
  }

  if (opts.agentKind) {
    conditions.push('agent_kind = ?')
    params.push(opts.agentKind)
  }

  if (opts.sessionId) {
    conditions.push('session_id = ?')
    params.push(opts.sessionId)
  }

  const where = conditions.join(' AND ')
  const rows = db
    .prepare(`SELECT * FROM context_captures WHERE ${where} ORDER BY timestamp DESC LIMIT ?`)
    .all(...params, limit) as CaptureRow[]

  return rows.map(rowToCapture)
}

export function getRecentContext(days: number = 3): string {
  const summaries = getRecentCaptures({ days, types: ['summary'], limit: 20 })
  const highlights = getRecentCaptures({ days, types: ['highlight'], limit: 10 })

  const parts: string[] = []

  if (summaries.length > 0) {
    parts.push('## 最近的工作总结')
    for (const s of summaries) {
      parts.push(`[${s.agentKind} - ${s.timestamp}]`)
      parts.push(s.content)
      parts.push('')
    }
  }

  if (highlights.length > 0) {
    parts.push('## 用户标记的重点')
    for (const h of highlights) {
      parts.push(`- ${h.content}`)
    }
  }

  return parts.join('\n')
}
