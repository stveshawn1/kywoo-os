/**
 * Feed Pipeline — three-stage processing from API traces to Feed Events.
 *
 * Stage 1: Time window aggregation + dedup (zero AI cost)
 * Stage 2: LLM produces free-form objective observations (Haiku-class)
 * Stage 3: Store as Feed Events + cleanup expired
 */
import { getDatabase } from '../storage/sessions.js'
import { getRecentFeedEvents, insertFeedEvents, cleanupExpiredEvents, type FeedEventInput } from './state.js'
import { readFileSync } from 'fs'
import { resolve, dirname } from 'path'
import { fileURLToPath } from 'url'

// ---- Configuration ----

const WINDOW_MS = 10_000          // 10s — wait for related requests to arrive
const PIPELINE_POLL_MS = 15_000   // 15s poll interval
const MAX_TRACES_PER_BATCH = 50

let pipelineTimer: ReturnType<typeof setInterval> | null = null
let lastProcessedAt: string = new Date().toISOString()
let tickRunning = false  // Prevent concurrent ticks

// SSE subscribers
type FeedSubscriber = (events: unknown[]) => void
const subscribers = new Set<FeedSubscriber>()

export function subscribeFeed(cb: FeedSubscriber): () => void {
  subscribers.add(cb)
  return () => subscribers.delete(cb)
}

function notifySubscribers(events: unknown[]): void {
  for (const cb of subscribers) {
    try { cb(events) } catch { /* */ }
  }
}

// ---- API Schema ----

let apiSchema: Record<string, { category: string; description: string }> | null = null

function loadApiSchema(): Record<string, { category: string; description: string }> {
  if (apiSchema) return apiSchema
  try {
    const __dirname = dirname(fileURLToPath(import.meta.url))
    const schemaPath = resolve(__dirname, '../../api-schema.json')
    const raw = JSON.parse(readFileSync(schemaPath, 'utf-8'))
    apiSchema = raw.endpoints || {}
    return apiSchema!
  } catch {
    apiSchema = {}
    return apiSchema
  }
}

// ---- Stage 1: Aggregate + Dedup ----

interface TraceRow {
  id: string
  method: string
  path: string
  route_pattern: string
  params: string
  query: string
  body_summary: string
  response_status: number
  response_summary: string | null
  duration_ms: number
  timestamp: string
}

interface TraceBatch {
  descriptions: string[]
  traceIds: string[]
  windowStart: string
  windowEnd: string
}

function stage1_aggregate(): TraceBatch | null {
  const db = getDatabase()
  const now = new Date()
  const windowEnd = new Date(now.getTime() - WINDOW_MS)

  const traces = db.prepare(`
    SELECT * FROM api_traces
    WHERE timestamp > ? AND timestamp <= ?
      AND method != 'HEARTBEAT'
      AND response_status < 500
    ORDER BY timestamp ASC
    LIMIT ?
  `).all(lastProcessedAt, windowEnd.toISOString(), MAX_TRACES_PER_BATCH) as TraceRow[]

  if (traces.length === 0) return null

  const schema = loadApiSchema()

  // Group by route pattern → collapse duplicates
  const groups = new Map<string, { desc: string; count: number; ids: string[]; lastBody: string; statuses: number[] }>()

  for (const t of traces) {
    const key = `${t.method}:${t.route_pattern}`
    const endpoint = schema[`${t.method} ${t.route_pattern}`]

    // Skip pure browsing (GET list endpoints)
    if (endpoint?.category === 'browsing' && t.response_status < 400) continue

    // Skip automated sync unless it errored — sync is background polling, not user action
    if (endpoint?.category === 'sync' && t.response_status < 400) {
      // Still count for summary but don't send details to LLM
      const existing = groups.get('__sync_summary')
      if (existing) {
        existing.count++
        existing.ids.push(t.id)
      } else {
        groups.set('__sync_summary', { desc: 'Background session sync (automated polling)', count: 1, ids: [t.id], lastBody: '{}', statuses: [200] })
      }
      continue
    }

    const existing = groups.get(key)
    if (existing) {
      existing.count++
      existing.ids.push(t.id)
      existing.statuses.push(t.response_status)
    } else {
      const desc = endpoint?.description || `${t.method} ${t.path}`
      groups.set(key, { desc, count: 1, ids: [t.id], lastBody: t.body_summary, statuses: [t.response_status] })
    }
  }

  if (groups.size === 0) {
    lastProcessedAt = traces[traces.length - 1].timestamp
    return null
  }

  // Build human-readable descriptions for LLM
  // User-initiated actions first, automated/background last
  const userActions: string[] = []
  const backgroundActions: string[] = []
  const allIds: string[] = []

  for (const [key, g] of groups) {
    allIds.push(...g.ids)
    const errors = g.statuses.filter(s => s >= 400).length
    const countNote = g.count > 1 ? ` (×${g.count}${errors > 0 ? `, ${errors} errors` : ''})` : errors > 0 ? ` [ERROR]` : ''
    const bodyNote = g.lastBody !== '{}' ? ` — ${g.lastBody.slice(0, 200)}` : ''
    const line = `${g.desc}${countNote}${bodyNote}`

    if (key === '__sync_summary') {
      backgroundActions.push(line)
    } else {
      userActions.push(line)
    }
  }

  const descriptions = [...userActions, ...backgroundActions]

  return {
    descriptions,
    traceIds: allIds,
    windowStart: traces[0].timestamp,
    windowEnd: traces[traces.length - 1].timestamp,
  }
}

