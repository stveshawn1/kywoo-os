/**
 * Kywoo Memory System — timeline-based entries with tags and categories.
 *
 * Memory is what Kywoo has *learned* about the user, extracted from raw context.
 * Context = "user redesigned the schema 3 times this week"
 * Memory  = "user tends to over-iterate on data models before validating with users"
 *
 * Entries are primarily timeline-ordered (like context), but tagged with categories
 * for vertical indexing. Categories like 'preference' can accumulate enough signal
 * to eventually be proposed as soul updates.
 *
 * Storage: SQLite (enables timeline queries, tag filtering, and future search).
 * Rendering: each entry is a short markdown paragraph, human-readable.
 */

import { generateId } from '@kywoo/shared'
import { getDatabase } from '../storage/sessions.js'

// ── Types ──────────────────────────────────────────────────

export type MemoryCategory =
  | 'pattern'       // recurring behavioral pattern
  | 'preference'    // explicit or inferred preference
  | 'decision'      // significant decision and reasoning
  | 'project'       // project-specific understanding
  | 'relationship'  // how the user relates to people/tools
  | 'blind_spot'    // things the user consistently misses
  | 'growth'        // observed growth or change over time
  | 'general'       // uncategorized

export type MemorySourceType =
  | 'observation'    // extracted from context by Kywoo
  | 'user_input'     // user told Kywoo directly
  | 'consolidation'  // produced by dreaming/consolidation
  | 'card_feedback'  // inferred from card interactions

export interface MemoryEntry {
  id: string
  content: string
  category: MemoryCategory
  tags: string[]
  sourceType: MemorySourceType
  sourceRef: string | null  // reference to source (card ID, summary ID, etc.)
  createdAt: string
  updatedAt: string
}

interface MemoryRow {
  id: string
  content: string
  category: string
  tags_json: string | null
  source_type: string
  source_ref: string | null
  created_at: string
  updated_at: string
}

interface CreateMemoryInput {
  content: string
  category?: MemoryCategory
  tags?: string[]
  sourceType?: MemorySourceType
  sourceRef?: string
}

interface ListMemoryOpts {
  category?: MemoryCategory
  tag?: string
  sourceType?: MemorySourceType
  limit?: number
  offset?: number
  since?: string    // ISO date string
}

// ── Schema ─────────────────────────────────────────────────

export function initMemorySchema(): void {
  const db = getDatabase()
  db.exec(`
    CREATE TABLE IF NOT EXISTS kywoo_memory (
      id TEXT PRIMARY KEY,
      content TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'general',
      tags_json TEXT,
      source_type TEXT NOT NULL DEFAULT 'observation',
      source_ref TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_km_created ON kywoo_memory(created_at);
    CREATE INDEX IF NOT EXISTS idx_km_category ON kywoo_memory(category)
  `)

  // Soul input buffer — signals that might update soul.md
  db.exec(`
    CREATE TABLE IF NOT EXISTS soul_inputs (
      id TEXT PRIMARY KEY,
      signal_type TEXT NOT NULL,
      content TEXT NOT NULL,
      strength REAL DEFAULT 1.0,
      source_ref TEXT,
      processed INTEGER DEFAULT 0,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_si_processed ON soul_inputs(processed)
  `)
}

// ── CRUD ───────────────────────────────────────────────────

