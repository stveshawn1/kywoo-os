/**
 * Insight Heartbeat — auto-generates insight cards every 10 minutes
 * if new context has been captured since the last generation.
 */

import { generateInsightCards, hasNewContextSinceLastInsight } from './engine.js'
import { incrementStat } from '../dejavu/stats.js'

const HEARTBEAT_MS = 10 * 60 * 1000 // 10 minutes

let heartbeatTimer: ReturnType<typeof setInterval> | null = null
let tickRunning = false

async function heartbeatTick(): Promise<void> {
  if (tickRunning) return
  tickRunning = true
  try {
    if (!hasNewContextSinceLastInsight()) {
      incrementStat('insight_skipped')
      return
    }

    console.log('[insight-heartbeat] New context detected, generating insights...')
    const count = await generateInsightCards()
    if (count > 0) {
      console.log(`[insight-heartbeat] Generated ${count} insight cards`)
    } else {
      console.log('[insight-heartbeat] No cards generated (context too thin)')
      incrementStat('insight_skipped')
    }
  } catch (err) {
    console.error('[insight-heartbeat] Error:', err)
  } finally {
    tickRunning = false
  }
}

export function startInsightHeartbeat(): void {
  if (heartbeatTimer) return
  heartbeatTimer = setInterval(() => {
    heartbeatTick().catch((err) => console.error('[insight-heartbeat] Tick error:', err))
  }, HEARTBEAT_MS)
  console.log(`[insight-heartbeat] Started (${HEARTBEAT_MS / 1000}s interval)`)
}

export function stopInsightHeartbeat(): void {
  if (heartbeatTimer) {
    clearInterval(heartbeatTimer)
    heartbeatTimer = null
  }
}
