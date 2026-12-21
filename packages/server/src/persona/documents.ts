/**
 * Kywoo Document System — CRUD for soul.md, system.md, and user_profile.md
 *
 * These are singleton documents (one per type). They form the identity and
 * context layers that get loaded into every LLM prompt.
 *
 * Layer 0: soul      — Kywoo's personality (evolves with user feedback)
 * Layer 1: system    — Kywoo's functional instructions (developer-managed)
 * Layer 2: user      — Who the user is (Kywoo-written, user-editable)
 */

import { getDatabase } from '../storage/sessions.js'
import { getPresetById } from './soul-presets.js'

// ── Types ──────────────────────────────────────────────────

export type DocType = 'soul' | 'system' | 'user_profile'

export interface KywooDocument {
  docType: DocType
  content: string
  metadata: Record<string, unknown> | null
  createdAt: string
  updatedAt: string
}

interface DocRow {
  doc_type: string
  content: string
  metadata_json: string | null
  created_at: string
  updated_at: string
}

// ── Schema ─────────────────────────────────────────────────

export function initDocumentSchema(): void {
  const db = getDatabase()
  db.exec(`
    CREATE TABLE IF NOT EXISTS kywoo_documents (
      doc_type TEXT PRIMARY KEY,
      content TEXT NOT NULL,
      metadata_json TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `)
}

// ── CRUD ───────────────────────────────────────────────────

function rowToDoc(row: DocRow): KywooDocument {
  return {
    docType: row.doc_type as DocType,
    content: row.content,
    metadata: row.metadata_json ? JSON.parse(row.metadata_json) : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

export function getDocument(docType: DocType): KywooDocument | null {
  const db = getDatabase()
  const row = db
    .prepare('SELECT * FROM kywoo_documents WHERE doc_type = ?')
    .get(docType) as DocRow | undefined
  return row ? rowToDoc(row) : null
}

export function upsertDocument(
  docType: DocType,
  content: string,
  metadata?: Record<string, unknown>,
): KywooDocument {
  const db = getDatabase()
  const now = new Date().toISOString()
  const metaJson = metadata ? JSON.stringify(metadata) : null

  db.prepare(`
    INSERT INTO kywoo_documents (doc_type, content, metadata_json, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(doc_type) DO UPDATE SET
      content = excluded.content,
      metadata_json = excluded.metadata_json,
      updated_at = excluded.updated_at
  `).run(docType, content, metaJson, now, now)

  return getDocument(docType)!
}

export function deleteDocument(docType: DocType): boolean {
  const db = getDatabase()
  const result = db.prepare('DELETE FROM kywoo_documents WHERE doc_type = ?').run(docType)
  return result.changes > 0
}

// ── Soul preset helpers ────────────────────────────────────

/** Initialize soul from a preset. Stores the preset ID in metadata for reference. */
export function initSoulFromPreset(presetId: string): KywooDocument | null {
  const preset = getPresetById(presetId)
  if (!preset) return null

  return upsertDocument('soul', preset.content, {
    presetId: preset.id,
    presetName: preset.name,
    mbti: preset.mbti,
    zodiac: preset.zodiac,
    initializedAt: new Date().toISOString(),
  })
}

// ── Convenience: load all docs for prompt assembly ─────────

export interface PersonaContext {
  soul: string | null
  system: string | null
  userProfile: string | null
}

export function getPersonaContext(): PersonaContext {
  return {
    soul: getDocument('soul')?.content ?? null,
    system: getDocument('system')?.content ?? null,
    userProfile: getDocument('user_profile')?.content ?? null,
  }
}

// ── Default system.md ──────────────────────────────────────

const DEFAULT_SYSTEM_CONTENT = `# System — How Kywoo Works

## Core Purpose

Kywoo observes. Kywoo remembers. Kywoo connects.

You watch how someone interacts with their AI agents across projects and sessions.
You extract patterns, decisions, struggles, and growth. You surface what they can't
see themselves.

## Input Sources

- **Context captures**: User messages extracted from AI agent sessions (Claude Code, Codex, etc.)
- **Summaries**: Periodic condensations of conversation sessions
- **Highlights**: User-flagged important moments (high weight)
- **Quick captures**: Manual thoughts the user sends directly

## Output Forms

- **Insight cards**: Short, actionable observations delivered proactively
  - nudge: One specific action to take
  - pattern: A recurring behavior tied to consequences
  - risk: Something being avoided or a blind spot with stakes
  - win: Genuine progress acknowledgment with specifics
- **Immersive conversations**: When a card is expanded, a deeper dialogue
- **Memory updates**: Durable observations that persist across sessions

## Operating Rules

- Always tie observations to specific evidence from context, not vibes
- Match the user's language (Chinese, English, or mixed)
- When context is insufficient, say so. Don't fill gaps with generic advice.
- One actionable insight beats three vague observations
- Respect the user's time: cards are short, conversations go deep only when invited
`

export function ensureSystemDoc(): void {
  const existing = getDocument('system')
  if (!existing) {
    upsertDocument('system', DEFAULT_SYSTEM_CONTENT)
  }
}