// ---- Stage 2: LLM Free-form Observation ----

function buildStage2Prompt(batch: TraceBatch): string {
  // Include recent events so LLM can avoid repeating
  const recentEvents = getRecentFeedEvents(15)
  const recentContext = recentEvents.length > 0
    ? `\nRecent observations already recorded (DO NOT repeat these):\n${recentEvents.map(e => `- [${e.significance.toFixed(1)}] ${e.content} {${e.tags.join(', ')}}`).join('\n')}\n`
    : ''

  const activityList = batch.descriptions.map((d, i) => `${i + 1}. ${d}`).join('\n')

  return `You are an objective observer for a personal context OS. You watch API activity traces and produce factual observations about what the user is doing.

${recentContext}
Activity in the last window (${batch.windowStart.slice(11, 19)} to ${batch.windowEnd.slice(11, 19)}):
${activityList}

Produce a JSON array of observations. Each observation is an objective, factual statement about user behavior. Output ONLY valid JSON, no explanation.

Schema:
[
  {
    "content": "string — one factual sentence about what the user did or what happened",
    "tags": ["string — free-form tags describing the topic, action, project, etc."],
    "significance": 0.0-1.0,
    "ttl_hours": number
  }
]

Rules:
- Be OBJECTIVE. Describe what happened, not why or what it means.
  Good: "User synced 3 Claude Code sessions from the kywoo project in 2 minutes"
  Bad: "User seems to be actively debugging kywoo"
- significance: 0.1-0.3 = routine (syncs, polling, browsing), 0.4-0.6 = notable (new document, edits), 0.7-1.0 = significant (agent task delegation, errors, new project, unusual patterns)
- PRIORITIZE user-initiated actions (agent tasks, document creation, edits) over background automation (syncs, polling)
- An agent task delegation is ALWAYS worth recording as a separate observation
- ttl_hours: how long this observation stays relevant. Routine activity: 1-4h. Decisions: 24-168h. Context shifts: 4-12h.
- tags: use lowercase, include project names, action types, tool names as applicable
- DO NOT repeat observations already recorded above
- If the activity is just routine polling/sync with nothing notable, return: []
- Max 5 observations per batch
- Repeated calls to the same endpoint (×N) are a SINGLE observation, not N observations
`
}

