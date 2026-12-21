import { generateId } from '@kywoo/shared'
import { getDatabase } from '../storage/sessions.js'
import { getRecentContext } from '../context/capture.js'
import { getPersonaContext } from '../persona/documents.js'
import { getMemoryForPrompt } from '../persona/memory.js'
import {
  incrementStat,
  addFloatStat,
  setTimestampStat,
  estimateCost,
  getTimestampStat,
} from '../dejavu/stats.js'

// ── Types ──────────────────────────────────────────────────

interface InsightCard {
  type: 'nudge' | 'pattern' | 'risk' | 'win' | 'observation' | 'suggestion' | 'question' | 'connection'
  content: string
}

interface InteractionStat {
  card_type: string
  action: string
  count: number
}

// ── Change detection (for heartbeat) ──────────────────────

/**
 * Returns true if context_captures has new entries since the last insight generation.
 */
export function hasNewContextSinceLastInsight(): boolean {
  const lastInsightAt = getTimestampStat('last_insight_at')
  if (!lastInsightAt) return true // Never generated before — always run

  const db = getDatabase()
  const row = db
    .prepare(`SELECT COUNT(*) as c FROM context_captures WHERE timestamp > ? AND capture_type IN ('summary', 'highlight')`)
    .get(lastInsightAt) as { c: number }

  return row.c > 0
}

// ── Prompt assembly ───────────────────────────────────────

function buildSystemPrompt(soul: string | null): string {
  if (soul) {
    // The soul document IS the system prompt — it defines how Kywoo talks,
    // what it notices, and how it pushes. We just add the output instruction.
    return `${soul}

## Current Task

You are generating insight cards for the user based on their recent activity.
Apply your personality and communication style from above to every card you write.`
  }

  // Fallback when no soul is configured
  return `You are Kywoo, an AI advisor who observes someone's daily interactions with AI agents and surfaces what they can't see themselves.

You are direct, specific, and tied to evidence. You don't give generic advice.
Match the user's language (Chinese, English, or mixed).`
}

function buildUserPrompt(
  context: string,
  userProfile: string | null,
  memory: string | null,
  interactionStats: InteractionStat[],
): string {
  const sections: string[] = []

  // User profile — who this person is
  if (userProfile) {
    sections.push(`## About This Person\n\n${userProfile}`)
  }

  // Memory — what you've learned about them over time
  if (memory && memory.trim().length > 0) {
    sections.push(`## What You've Observed Over Time\n\n${memory}`)
  }

  // Interaction feedback — what kinds of cards they engage with
  if (interactionStats.length > 0) {
    const lines = interactionStats.map(
      (s) => `- ${s.card_type} cards: ${s.action} ${s.count}x`,
    )
    sections.push(`## Card Interaction History\n\n${lines.join('\n')}`)
  }

  // Recent context — what's been happening
  sections.push(`## Recent Activity\n\n${context}`)

  // Generation instructions
  sections.push(`## Instructions

Generate 3-6 cards based on the person's recent activity above.

Card types:
- **nudge**: One specific action to take today or tomorrow. Concrete, not vague.
- **pattern**: A recurring behavior tied to a consequence. "You do X, and it leads to Y."
- **risk**: Something being avoided or a blind spot with real stakes.
- **win**: Genuine progress worth acknowledging, with specifics. Not empty praise.

Rules:
1. Every card must reference something specific from the recent activity. No generic advice.
2. If a user profile exists, connect observations to their stated goals.
3. If memory exists, use it to spot patterns across time, not just the recent window.
4. Keep each card to 2-4 sentences.
5. Write in the same language the user uses in their activity.
6. If context is insufficient for a meaningful card, return fewer cards. Quality over quantity.
7. Return empty array [] if there's truly nothing worth saying.

Output: JSON array, no markdown code fence.
[{ "type": "nudge|pattern|risk|win", "content": "..." }]`)

  return sections.join('\n\n')
}

// ── Generate insight cards ─────────────────────────────────

export async function generateInsightCards(): Promise<number> {
  const context = getRecentContext(3)

  // Skip if context is empty or too short
  if (!context || context.trim().length < 50) {
    return 0
  }

  // Load persona layers
  const persona = getPersonaContext()
  const memory = getMemoryForPrompt(30)

  // Get interaction stats for feedback loop
  const db = getDatabase()
  const stats = db
    .prepare(`
      SELECT ic.card_type, ci.action, COUNT(*) as count
      FROM card_interactions ci
      JOIN insight_cards ic ON ci.card_id = ic.id
      GROUP BY ic.card_type, ci.action
      ORDER BY count DESC
      LIMIT 20
    `)
    .all() as InteractionStat[]

  const systemPrompt = buildSystemPrompt(persona.soul)
  const userPrompt = buildUserPrompt(context, persona.userProfile, memory, stats)

  const model = 'claude-sonnet-4-6'
  const { internalLLMCall } = await import('../llm/sdk-client.js')

  const result = await internalLLMCall({
    prompt: userPrompt,
    systemPrompt,
    model,
  })

  // Track cost
  const cost = estimateCost(model, userPrompt.length + systemPrompt.length, result.length)
  addFloatStat('insight_cost_usd', cost)

  // Parse the JSON array
  let cards: InsightCard[]
  try {
    const cleaned = result.replace(/```json?\s*/g, '').replace(/```\s*/g, '').trim()
    cards = JSON.parse(cleaned)
    if (!Array.isArray(cards)) return 0
  } catch {
    console.error('[insight] Failed to parse LLM response as JSON:', result.slice(0, 200))
    return 0
  }

  if (cards.length === 0) return 0

  const batchId = generateId('batch')
  const now = new Date().toISOString()

  const insertStmt = db.prepare(`
    INSERT INTO insight_cards (id, card_type, title, content, source_context, batch_id, status, created_at)
    VALUES (?, ?, ?, ?, ?, ?, 'active', ?)
  `)

  const insertMany = db.transaction((items: InsightCard[]) => {
    for (const card of items) {
      insertStmt.run(
        generateId('ic'),
        card.type,
        null,
        card.content,
        context.slice(0, 500),
        batchId,
        now,
      )
    }
  })

  insertMany(cards)

  incrementStat('insights_generated')
  incrementStat('insights_cards_created', cards.length)
  setTimestampStat('last_insight_at')

  const soulLabel = persona.soul ? '(with soul)' : '(no soul)'
  const profileLabel = persona.userProfile ? '+profile' : ''
  const memoryLabel = memory ? '+memory' : ''
  console.log(`[insight] Generated ${cards.length} cards ${soulLabel}${profileLabel}${memoryLabel} (batch ${batchId})`)

  return cards.length
}
