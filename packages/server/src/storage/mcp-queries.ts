/**
 * MCP query functions — read-only access to Kywoo documents for MCP server.
 * Uses the same SQLite database as the main server.
 */
import Database from 'better-sqlite3'
import path from 'path'
import fs from 'fs'
import { getDefaultDataDir } from '../paths.js'

let db: Database.Database | null = null

export function initMcpDatabase(): Database.Database {
  if (db) return db

  const dataDir = getDefaultDataDir()

  const dbPath = path.join(dataDir, 'kywoo.db')
  if (!fs.existsSync(dbPath)) {
    throw new Error(`Kywoo database not found at ${dbPath}. Is Kywoo server running?`)
  }

  db = new Database(dbPath, { readonly: true })

  // Initialize FTS5 if not exists (idempotent)
  try {
    db.exec(`
      CREATE VIRTUAL TABLE IF NOT EXISTS documents_fts USING fts5(
        title,
        markdown_content,
        tokenize='unicode61'
      )
    `)
  } catch {
    // FTS5 may already exist or readonly mode — ignore
  }

  return db
}

export function getMcpDatabase(): Database.Database {
  return db || initMcpDatabase()
}

interface SearchResult {
  id: string
  filename: string
  title: string
  sourceType: string
  createdAt: string
  updatedAt: string
  spaceId: string | null
  snippet: string
}

export function searchDocuments(query: string, limit: number = 10): SearchResult[] {
  const db = getMcpDatabase()

  // Use LIKE-based search since FTS requires writable DB for indexing
  const pattern = `%${query}%`
  const rows = db.prepare(`
    SELECT d.id, d.filename, d.title, d.source_type, d.created_at, d.updated_at, d.space_id,
           SUBSTR(dc.markdown_shadow, 1, 500) as snippet
    FROM documents d
    JOIN document_contents dc ON dc.document_id = d.id
    WHERE d.title LIKE ? OR dc.markdown_shadow LIKE ?
    ORDER BY d.updated_at DESC
    LIMIT ?
  `).all(pattern, pattern, limit) as Array<{
    id: string
    filename: string
    title: string
    source_type: string
    created_at: string
    updated_at: string
    space_id: string | null
    snippet: string
  }>

  return rows.map(row => ({
    id: row.id,
    filename: row.filename,
    title: row.title,
    sourceType: row.source_type,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    spaceId: row.space_id,
    snippet: row.snippet,
  }))
}

export function getRecentDocuments(n: number = 10, sourceType?: string): SearchResult[] {
  const db = getMcpDatabase()

  let sql = `
    SELECT d.id, d.filename, d.title, d.source_type, d.created_at, d.updated_at, d.space_id,
           SUBSTR(dc.markdown_shadow, 1, 500) as snippet
    FROM documents d
    JOIN document_contents dc ON dc.document_id = d.id
  `
  const params: unknown[] = []

  if (sourceType) {
    sql += ` WHERE d.source_type = ?`
    params.push(sourceType)
  }

  sql += ` ORDER BY d.updated_at DESC LIMIT ?`
  params.push(n)

  const rows = db.prepare(sql).all(...params) as Array<{
    id: string
    filename: string
    title: string
    source_type: string
    created_at: string
    updated_at: string
    space_id: string | null
    snippet: string
  }>

  return rows.map(row => ({
    id: row.id,
    filename: row.filename,
    title: row.title,
    sourceType: row.source_type,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    spaceId: row.space_id,
    snippet: row.snippet,
  }))
}

// ---- Contract queries ----

interface ContractSummary {
  id: string
  name: string
  description: string
  enabled: boolean
  triggerType: string
  triggerConfig: unknown
  cooldown: number
  executionCount: number
  lastTriggeredAt: string | null
  createdAt: string
}

export function listContractsMcp(): ContractSummary[] {
  const db = getMcpDatabase()
  const rows = db.prepare(`SELECT * FROM contracts ORDER BY created_at DESC`).all() as Array<Record<string, unknown>>
  return rows.map(r => ({
    id: r.id as string,
    name: r.name as string,
    description: r.description as string,
    enabled: r.enabled === 1,
    triggerType: r.trigger_type as string,
    triggerConfig: JSON.parse(r.trigger_config as string),
    cooldown: r.cooldown as number,
    executionCount: r.execution_count as number,
    lastTriggeredAt: r.last_triggered_at as string | null,
    createdAt: r.created_at as string,
  }))
}

// ---- Feed Event queries ----

export function getFeedEventsMcp(limit: number = 50, tags?: string[], minSignificance?: number): unknown[] {
  const db = getMcpDatabase()
  const now = new Date().toISOString()

  if (tags && tags.length > 0) {
    const conditions = tags.map(() => `tags LIKE ?`).join(' OR ')
    const params = tags.map(t => `%"${t}"%`)
    return db.prepare(`
      SELECT * FROM feed_events WHERE expires_at > ? AND (${conditions}) ORDER BY timestamp DESC LIMIT ?
    `).all(now, ...params, limit)
  }

  if (minSignificance !== undefined) {
    return db.prepare(`
      SELECT * FROM feed_events WHERE expires_at > ? AND significance >= ? ORDER BY timestamp DESC LIMIT ?
    `).all(now, minSignificance, limit)
  }

  return db.prepare(`
    SELECT * FROM feed_events WHERE expires_at > ? ORDER BY timestamp DESC LIMIT ?
  `).all(now, limit)
}

export function getRecentTracesMcp(limit: number = 50, since?: string): unknown[] {
  const db = getMcpDatabase()
  if (since) {
    return db.prepare(`
      SELECT * FROM api_traces WHERE timestamp > ? AND method != 'HEARTBEAT' ORDER BY timestamp DESC LIMIT ?
    `).all(since, limit)
  }
  return db.prepare(`
    SELECT * FROM api_traces WHERE method != 'HEARTBEAT' ORDER BY timestamp DESC LIMIT ?
  `).all(limit)
}

export function getDocumentContent(filename: string): { title: string; markdown: string; sourceType: string; createdAt: string } | null {
  const db = getMcpDatabase()

  const row = db.prepare(`
    SELECT d.title, d.source_type, d.created_at, dc.markdown_shadow
    FROM documents d
    JOIN document_contents dc ON dc.document_id = d.id
    WHERE d.filename = ?
  `).get(filename) as { title: string; source_type: string; created_at: string; markdown_shadow: string } | undefined

  if (!row) return null

  return {
    title: row.title,
    markdown: row.markdown_shadow,
    sourceType: row.source_type,
    createdAt: row.created_at,
  }
}
