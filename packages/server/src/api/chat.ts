import type { Request, Response } from 'express'
import type { ChatMessage, ProviderType, StreamEvent } from '@kywoo/shared'
import { getProvider } from '../providers/index.js'
import { getSessionStore } from '../storage/sessions.js'

interface ChatRequestBody {
  sessionId?: string
  messages: ChatMessage[]
  provider?: ProviderType
  systemPrompt?: string
  /** Screen context from desktop auto-context (injected by client) */
  screenContext?: string
}

/**
 * POST /api/chat
 * Stream a chat response from the AI provider.
 */
export async function handleChat(req: Request, res: Response): Promise<void> {
  const body = req.body as ChatRequestBody
  const {
    sessionId: existingSessionId,
    messages,
    provider: providerType = 'claude',
    systemPrompt: rawSystemPrompt,
    screenContext,
  } = body

  // Inject screen context into system prompt if provided
  const systemPrompt = screenContext
    ? `${rawSystemPrompt || ''}\n\n<screen-context>\n${screenContext}\n</screen-context>`.trim()
    : rawSystemPrompt

  // Validate
  if (!messages || !Array.isArray(messages) || messages.length === 0) {
    res.status(400).json({ error: 'messages is required' })
    return
  }

  // Get or create session
  const provider = getProvider(providerType)
  const sessionStore = getSessionStore()

  let sessionId = existingSessionId
  if (!sessionId) {
    sessionId = await provider.createSession({ provider: providerType, systemPrompt })
    sessionStore.create({
      id: sessionId,
      provider: providerType,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    })
  }

  // Set up SSE
  res.setHeader('Content-Type', 'text/event-stream')
  res.setHeader('Cache-Control', 'no-cache')
  res.setHeader('Connection', 'keep-alive')
  res.setHeader('X-Session-Id', sessionId)

  // Send initial event
  sendEvent(res, { type: 'text', content: '' })

  try {
    // Stream response
    for await (const event of provider.chat(sessionId, messages, { systemPrompt })) {
      sendEvent(res, event)

      if (event.type === 'done' || event.type === 'error') {
        break
      }
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error'
    sendEvent(res, { type: 'error', error: message })
  }

  // Update session timestamp
  sessionStore.update(sessionId, { updatedAt: Date.now() })

  res.end()
}

/**
 * GET /api/sessions
 * List all sessions.
 */
export function handleListSessions(_req: Request, res: Response): void {
  const sessionStore = getSessionStore()
  const sessions = sessionStore.list()
  res.json({ sessions, total: sessions.length })
}

/**
 * GET /api/sessions/:id
 * Get a specific session.
 */
export function handleGetSession(req: Request, res: Response): void {
  const { id } = req.params
  const sessionStore = getSessionStore()
  const session = sessionStore.get(id)

  if (!session) {
    res.status(404).json({ error: 'Session not found' })
    return
  }

  res.json(session)
}

/**
 * DELETE /api/sessions/:id
 * Delete a session.
 */
export function handleDeleteSession(req: Request, res: Response): void {
  const { id } = req.params
  const sessionStore = getSessionStore()
  sessionStore.delete(id)
  res.json({ success: true })
}

function sendEvent(res: Response, event: StreamEvent): void {
  res.write(`data: ${JSON.stringify(event)}\n\n`)
}