function rowToEntry(row: MemoryRow): MemoryEntry {
  return {
    id: row.id,
    content: row.content,
    category: row.category as MemoryCategory,
    tags: row.tags_json ? JSON.parse(row.tags_json) : [],
    sourceType: row.source_type as MemorySourceType,
    sourceRef: row.source_ref,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

export function createMemory(input: CreateMemoryInput): MemoryEntry {
  const db = getDatabase()
  const id = generateId('mem')
  const now = new Date().toISOString()

  db.prepare(`
    INSERT INTO kywoo_memory (id, content, category, tags_json, source_type, source_ref, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    input.content,
    input.category || 'general',
    input.tags && input.tags.length > 0 ? JSON.stringify(input.tags) : null,
    input.sourceType || 'observation',
    input.sourceRef || null,
    now,
    now,
  )

  return getMemory(id)!
}

export function getMemory(id: string): MemoryEntry | null {
  const db = getDatabase()
  const row = db.prepare('SELECT * FROM kywoo_memory WHERE id = ?').get(id) as MemoryRow | undefined
  return row ? rowToEntry(row) : null
}

export function updateMemory(id: string, updates: { content?: string; category?: MemoryCategory; tags?: string[] }): MemoryEntry | null {
  const db = getDatabase()
  const now = new Date().toISOString()
  const fields: string[] = ['updated_at = ?']
  const values: unknown[] = [now]

  if (updates.content !== undefined) {
    fields.push('content = ?')
    values.push(updates.content)
  }
  if (updates.category !== undefined) {
    fields.push('category = ?')
    values.push(updates.category)
  }
  if (updates.tags !== undefined) {
    fields.push('tags_json = ?')
    values.push(JSON.stringify(updates.tags))
  }

  values.push(id)
  db.prepare(`UPDATE kywoo_memory SET ${fields.join(', ')} WHERE id = ?`).run(...values)
  return getMemory(id)
}

export function deleteMemory(id: string): boolean {
  const db = getDatabase()
  const result = db.prepare('DELETE FROM kywoo_memory WHERE id = ?').run(id)
  return result.changes > 0
}

export function listMemory(opts: ListMemoryOpts = {}): MemoryEntry[] {
  const db = getDatabase()
  const limit = opts.limit ?? 100
  const offset = opts.offset ?? 0
  const conditions: string[] = []
  const params: unknown[] = []

  if (opts.category) {
    conditions.push('category = ?')
    params.push(opts.category)
  }

  if (opts.tag) {
    // JSON array search: tags_json LIKE '%"tagname"%'
    conditions.push("tags_json LIKE ?")
    params.push(`%"${opts.tag}"%`)
  }

  if (opts.sourceType) {
    conditions.push('source_type = ?')
    params.push(opts.sourceType)
  }

  if (opts.since) {
    conditions.push('created_at >= ?')
    params.push(opts.since)
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''
  const rows = db
    .prepare(`SELECT * FROM kywoo_memory ${where} ORDER BY created_at DESC LIMIT ? OFFSET ?`)
    .all(...params, limit, offset) as MemoryRow[]

  return rows.map(rowToEntry)
}

// ── Categorical indexes (vertical aggregation) ─────────────

/** Get all memories of a given category, formatted as a markdown document. */
export function getCategoryIndex(category: MemoryCategory): string {
  const entries = listMemory({ category, limit: 200 })
  if (entries.length === 0) return ''

  const lines: string[] = [`# ${categoryLabel(category)}\n`]
  for (const entry of entries) {
    const date = entry.createdAt.slice(0, 10)
    const tags = entry.tags.length > 0 ? ` [${entry.tags.join(', ')}]` : ''
    lines.push(`- (${date})${tags} ${entry.content}`)
  }
  return lines.join('\n')
}

function categoryLabel(cat: MemoryCategory): string {
  const labels: Record<MemoryCategory, string> = {
    pattern: 'Behavioral Patterns',
    preference: 'Preferences',
    decision: 'Key Decisions',
    project: 'Project Understanding',
    relationship: 'Relationships',
    blind_spot: 'Blind Spots',
    growth: 'Growth & Change',
    general: 'General Notes',
  }
  return labels[cat]
}

/** Get a compact memory summary for LLM prompt injection. */
export function getMemoryForPrompt(limit: number = 50): string {
  const entries = listMemory({ limit })
  if (entries.length === 0) return ''

  const byCategory = new Map<string, MemoryEntry[]>()
  for (const e of entries) {
    const cat = e.category
    if (!byCategory.has(cat)) byCategory.set(cat, [])
    byCategory.get(cat)!.push(e)
  }

  const sections: string[] = []
  for (const [cat, items] of byCategory) {
    sections.push(`## ${categoryLabel(cat as MemoryCategory)}`)
    for (const item of items.slice(0, 10)) {
      sections.push(`- ${item.content}`)
    }
    sections.push('')
  }

  return sections.join('\n')
}

// ── Soul input buffer ──────────────────────────────────────

export type SoulSignalType =
  | 'positive_emotion'   // user expressed strong positive feedback about Kywoo's style
  | 'negative_emotion'   // user expressed displeasure about Kywoo's style
  | 'style_preference'   // explicit style choice (e.g., "be more direct")
  | 'card_pattern'       // statistical signal from card interactions (e.g., always dismisses questions)
  | 'feature_preference' // user chose a specific Kywoo behavior

export interface SoulInput {
  id: string
  signalType: SoulSignalType
  content: string
  strength: number
  sourceRef: string | null
  processed: boolean
  createdAt: string
}

interface SoulInputRow {
  id: string
  signal_type: string
  content: string
  strength: number
  source_ref: string | null
  processed: number
  created_at: string
}

export function addSoulInput(signalType: SoulSignalType, content: string, strength: number = 1.0, sourceRef?: string): string {
  const db = getDatabase()
  const id = generateId('si')
  const now = new Date().toISOString()

  db.prepare(`
    INSERT INTO soul_inputs (id, signal_type, content, strength, source_ref, processed, created_at)
    VALUES (?, ?, ?, ?, ?, 0, ?)
  `).run(id, signalType, content, strength, sourceRef || null, now)

  return id
}

export function getUnprocessedSoulInputs(): SoulInput[] {
  const db = getDatabase()
  const rows = db
    .prepare('SELECT * FROM soul_inputs WHERE processed = 0 ORDER BY created_at ASC')
    .all() as SoulInputRow[]

  return rows.map((r) => ({
    id: r.id,
    signalType: r.signal_type as SoulSignalType,
    content: r.content,
    strength: r.strength,
    sourceRef: r.source_ref,
    processed: !!r.processed,
    createdAt: r.created_at,
  }))
}

export function markSoulInputsProcessed(ids: string[]): void {
  if (ids.length === 0) return
  const db = getDatabase()
  const placeholders = ids.map(() => '?').join(',')
  db.prepare(`UPDATE soul_inputs SET processed = 1 WHERE id IN (${placeholders})`).run(...ids)
}

// ── Stats ──────────────────────────────────────────────────

export function getMemoryStats(): {
  total: number
  byCategory: Record<string, number>
  pendingSoulInputs: number
} {
  const db = getDatabase()

  const total = (db.prepare('SELECT COUNT(*) as c FROM kywoo_memory').get() as { c: number }).c
  const cats = db.prepare('SELECT category, COUNT(*) as c FROM kywoo_memory GROUP BY category').all() as Array<{ category: string; c: number }>
  const byCategory: Record<string, number> = {}
  for (const row of cats) byCategory[row.category] = row.c

  const pending = (db.prepare('SELECT COUNT(*) as c FROM soul_inputs WHERE processed = 0').get() as { c: number }).c

  return { total, byCategory, pendingSoulInputs: pending }
}
