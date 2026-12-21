import type { Request, Response } from 'express'
import { getDatabase } from '../storage/sessions.js'
import { saveCapture, getRecentCaptures } from '../context/capture.js'

// ── Quick capture (user highlights / manual notes) ─────────

export function handleQuickCapture(req: Request, res: Response): void {
  try {
    const { content, source } = req.body as { content: string; source?: string }

    if (!content || typeof content !== 'string') {
      res.status(400).json({ error: 'content is required' })
      return
    }

    const id = saveCapture({
      agentKind: source || 'user',
      captureType: 'highlight',
      content,
      weight: 2.0,
    })

    res.json({ id })
  } catch (err) {
    console.error('[context-capture] quick capture error:', err)
    res.status(500).json({ error: 'Failed to save capture' })
  }
}

// ── List recent captures ───────────────────────────────────

export function handleListCaptures(req: Request, res: Response): void {
  try {
    const days = Number(req.query.days) || 3
    const type = req.query.type as string | undefined
    const limit = Math.min(Number(req.query.limit) || 50, 2000)

    const captures = getRecentCaptures({
      days,
      types: type ? [type] : undefined,
      limit,
    })

    res.json({
      captures: captures.map((c) => ({
        id: c.id,
        agentKind: c.agentKind,
        sessionId: c.sessionId,
        captureType: c.captureType,
        content: c.content,
        weight: c.weight,
        timestamp: c.timestamp,
      })),
    })
  } catch (err) {
    console.error('[context-capture] list error:', err)
    res.status(500).json({ error: 'Failed to list captures' })
  }
}

// ── Context status / stats ─────────────────────────────────

interface CountRow { c: number }
interface TimestampRow { t: string | null }
interface AgentBreakdownRow { agent_kind: string; count: number }

export function handleContextStatus(_req: Request, res: Response): void {
  try {
    const db = getDatabase()

    const totalCaptures = (db.prepare('SELECT COUNT(*) as c FROM context_captures').get() as CountRow).c

    const recentSummaryCount = (
      db
        .prepare(
          "SELECT COUNT(*) as c FROM context_captures WHERE capture_type = 'summary' AND timestamp >= ?",
        )
        .get(new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString()) as CountRow
    ).c

    const lastCaptureAt = (
      db.prepare('SELECT MAX(timestamp) as t FROM context_captures').get() as TimestampRow
    ).t

    const agentRows = db
      .prepare('SELECT agent_kind, COUNT(*) as count FROM context_captures GROUP BY agent_kind')
      .all() as AgentBreakdownRow[]

    const agentBreakdown: Record<string, number> = {}
    for (const row of agentRows) {
      agentBreakdown[row.agent_kind] = row.count
    }

    res.json({
      totalCaptures,
      recentSummaryCount,
      lastCaptureAt,
      agentBreakdown,
    })
  } catch (err) {
    console.error('[context-capture] status error:', err)
    res.status(500).json({ error: 'Failed to get context status' })
  }
}
