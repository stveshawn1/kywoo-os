import type { Request, Response } from 'express'
import { generateId } from '@kywoo/shared'
import { getDatabase } from '../storage/sessions.js'
import { generateInsightCards } from '../insight/engine.js'
import { getRecentContext } from '../context/capture.js'

// ── Types ──────────────────────────────────────────────────

interface InsightCardRow {
  id: string
  card_type: string
  title: string | null
  content: string
  source_context: string | null
  batch_id: string | null
  status: string
  created_at: string
  interacted_at: string | null
}

interface ConversationRow {
  id: string
  card_id: string
  messages_json: string
  created_at: string
  updated_at: string
}

interface ConversationMessage {
  role: 'user' | 'assistant'
  content: string
  timestamp: string
}

// ── List insight cards ─────────────────────────────────────

export function handleListInsights(req: Request, res: Response): void {
  try {
    const db = getDatabase()
    const status = (req.query.status as string) || 'active'
    const limit = Math.min(Number(req.query.limit) || 20, 100)

    const rows = db
      .prepare('SELECT * FROM insight_cards WHERE status = ? ORDER BY created_at DESC LIMIT ?')
      .all(status, limit) as InsightCardRow[]

    res.json({
      cards: rows.map((r) => ({
        id: r.id,
        type: r.card_type,
        title: r.title,
        content: r.content,
        batchId: r.batch_id,
        status: r.status,
        createdAt: r.created_at,
        interactedAt: r.interacted_at,
      })),
    })
  } catch (err) {
    console.error('[insights] list error:', err)
    res.status(500).json({ error: 'Failed to list insights' })
  }
}

// ── Generate insight cards ─────────────────────────────────

export async function handleGenerateInsights(_req: Request, res: Response): Promise<void> {
  try {
    const count = await generateInsightCards()
    res.json({ count })
  } catch (err) {
    console.error('[insights] generate error:', err)
    res.status(500).json({ error: 'Failed to generate insights' })
  }
}

// ── Record card interaction ────────────────────────────────

export function handleInteractCard(req: Request, res: Response): void {
  try {
    const db = getDatabase()
    const cardId = req.params.id
    const { action, dwell_ms } = req.body as { action: string; dwell_ms?: number }

    if (!action || !['like', 'save', 'dismiss', 'expand', 'dwell'].includes(action)) {
      res.status(400).json({ error: 'Invalid action. Must be: like, save, dismiss, expand, dwell' })
      return
    }

    // Verify card exists
    const card = db.prepare('SELECT id FROM insight_cards WHERE id = ?').get(cardId) as { id: string } | undefined
    if (!card) {
      res.status(404).json({ error: 'Card not found' })
      return
    }

    const now = new Date().toISOString()

    // Record the interaction
    db.prepare(`
      INSERT INTO card_interactions (card_id, action, dwell_ms, created_at)
      VALUES (?, ?, ?, ?)
    `).run(cardId, action, dwell_ms ?? null, now)

    // Update card status based on action
    if (action === 'dismiss') {
      db.prepare("UPDATE insight_cards SET status = 'dismissed', interacted_at = ? WHERE id = ?").run(now, cardId)
    } else if (action === 'save') {
      db.prepare("UPDATE insight_cards SET status = 'saved', interacted_at = ? WHERE id = ?").run(now, cardId)
    } else {
      db.prepare('UPDATE insight_cards SET interacted_at = ? WHERE id = ?').run(now, cardId)
    }

    res.json({ ok: true })
  } catch (err) {
    console.error('[insights] interact error:', err)
    res.status(500).json({ error: 'Failed to record interaction' })
  }
}

// ── Get card conversation ──────────────────────────────────

export function handleGetConversation(req: Request, res: Response): void {
  try {
    const db = getDatabase()
    const cardId = req.params.id

    const row = db
      .prepare('SELECT * FROM card_conversations WHERE card_id = ? ORDER BY updated_at DESC LIMIT 1')
      .get(cardId) as ConversationRow | undefined

    if (!row) {
      res.json({ messages: [] })
      return
    }

    const messages: ConversationMessage[] = JSON.parse(row.messages_json)
    res.json({ id: row.id, messages })
  } catch (err) {
    console.error('[insights] get conversation error:', err)
    res.status(500).json({ error: 'Failed to get conversation' })
  }
}

// ── Send message in card conversation ──────────────────────

export async function handleSendMessage(req: Request, res: Response): Promise<void> {
  try {
    const db = getDatabase()
    const cardId = req.params.id
    const { message } = req.body as { message: string }

    if (!message || typeof message !== 'string') {
      res.status(400).json({ error: 'message is required' })
      return
    }

    // Get the card
    const card = db.prepare('SELECT * FROM insight_cards WHERE id = ?').get(cardId) as InsightCardRow | undefined
    if (!card) {
      res.status(404).json({ error: 'Card not found' })
      return
    }

    const now = new Date().toISOString()

    // Get or create conversation
    let convRow = db
      .prepare('SELECT * FROM card_conversations WHERE card_id = ? ORDER BY updated_at DESC LIMIT 1')
      .get(cardId) as ConversationRow | undefined

    let messages: ConversationMessage[] = []
    let convId: string

    if (convRow) {
      messages = JSON.parse(convRow.messages_json)
      convId = convRow.id
    } else {
      convId = generateId('conv')
    }

    // Add user message
    messages.push({ role: 'user', content: message, timestamp: now })

    // Build LLM prompt with context
    const recentContext = getRecentContext(3)
    const conversationHistory = messages
      .map((m) => `${m.role === 'user' ? '用户' : 'Kywoo'}: ${m.content}`)
      .join('\n')

    const { internalLLMCall } = await import('../llm/sdk-client.js')

    const response = await internalLLMCall({
      prompt: `对话历史：
${conversationHistory}

请回应用户最新的消息。`,
      systemPrompt: `你是 Kywoo，一个了解用户工作和思考的 AI advisor。用户展开了一张洞察卡片并想深入讨论。
卡片内容：${card.content}
用户最近的 context：${recentContext}
请基于具体的工作内容回应，语气温和但直接。`,
      model: 'claude-sonnet-4-6',
    })

    // Add assistant response
    const responseTimestamp = new Date().toISOString()
    messages.push({ role: 'assistant', content: response, timestamp: responseTimestamp })

    // Upsert conversation
    if (convRow) {
      db.prepare('UPDATE card_conversations SET messages_json = ?, updated_at = ? WHERE id = ?').run(
        JSON.stringify(messages),
        responseTimestamp,
        convId,
      )
    } else {
      db.prepare(`
        INSERT INTO card_conversations (id, card_id, messages_json, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?)
      `).run(convId, cardId, JSON.stringify(messages), now, responseTimestamp)
    }

    res.json({ id: convId, messages })
  } catch (err) {
    console.error('[insights] send message error:', err)
    res.status(500).json({ error: 'Failed to send message' })
  }
}
