/**
 * Feed State — event-based cognitive state store.
 *
 * Instead of a fixed Distilled State with 5 predetermined fields,
 * stores free-form FeedEvents that LLM produces as objective observations.
 * Consumers query events by tags, significance, or time range.
 * "Distilled State" is a computed view over recent events, not a stored structure.
 */
import os from 'os'
import { getDatabase } from '../storage/sessions.js'
import type { FeedEvent } from '@kywoo/shared'
import { generateId } from '@kywoo/shared'

// ---- Schema ----

export function initFeedStateSchema(): void {
  const db = getDatabase()
  db.exec(`
    CREATE TABLE IF NOT EXISTS feed_events (
      id TEXT PRIMARY KEY,
      content TEXT NOT NULL,
      tags TEXT NOT NULL DEFAULT '[]',
      significance REAL NOT NULL DEFAULT 0.5,
      source_traces TEXT NOT NULL DEFAULT '[]',
      timestamp TEXT NOT NULL,
      expires_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_feed_events_timestamp ON feed_events(timestamp);
    CREATE INDEX IF NOT EXISTS idx_feed_events_expires ON feed_events(expires_at);
    CREATE INDEX IF NOT EXISTS idx_feed_events_significance ON feed_events(significance);
  `)

  // Migrate: drop old fixed-state tables if present
  const oldTable = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='feed_state'").get()
  if (oldTable) {
    db.exec('DROP TABLE IF EXISTS feed_state_history; DROP TABLE IF EXISTS feed_state;')
    console.log('[feed] Migrated: dropped legacy feed_state tables')
  }
}

// ---- Write Events ----

export interface FeedEventInput {
  content: string
  tags: string[]
  significance: number
  sourceTraces: string[]
  expiresAt: string
}

export function insertFeedEvents(events: FeedEventInput[]): FeedEvent[] {
  const db = getDatabase()
  const now = new Date().toISOString()
  const inserted: FeedEvent[] = []

  const stmt = db.prepare(`
    INSERT INTO feed_events (id, content, tags, significance, source_traces, timestamp, expires_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `)

  for (const e of events) {
    const id = generateId('fe')
    stmt.run(id, e.content, JSON.stringify(e.tags), e.significance, JSON.stringify(e.sourceTraces), now, e.expiresAt)
    inserted.push({ id, content: e.content, tags: e.tags, significance: e.significance, sourceTraces: e.sourceTraces, timestamp: now, expiresAt: e.expiresAt })
  }

  return inserted
}

// ---- Read Events ----

interface EventRow {
  id: string
  content: string
  tags: string
  significance: number
  source_traces: string
  timestamp: string
  expires_at: string
}

function rowToEvent(row: EventRow): FeedEvent {
  return {
    id: row.id,
    content: row.content,
    tags: JSON.parse(row.tags),
    significance: row.significance,
    sourceTraces: JSON.parse(row.source_traces),
    timestamp: row.timestamp,
    expiresAt: row.expires_at,
  }
}

export function getRecentFeedEvents(limit: number = 50, minSignificance?: number): FeedEvent[] {
  const db = getDatabase()
  const now = new Date().toISOString()

  if (minSignificance !== undefined) {
    return (db.prepare(`
      SELECT * FROM feed_events WHERE expires_at > ? AND significance >= ? ORDER BY timestamp DESC LIMIT ?
    `).all(now, minSignificance, limit) as EventRow[]).map(rowToEvent)
  }

  return (db.prepare(`
    SELECT * FROM feed_events WHERE expires_at > ? ORDER BY timestamp DESC LIMIT ?
  `).all(now, limit) as EventRow[]).map(rowToEvent)
}

export function getFeedEventsByTags(tags: string[], limit: number = 50): FeedEvent[] {
  const db = getDatabase()
  const now = new Date().toISOString()

  // SQLite JSON: check if any of the requested tags appear in the tags array
  const conditions = tags.map(() => `tags LIKE ?`).join(' OR ')
  const params = tags.map(t => `%"${t}"%`)

  return (db.prepare(`
    SELECT * FROM feed_events WHERE expires_at > ? AND (${conditions}) ORDER BY timestamp DESC LIMIT ?
  `).all(now, ...params, limit) as EventRow[]).map(rowToEvent)
}

export function getFeedEventsSince(since: string, limit: number = 200): FeedEvent[] {
  const db = getDatabase()
  const now = new Date().toISOString()
  return (db.prepare(`
    SELECT * FROM feed_events WHERE expires_at > ? AND timestamp > ? ORDER BY timestamp DESC LIMIT ?
  `).all(now, since, limit) as EventRow[]).map(rowToEvent)
}

// ---- Computed State View ----

/**
 * Compute a summary view from recent events.
 * This replaces the old fixed Distilled State — it's generated on-demand, not stored.
 */
export function computeStateView(): Record<string, unknown> {
  const events = getRecentFeedEvents(100)

  // Group by tags for a rough picture
  const tagCounts = new Map<string, number>()
  for (const e of events) {
    for (const t of e.tags) {
      tagCounts.set(t, (tagCounts.get(t) || 0) + 1)
    }
  }
  const topTags = Array.from(tagCounts.entries()).sort((a, b) => b[1] - a[1]).slice(0, 15)

  // High significance events (top observations)
  const highlights = events.filter(e => e.significance >= 0.7).slice(0, 10)

  // Most recent events for "what's happening now"
  const latest = events.slice(0, 5)

  const currentUser = process.env.KYWOO_USER || (() => {
    try { return os.userInfo().username } catch { return 'local-user' }
  })()

  return {
    user: currentUser,
    computed_at: new Date().toISOString(),
    event_count: events.length,
    top_tags: topTags.map(([tag, count]) => ({ tag, count })),
    highlights: highlights.map(e => ({ content: e.content, tags: e.tags, significance: e.significance, timestamp: e.timestamp })),
    latest: latest.map(e => ({ content: e.content, tags: e.tags, significance: e.significance, timestamp: e.timestamp })),
  }
}

// ---- Cleanup ----

export function cleanupExpiredEvents(): number {
  const db = getDatabase()
  const now = new Date().toISOString()
  const result = db.prepare('DELETE FROM feed_events WHERE expires_at <= ?').run(now)
  return result.changes
}

export function resetFeedEvents(): void {
  const db = getDatabase()
  db.prepare('DELETE FROM feed_events').run()
}
