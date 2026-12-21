/**
 * Dejavu pipeline config — persisted knobs for summarization behavior.
 */

import { getDatabase } from '../storage/sessions.js'

// ── Schema ────────────────────────────────────────────────

export function initDejavuConfigSchema(): void {
  const db = getDatabase()
  db.exec(`
    CREATE TABLE IF NOT EXISTS dejavu_config (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `)
}

// ── Types ─────────────────────────────────────────────────

export type PromptStyle = 'highlights' | 'narrative' | 'minimal'

export interface DejavuConfig {
  /** How many user turns trigger a summary. Default 5. */
  summaryBatchSize: number
  /** Minimum ms between two summaries per session. Default 2 minutes. */
  summaryMinIntervalMs: number
  /** Idle-flush timeout: if time since last summary exceeds this AND there's any
   *  unsummarized message, generate a summary even if below batchSize.
   *  Default 30 minutes. */
  summaryIdleFlushMs: number
  /** Which prompt style to use. Default 'highlights'. */
  summaryPromptStyle: PromptStyle
  /** Max chars per assistant response kept in the prompt context. Default 200k. */
  summaryAssistantCapChars: number
}

const DEFAULTS: DejavuConfig = {
  summaryBatchSize: 5,
  summaryMinIntervalMs: 120_000,
  summaryIdleFlushMs: 30 * 60_000,
  summaryPromptStyle: 'highlights',
  summaryAssistantCapChars: 200_000,
}

// ── Read / Write ──────────────────────────────────────────

function readRaw(key: string): string | null {
  const db = getDatabase()
  const row = db.prepare('SELECT value FROM dejavu_config WHERE key = ?').get(key) as
    | { value: string }
    | undefined
  return row?.value ?? null
}

function writeRaw(key: string, value: string): void {
  const db = getDatabase()
  db.prepare(`
    INSERT INTO dejavu_config (key, value, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
  `).run(key, value, new Date().toISOString())
}

export function getConfig(): DejavuConfig {
  const batchSizeRaw = readRaw('summary_batch_size')
  const intervalRaw = readRaw('summary_min_interval_ms')
  const idleRaw = readRaw('summary_idle_flush_ms')
  const styleRaw = readRaw('summary_prompt_style')
  const capRaw = readRaw('summary_assistant_cap_chars')

  return {
    summaryBatchSize: batchSizeRaw ? Math.max(1, parseInt(batchSizeRaw, 10) || DEFAULTS.summaryBatchSize) : DEFAULTS.summaryBatchSize,
    summaryMinIntervalMs: intervalRaw ? Math.max(0, parseInt(intervalRaw, 10) || DEFAULTS.summaryMinIntervalMs) : DEFAULTS.summaryMinIntervalMs,
    summaryIdleFlushMs: idleRaw ? Math.max(0, parseInt(idleRaw, 10) || DEFAULTS.summaryIdleFlushMs) : DEFAULTS.summaryIdleFlushMs,
    summaryPromptStyle: (styleRaw === 'narrative' || styleRaw === 'minimal') ? styleRaw : DEFAULTS.summaryPromptStyle,
    summaryAssistantCapChars: capRaw ? Math.max(1000, parseInt(capRaw, 10) || DEFAULTS.summaryAssistantCapChars) : DEFAULTS.summaryAssistantCapChars,
  }
}

export function setConfig(partial: Partial<DejavuConfig>): DejavuConfig {
  if (partial.summaryBatchSize !== undefined) {
    writeRaw('summary_batch_size', String(Math.max(1, partial.summaryBatchSize)))
  }
  if (partial.summaryMinIntervalMs !== undefined) {
    writeRaw('summary_min_interval_ms', String(Math.max(0, partial.summaryMinIntervalMs)))
  }
  if (partial.summaryIdleFlushMs !== undefined) {
    writeRaw('summary_idle_flush_ms', String(Math.max(0, partial.summaryIdleFlushMs)))
  }
  if (partial.summaryPromptStyle !== undefined) {
    writeRaw('summary_prompt_style', partial.summaryPromptStyle)
  }
  if (partial.summaryAssistantCapChars !== undefined) {
    writeRaw('summary_assistant_cap_chars', String(Math.max(1000, partial.summaryAssistantCapChars)))
  }
  return getConfig()
}
