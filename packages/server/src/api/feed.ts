/**
 * Feed API routes — event-based model.
 *
 * GET /api/feed/state          — computed summary view from recent events
 * GET /api/feed/events         — raw feed events (with tag/significance filtering)
 * GET /api/feed/traces         — raw API traces
 * GET /api/feed/subscribe      — SSE push for new events
 * POST /api/feed/reset         — clear all events
 * POST /api/feed/pipeline/tick — force a pipeline tick (testing)
 */
import type { Request, Response } from 'express'
import { computeStateView, getRecentFeedEvents, getFeedEventsByTags, getFeedEventsSince, resetFeedEvents } from '../feed/state.js'
import { subscribeFeed, forcePipelineTick } from '../feed/pipeline.js'
import { getDatabase } from '../storage/sessions.js'

// ---- GET /api/feed/state ----

export function handleFeedState(_req: Request, res: Response): void {
  try {
    const state = computeStateView()
    res.json(state)
  } catch (err) {
    res.status(500).json({ error: `Failed to compute feed state: ${err}` })
  }
}

// ---- GET /api/feed/events ----

export function handleFeedEvents(req: Request, res: Response): void {
  try {
    const limit = Number(req.query.limit) || 50
    const tags = req.query.tags as string | undefined
    const since = req.query.since as string | undefined
    const minSig = req.query.min_significance ? Number(req.query.min_significance) : undefined

    let events
    if (tags) {
      events = getFeedEventsByTags(tags.split(',').map(t => t.trim()), limit)
    } else if (since) {
      events = getFeedEventsSince(since, limit)
    } else {
      events = getRecentFeedEvents(limit, minSig)
    }

    res.json({ events, count: events.length })
  } catch (err) {
    res.status(500).json({ error: `Failed to get feed events: ${err}` })
  }
}

// ---- GET /api/feed/traces ----

export function handleFeedTraces(req: Request, res: Response): void {
  try {
    const db = getDatabase()
    const limit = Number(req.query.limit) || 50
    const since = req.query.since as string | undefined

    let sql = "SELECT * FROM api_traces WHERE method != 'HEARTBEAT'"
    const params: unknown[] = []

    if (since) {
      sql += ' AND timestamp > ?'
      params.push(since)
    }

    sql += ' ORDER BY timestamp DESC LIMIT ?'
    params.push(limit)

    const traces = db.prepare(sql).all(...params)
    res.json({ traces })
  } catch (err) {
    res.status(500).json({ error: `Failed to get traces: ${err}` })
  }
}

// ---- GET /api/feed/subscribe (SSE) ----

export function handleFeedSubscribe(req: Request, res: Response): void {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    'Connection': 'keep-alive',
    'X-Accel-Buffering': 'no',
  })

  // Send current state on connect
  const state = computeStateView()
  res.write(`event: state\ndata: ${JSON.stringify(state)}\n\n`)

  // Subscribe to new events
  const unsubscribe = subscribeFeed((events) => {
    res.write(`event: events\ndata: ${JSON.stringify(events)}\n\n`)
  })

  const keepalive = setInterval(() => {
    res.write(`:keepalive\n\n`)
  }, 30_000)

  req.on('close', () => {
    unsubscribe()
    clearInterval(keepalive)
  })
}

// ---- POST /api/feed/reset ----

export function handleFeedReset(_req: Request, res: Response): void {
  try {
    resetFeedEvents()
    res.json({ ok: true, message: 'All feed events cleared' })
  } catch (err) {
    res.status(500).json({ error: `Failed to reset: ${err}` })
  }
}

// ---- POST /api/feed/pipeline/tick ----

export async function handleForcePipelineTick(_req: Request, res: Response): Promise<void> {
  try {
    await forcePipelineTick()
    const state = computeStateView()
    res.json({ ok: true, state })
  } catch (err) {
    res.status(500).json({ error: `Pipeline tick failed: ${err}` })
  }
}