async function stage2_extract(batch: TraceBatch): Promise<FeedEventInput[] | null> {
  const prompt = buildStage2Prompt(batch)
  const model = process.env.FEED_PIPELINE_MODEL || 'claude-haiku-4-5-20251001'
  console.log(`[feed-pipeline] Stage 2: model=${model} (Agent SDK, subscription auth)`)

  try {
    const { internalLLMCall } = await import('../llm/sdk-client.js')
    const text = await internalLLMCall({ prompt, model })

    const jsonStr = text.replace(/^```json?\n?/m, '').replace(/\n?```$/m, '').trim()
    if (jsonStr === '[]' || jsonStr === '') return null

    const observations = JSON.parse(jsonStr) as Array<{
      content: string
      tags: string[]
      significance: number
      ttl_hours: number
    }>

    if (!Array.isArray(observations) || observations.length === 0) return null

    // Convert to FeedEventInput
    const now = Date.now()
    return observations.slice(0, 5).map(o => ({
      content: o.content,
      tags: o.tags || [],
      significance: Math.max(0, Math.min(1, o.significance || 0.5)),
      sourceTraces: batch.traceIds,
      expiresAt: new Date(now + (o.ttl_hours || 4) * 3600_000).toISOString(),
    }))
  } catch (err) {
    console.error('[feed-pipeline] Stage 2 failed:', err)
    return null
  }
}

// ---- Stage 3: Store Events + Cleanup ----

function stage3_store(events: FeedEventInput[]): void {
  // Dedup: skip events whose content is very similar to a recent event
  const recent = getRecentFeedEvents(30)
  const deduped = events.filter(e => {
    // Simple similarity: if any recent event's content shares >60% of words, skip
    const words = new Set(e.content.toLowerCase().split(/\s+/))
    for (const r of recent) {
      const rWords = r.content.toLowerCase().split(/\s+/)
      const overlap = rWords.filter(w => words.has(w)).length
      const similarity = overlap / Math.max(words.size, rWords.length)
      if (similarity > 0.6) return false
    }
    return true
  })

  if (deduped.length === 0) {
    console.log(`[feed-pipeline] Stage 3: all ${events.length} events deduped away (too similar to recent)`)
    return
  }

  const inserted = insertFeedEvents(deduped)

  // Cleanup expired events periodically
  const cleaned = cleanupExpiredEvents()
  if (cleaned > 0) {
    console.log(`[feed-pipeline] Cleaned ${cleaned} expired events`)
  }

  // Notify SSE subscribers
  notifySubscribers(inserted)

  const tags = inserted.flatMap(e => e.tags).filter((v, i, a) => a.indexOf(v) === i).slice(0, 8)
  console.log(`[feed-pipeline] Stored ${inserted.length} events. Tags: ${tags.join(', ')}`)
}

// ---- Pipeline Tick ----

async function pipelineTick(): Promise<void> {
  // Prevent concurrent ticks (LLM call can take seconds, next setInterval fires before completion)
  if (tickRunning) return
  tickRunning = true

  try {
    const batch = stage1_aggregate()
    if (!batch) return

    const prevCursor = lastProcessedAt
    // Advance cursor BEFORE LLM call to prevent re-processing on concurrent tick
    lastProcessedAt = batch.windowEnd

    console.log(`[feed-pipeline] Processing ${batch.descriptions.length} distinct activities (${batch.traceIds.length} traces)`)

    const events = await stage2_extract(batch)
    if (!events) {
      console.warn('[feed-pipeline] Stage 2 returned null (LLM failed), rolling back cursor')
      lastProcessedAt = prevCursor
      return
    }
    if (events.length === 0) {
      console.log('[feed-pipeline] Stage 2 returned [] (LLM said nothing notable)')
      return
    }
    console.log(`[feed-pipeline] Stage 2 produced ${events.length} events, passing to stage 3`)

    stage3_store(events)
  } finally {
    tickRunning = false
  }
}

// ---- Lifecycle ----

export function startFeedPipeline(): void {
  lastProcessedAt = new Date().toISOString()
  pipelineTimer = setInterval(() => {
    pipelineTick().catch(err => console.error('[feed-pipeline] Tick error:', err))
  }, PIPELINE_POLL_MS)
  console.log('[feed-pipeline] Started (30s poll, 2min window)')
}

export function stopFeedPipeline(): void {
  if (pipelineTimer) {
    clearInterval(pipelineTimer)
    pipelineTimer = null
  }
}

export async function forcePipelineTick(): Promise<void> {
  await pipelineTick()
}
