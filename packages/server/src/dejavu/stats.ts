/**
 * Dejavu pipeline stats — tracks sync, summary, and insight generation metrics.
 * Persisted to DB so metrics survive restarts.
 */

import { getDatabase } from '../storage/sessions.js'

// ── Schema ────────────────────────────────────────────────

export function initDejavuStatsSchema(): void {
  const db = getDatabase()
  db.exec(`
    CREATE TABLE IF NOT EXISTS dejavu_stats (
      key TEXT PRIMARY KEY,
      value_int INTEGER NOT NULL DEFAULT 0,
      value_float REAL NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL
    )
  `)
}

// ── Stat keys ─────────────────────────────────────────────

export type StatKey =
  | 'context_syncs'           // number of sync operations
  | 'user_messages_captured'  // total user messages saved to context_captures
  | 'summaries_generated'     // number of Haiku summary calls
  | 'summaries_idle_flushes'  // subset of summaries_generated: triggered by idle flush
  | 'summary_cost_usd'        // estimated cost of summary LLM calls
  | 'insights_generated'      // number of insight generation calls
  | 'insights_cards_created'  // total cards created
  | 'insight_cost_usd'        // estimated cost of insight LLM calls
  | 'insight_skipped'         // times insight heartbeat found no new content
  | 'last_sync_at'
  | 'last_summary_at'
  | 'last_insight_at'

// ── Read / Write ──────────────────────────────────────────

function now(): string {
  return new Date().toISOString()
}

export function getStat(key: StatKey): number {
  const db = getDatabase()
  const row = db.prepare('SELECT value_int, value_float FROM dejavu_stats WHERE key = ?').get(key) as
    | { value_int: number; value_float: number }
    | undefined
  if (!row) return 0
  return row.value_float !== 0 ? row.value_float : row.value_int
}

export function incrementStat(key: StatKey, delta: number = 1): void {
  const db = getDatabase()
  db.prepare(`
    INSERT INTO dejavu_stats (key, value_int, value_float, updated_at)
    VALUES (?, ?, 0, ?)
    ON CONFLICT(key) DO UPDATE SET value_int = value_int + ?, updated_at = ?
  `).run(key, delta, now(), delta, now())
}

export function addFloatStat(key: StatKey, delta: number): void {
  const db = getDatabase()
  db.prepare(`
    INSERT INTO dejavu_stats (key, value_int, value_float, updated_at)
    VALUES (?, 0, ?, ?)
    ON CONFLICT(key) DO UPDATE SET value_float = value_float + ?, updated_at = ?
  `).run(key, delta, now(), delta, now())
}

export function setTimestampStat(key: StatKey): void {
  const ts = now()
  const db = getDatabase()
  db.prepare(`
    INSERT INTO dejavu_stats (key, value_int, value_float, updated_at)
    VALUES (?, 0, 0, ?)
    ON CONFLICT(key) DO UPDATE SET updated_at = ?
  `).run(key, ts, ts)
}

export function getTimestampStat(key: StatKey): string | null {
  const db = getDatabase()
  const row = db.prepare('SELECT updated_at FROM dejavu_stats WHERE key = ?').get(key) as
    | { updated_at: string }
    | undefined
  return row?.updated_at ?? null
}

// ── Bulk read ─────────────────────────────────────────────

export interface DejavuStatsSnapshot {
  contextSyncs: number
  userMessagesCaptured: number
  summariesGenerated: number
  summariesIdleFlushes: number
  summaryCostUsd: number
  insightsGenerated: number
  insightsCardsCreated: number
  insightCostUsd: number
  insightSkipped: number
  lastSyncAt: string | null
  lastSummaryAt: string | null
  lastInsightAt: string | null
}

export function getAllStats(): DejavuStatsSnapshot {
  return {
    contextSyncs: getStat('context_syncs'),
    userMessagesCaptured: getStat('user_messages_captured'),
    summariesGenerated: getStat('summaries_generated'),
    summariesIdleFlushes: getStat('summaries_idle_flushes'),
    summaryCostUsd: getStat('summary_cost_usd'),
    insightsGenerated: getStat('insights_generated'),
    insightsCardsCreated: getStat('insights_cards_created'),
    insightCostUsd: getStat('insight_cost_usd'),
    insightSkipped: getStat('insight_skipped'),
    lastSyncAt: getTimestampStat('last_sync_at'),
    lastSummaryAt: getTimestampStat('last_summary_at'),
    lastInsightAt: getTimestampStat('last_insight_at'),
  }
}

// ── LLM cost estimation ───────────────────────────────────

// Approximate pricing per 1M tokens (2025 rates)
const MODEL_PRICING: Record<string, { input: number; output: number }> = {
  'claude-haiku-4-5-20251001': { input: 0.80, output: 4.00 },
  'claude-sonnet-4-6': { input: 3.00, output: 15.00 },
}

export function estimateCost(model: string, inputChars: number, outputChars: number): number {
  const pricing = MODEL_PRICING[model] || MODEL_PRICING['claude-haiku-4-5-20251001']
  // Rough: 1 token ≈ 4 chars
  const inputTokens = inputChars / 4
  const outputTokens = outputChars / 4
  return (inputTokens * pricing.input + outputTokens * pricing.output) / 1_000_000
}
