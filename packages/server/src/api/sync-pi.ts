/**
 * Pi coding agent session sync endpoint.
 * Parses Pi's JSONL session format (tree-structured with id/parentId),
 * creates parent + child documents following the same pattern as Claude Code sync.
 */

import type { Request, Response } from 'express'
import { readFileSync, existsSync, readdirSync, statSync } from 'fs'
import { join } from 'path'
import { getDatabase } from '../storage/sessions.js'
import { createDocument, updateDocumentById, findDocumentByTurnId } from '../storage/documents.js'
import type { DocumentRecord } from '@kywoo/shared'
import { getSyncMaxAgeDays } from './agent-poller.js'

// ── Types ──────────────────────────────────────────────────

interface PiMessage {
  type: string
  id: string
  parentId: string | null
  timestamp: string
  // session metadata
  version?: number
  cwd?: string
  // model_change
  provider?: string
  modelId?: string
  // thinking_level_change
  thinkingLevel?: string
  // message
  message?: {
    role: string
    content: PiContentBlock[]
    api?: string
    provider?: string
    model?: string
    usage?: {
      input: number
      output: number
      cacheRead: number
      cacheWrite: number
      totalTokens: number
      cost?: { total: number }
    }
    stopReason?: string
    timestamp?: number
    errorMessage?: string
  }
}

interface PiContentBlock {
  type: string
  text?: string
  thinking?: string
  name?: string        // tool_use
  input?: Record<string, unknown>
}

interface PiSyncState {
  session_id: string
  jsonl_path: string
  parent_document_id: string
  parent_filename: string
  turns_synced: number
  last_user_id: string
  paused: number
  updated_at: string
}

interface PiTurn {
  turnNumber: number
  userQuery: string
  userId: string
  timestamp: string
  assistantText: string
  thinkingText: string
  toolUsage: Record<string, number>
  model: string
  provider: string
  cost: number
}

// ── DB init ────────────────────────────────────────────────

function ensurePiSyncTable(): void {
  const db = getDatabase()
  db.exec(`
    CREATE TABLE IF NOT EXISTS pi_sync_state (
      session_id TEXT PRIMARY KEY,
      jsonl_path TEXT NOT NULL,
      parent_document_id TEXT NOT NULL,
      parent_filename TEXT NOT NULL,
      turns_synced INTEGER NOT NULL DEFAULT 0,
      last_user_id TEXT NOT NULL DEFAULT '',
      paused INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL
    )
  `)
}

function getPiSyncState(sessionId: string): PiSyncState | null {
  const db = getDatabase()
  return db.prepare('SELECT * FROM pi_sync_state WHERE session_id = ?').get(sessionId) as PiSyncState | null
}

function upsertPiSyncState(state: PiSyncState): void {
  const db = getDatabase()
  db.prepare(`
    INSERT INTO pi_sync_state (session_id, jsonl_path, parent_document_id, parent_filename, turns_synced, last_user_id, paused, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(session_id) DO UPDATE SET
      turns_synced = excluded.turns_synced,
      last_user_id = excluded.last_user_id,
      paused = excluded.paused,
      updated_at = excluded.updated_at
  `).run(state.session_id, state.jsonl_path, state.parent_document_id, state.parent_filename, state.turns_synced, state.last_user_id, state.paused, state.updated_at)
}

// ── JSONL parsing ──────────────────────────────────────────

function parsePiJsonl(filePath: string): PiMessage[] {
  const raw = readFileSync(filePath, 'utf-8')
  const messages: PiMessage[] = []
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue
    try {
      messages.push(JSON.parse(line))
    } catch { /* skip */ }
  }
  return messages
}

function extractPiTurns(messages: PiMessage[]): PiTurn[] {
  // Collect user messages (type: "message", role: "user")
  const userMessages = messages.filter(
    (m) => m.type === 'message' && m.message?.role === 'user'
  )

  // Collect assistant messages
  const assistantMessages = messages.filter(
    (m) => m.type === 'message' && m.message?.role === 'assistant'
  )

  const turns: PiTurn[] = []

  for (let i = 0; i < userMessages.length; i++) {
    const userMsg = userMessages[i]
    const userContent = userMsg.message?.content || []
    const userText = userContent
      .filter((b) => b.type === 'text' && b.text)
      .map((b) => b.text!)
      .join('\n')

    if (!userText.trim()) continue

    // Find assistant response(s) between this user msg and next
    const nextUserMsg = userMessages[i + 1]
    const userTs = new Date(userMsg.timestamp).getTime()
    const nextUserTs = nextUserMsg ? new Date(nextUserMsg.timestamp).getTime() : Infinity

    const turnAssistants = assistantMessages.filter((a) => {
      const ts = new Date(a.timestamp).getTime()
      return ts >= userTs && ts < nextUserTs
    })

    const textParts: string[] = []
    const thinkingParts: string[] = []
    const toolUsage: Record<string, number> = {}
    let model = ''
    let provider = ''
    let cost = 0

    for (const aMsg of turnAssistants) {
      const content = aMsg.message?.content || []
      model = aMsg.message?.model || model
      provider = aMsg.message?.provider || provider
      cost += aMsg.message?.usage?.cost?.total || 0

      for (const block of content) {
        if (block.type === 'text' && block.text) {
          textParts.push(block.text)
        }
        if (block.type === 'thinking' && block.thinking) {
          thinkingParts.push(block.thinking)
        }
        if (block.type === 'tool_use' && block.name) {
          toolUsage[block.name] = (toolUsage[block.name] || 0) + 1
        }
      }

      // Skip aborted/error responses with no content
      if (aMsg.message?.stopReason === 'aborted' && textParts.length === 0) continue
    }

    const assistantText = textParts.join('\n\n').trim()
    if (!assistantText && Object.keys(toolUsage).length === 0) continue

    turns.push({
      turnNumber: turns.length + 1,
      userQuery: userText,
      userId: userMsg.id,
      timestamp: userMsg.timestamp,
      assistantText,
      thinkingText: thinkingParts.join('\n').trim(),
      toolUsage,
      model,
      provider,
      cost,
    })
  }

  return turns
}

// ── Markdown formatting ────────────────────────────────────

function truncateQuery(query: string, maxLen = 50): string {
  const oneLine = query.replace(/\\/g, ' ').replace(/\s+/g, ' ').trim()
  return oneLine.length > maxLen ? oneLine.slice(0, maxLen) + '...' : oneLine
}

function formatTimestamp(iso: string): string {
  return iso.slice(0, 16).replace('T', ' ')
}

function formatToolUsage(usage: Record<string, number>): string {
  const entries = Object.entries(usage).sort((a, b) => b[1] - a[1])
  if (entries.length === 0) return 'none'
  return entries.map(([name, count]) => `**${name}** ${count}`).join(' · ')
}

function formatTurnMarkdown(turn: PiTurn): string {
  const lines: string[] = []
  lines.push(`**Turn ${turn.turnNumber}** · ${formatTimestamp(turn.timestamp)} · ${turn.provider}/${turn.model}`)
  lines.push('')
  if (Object.keys(turn.toolUsage).length > 0) {
    lines.push(`**Tools:** ${formatToolUsage(turn.toolUsage)}`)
    lines.push('')
  }
  if (turn.cost > 0) {
    lines.push(`**Cost:** $${turn.cost.toFixed(4)}`)
    lines.push('')
  }
  lines.push('## Query')
  lines.push('')
  lines.push(turn.userQuery)
  lines.push('')
  if (turn.assistantText) {
    lines.push('## Response')
    lines.push('')
    lines.push(turn.assistantText)
    lines.push('')
  }
  return lines.join('\n')
}

function formatParentMarkdown(meta: { sessionId: string; model: string; provider: string; cwd: string; startedAt: string }, turnCount: number): string {
  const sessionShort = meta.sessionId.slice(0, 8)
  const date = meta.startedAt.slice(0, 10)
  const lines: string[] = []
  lines.push(`**Provider:** ${meta.provider || 'unknown'} · **Model:** ${meta.model || 'unknown'} · **Turns:** ${turnCount}`)
  lines.push('')
  lines.push(`**Project:** \`${meta.cwd || 'unknown'}\``)
  lines.push('')
  lines.push(`**Started:** ${formatTimestamp(meta.startedAt)}`)
  lines.push('')
  return lines.join('\n')
}

// ── Per-session lock to prevent concurrent sync ───────────

const syncLocks = new Map<string, Promise<void>>()

function withSessionLock<T>(sessionId: string, fn: () => Promise<T>): Promise<T> {
  const prev = syncLocks.get(sessionId) || Promise.resolve()
  const next = prev.then(fn, fn) // run even if prev rejected
  syncLocks.set(sessionId, next.then(() => {}, () => {}))
  // Clean up after completion
  next.finally(() => { if (syncLocks.get(sessionId) === next.then(() => {}, () => {})) syncLocks.delete(sessionId) })
  return next
}

// ── Handler ────────────────────────────────────────────────

export async function handlePiSync(req: Request, res: Response): Promise<void> {
  const { jsonlPath } = req.body as { jsonlPath?: string }

  if (!jsonlPath || !existsSync(jsonlPath)) {
    res.status(400).json({ error: 'jsonlPath is required and must exist' })
    return
  }

  ensurePiSyncTable()

  const messages = parsePiJsonl(jsonlPath)
  if (messages.length === 0) {
    res.status(400).json({ error: 'Empty or invalid JSONL' })
    return
  }

  // Skip subagent/sidechain sessions
  if (jsonlPath.includes('/subagents/')) {
    res.json({ status: 'skipped', reason: 'subagent path' })
    return
  }

  // Extract session metadata
  const sessionMsg = messages.find((m) => m.type === 'session')
  const sessionId = sessionMsg?.id || 'unknown'

  // Serialize per-session to prevent duplicate parent docs from concurrent requests
  const result = await withSessionLock(sessionId, async () => {
    return _doSync(messages, sessionId, jsonlPath)
  })
  res.json(result)
}

async function _doSync(messages: PiMessage[], sessionId: string, jsonlPath: string): Promise<Record<string, unknown>> {
  const sessionMsg = messages.find((m) => m.type === 'session')
  const cwd = sessionMsg?.cwd || ''
  const startedAt = sessionMsg?.timestamp || new Date().toISOString()

  const lastModelChange = [...messages].reverse().find((m) => m.type === 'model_change')
  const model = lastModelChange?.modelId || ''
  const provider = lastModelChange?.provider || ''

  // Skip sessions not modified within the sync window (unless already being tracked)
  const existingPiState = getPiSyncState(sessionId)
  if (!existingPiState) {
    try {
      const fileMtime = statSync(jsonlPath).mtimeMs
      const fileAgeMs = Date.now() - fileMtime
      if (fileAgeMs > getSyncMaxAgeDays() * 24 * 60 * 60 * 1000) {
        return { status: 'skipped', reason: 'file not modified within sync window' }
      }
    } catch { /* stat failed, proceed anyway */ }
  }

  const allTurns = extractPiTurns(messages)
  if (allTurns.length === 0) {
    return { status: 'no_turns', sessionId }
  }

  let state = existingPiState
  if (state?.paused) {
    return { status: 'paused', sessionId, turnsSynced: state.turns_synced }
  }

  let parentDoc: DocumentRecord | null = null
  const created: string[] = []

  if (!state) {
    const sessionShort = sessionId.slice(0, 8)
    const datetime = startedAt.slice(5, 16).replace('T', ' ')  // "04-01 03:38"
    const parentTitle = `Pi ${datetime} — ${sessionShort}`
    const parentMarkdown = formatParentMarkdown({ sessionId, model, provider, cwd, startedAt }, allTurns.length)

    parentDoc = await createDocument({
      title: parentTitle,
      markdown: parentMarkdown,
      sourceType: 'ai_root',
      spaceId: 'space_claude_code', // Same "Agents" space
      createdAt: startedAt,
    })

    state = {
      session_id: sessionId,
      jsonl_path: jsonlPath,
      parent_document_id: parentDoc.id,
      parent_filename: parentDoc.filename,
      turns_synced: 0,
      last_user_id: '',
      paused: 0,
      updated_at: new Date().toISOString(),
    }
    upsertPiSyncState(state) // Write immediately to prevent concurrent parent creation
    created.push(parentDoc.filename)
  }

  // Re-read state from DB for latest turn position
  const freshState = getPiSyncState(sessionId)
  if (freshState && freshState.last_user_id) {
    state.last_user_id = freshState.last_user_id
    state.turns_synced = freshState.turns_synced
  }

  // Find new turns using last_user_id for stable tracking
  let newTurns: PiTurn[]
  if (state.last_user_id) {
    const lastIdx = allTurns.findIndex((t) => t.userId === state.last_user_id)
    if (lastIdx >= 0) {
      newTurns = allTurns.slice(lastIdx + 1)
    } else {
      // last_user_id not found in extracted turns — compare by turn count
      // This happens when last synced turn had no text response (tool-only)
      newTurns = allTurns.length > state.turns_synced ? allTurns.slice(state.turns_synced) : []
    }
  } else {
    newTurns = allTurns
  }

  // Update the last previously-synced turn if its content has grown (in-progress turn completed)
  let updated = 0
  if (state.last_user_id && allTurns.length > 0) {
    const lastSyncedTurn = allTurns.find((t) => t.userId === state.last_user_id)
    if (lastSyncedTurn) {
      const existingDoc = findDocumentByTurnId(state.parent_document_id, lastSyncedTurn.userId)
      if (existingDoc) {
        const freshMarkdown = formatTurnMarkdown(lastSyncedTurn)
        // Only update if content actually changed
        const db = getDatabase()
        const stored = db.prepare('SELECT markdown_shadow FROM document_contents WHERE document_id = ?').get(existingDoc.id) as { markdown_shadow: string } | undefined
        if (stored && stored.markdown_shadow !== freshMarkdown) {
          await updateDocumentById(existingDoc.id, { markdown: freshMarkdown })
          updated = 1
        }
      }
    }
  }

  if (newTurns.length === 0 && updated === 0) {
    return { status: 'up_to_date', sessionId, turnsSynced: allTurns.length }
  }

  // Create child documents for genuinely new turns
  for (const turn of newTurns) {
    // Skip if document already exists for this turn (defensive dedup by turn_id)
    const existing = findDocumentByTurnId(state.parent_document_id, turn.userId)
    if (existing) continue

    const turnTime = turn.timestamp.slice(5, 16).replace('T', ' ')
    const turnTitle = `${turnTime} · ${truncateQuery(turn.userQuery, 40)}`
    const turnMarkdown = formatTurnMarkdown(turn)

    const childDoc = await createDocument({
      title: turnTitle,
      markdown: turnMarkdown,
      sourceType: 'ai_followup',
      parentDocumentId: state.parent_document_id,
      turnId: turn.userId,
      createdAt: turn.timestamp,
    })
    created.push(childDoc.filename)
  }

  // Update parent doc turn count
  const updatedParentMarkdown = formatParentMarkdown({ sessionId, model, provider, cwd, startedAt }, allTurns.length)
  await updateDocumentById(state.parent_document_id, { markdown: updatedParentMarkdown })

  const lastTurn = allTurns[allTurns.length - 1]
  state.turns_synced = allTurns.length
  state.last_user_id = lastTurn.userId
  state.updated_at = new Date().toISOString()
  upsertPiSyncState(state)

  return {
    status: 'synced',
    sessionId,
    turnsSynced: state.turns_synced,
    newTurns: newTurns.length,
    created,
    parentFilename: state.parent_filename,
  }
}

// ── Status ─────────────────────────────────────────────────

export async function handlePiSyncStatus(_req: Request, res: Response): Promise<void> {
  ensurePiSyncTable()
  const db = getDatabase()
  const states = db.prepare('SELECT * FROM pi_sync_state ORDER BY updated_at DESC').all() as PiSyncState[]
  res.json({ sessions: states })
}

// ── Pause / Resume ─────────────────────────────────────────

export async function handlePiSyncPause(req: Request, res: Response): Promise<void> {
  const { sessionId } = req.params
  const { paused } = req.body as { paused: boolean }
  ensurePiSyncTable()
  const db = getDatabase()
  const state = getPiSyncState(sessionId)
  if (!state) { res.status(404).json({ error: 'Session not found' }); return }
  db.prepare('UPDATE pi_sync_state SET paused = ?, updated_at = ? WHERE session_id = ?')
    .run(paused ? 1 : 0, new Date().toISOString(), sessionId)
  res.json({ sessionId, paused })
}

// ── Reset ──────────────────────────────────────────────────

export async function handlePiSyncReset(req: Request, res: Response): Promise<void> {
  const { sessionId } = req.params
  ensurePiSyncTable()
  const db = getDatabase()
  const state = getPiSyncState(sessionId)
  if (!state) { res.status(404).json({ error: 'Session not found' }); return }
  db.prepare('UPDATE pi_sync_state SET turns_synced = 0, last_user_id = \'\', updated_at = ? WHERE session_id = ?')
    .run(new Date().toISOString(), sessionId)
  db.prepare('DELETE FROM document_contents WHERE document_id IN (SELECT id FROM documents WHERE parent_document_id = ?)')
    .run(state.parent_document_id)
  db.prepare('DELETE FROM documents WHERE parent_document_id = ?')
    .run(state.parent_document_id)
  res.json({ sessionId, status: 'reset' })
}

// ── Delete ─────────────────────────────────────────────────

export async function handlePiSyncDelete(req: Request, res: Response): Promise<void> {
  const { sessionId } = req.params
  ensurePiSyncTable()
  const db = getDatabase()
  const state = getPiSyncState(sessionId)
  if (!state) { res.status(404).json({ error: 'Session not found' }); return }
  db.prepare('DELETE FROM document_contents WHERE document_id IN (SELECT id FROM documents WHERE parent_document_id = ?)')
    .run(state.parent_document_id)
  db.prepare('DELETE FROM documents WHERE parent_document_id = ?')
    .run(state.parent_document_id)
  db.prepare('DELETE FROM document_contents WHERE document_id = ?')
    .run(state.parent_document_id)
  db.prepare('DELETE FROM documents WHERE id = ?')
    .run(state.parent_document_id)
  db.prepare('DELETE FROM pi_sync_state WHERE session_id = ?')
    .run(sessionId)
  res.json({ sessionId, status: 'deleted' })
}

// ── Scan all Pi sessions on this machine ───────────────────

interface PiScannedSession {
  sessionId: string
  projectDir: string
  jsonlPath: string
  sizeBytes: number
  modifiedAt: string
  model: string
  provider: string
  synced: boolean
  turnsSynced: number
}

export async function handlePiSyncScan(_req: Request, res: Response): Promise<void> {
  ensurePiSyncTable()
  const home = process.env.HOME || ''
  const piSessionsDir = `${home}/.pi/agent/sessions`

  const sessions: PiScannedSession[] = []

  let projectDirs: string[]
  try {
    projectDirs = readdirSync(piSessionsDir, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
  } catch {
    res.json({ sessions: [] })
    return
  }

  for (const dir of projectDirs) {
    const fullDir = join(piSessionsDir, dir)
    let files: string[]
    try {
      files = readdirSync(fullDir).filter((f) => f.endsWith('.jsonl'))
    } catch { continue }

    for (const file of files) {
      const jsonlPath = join(fullDir, file)
      try {
        const stat = statSync(jsonlPath)
        // Extract session id from first line
        const head = readFileSync(jsonlPath, { encoding: 'utf-8', flag: 'r' }).slice(0, 2000)
        const firstLine = head.split('\n')[0]
        let sessionId = file.replace('.jsonl', '')
        let model = ''
        let provider = ''

        try {
          const parsed = JSON.parse(firstLine)
          if (parsed.id) sessionId = parsed.id
        } catch { /* use filename */ }

        // Find model from model_change lines
        const lines = head.split('\n')
        for (const line of lines) {
          try {
            const parsed = JSON.parse(line)
            if (parsed.type === 'model_change') {
              model = parsed.modelId || model
              provider = parsed.provider || provider
            }
          } catch { /* skip */ }
        }

        const state = getPiSyncState(sessionId)
        sessions.push({
          sessionId,
          projectDir: '/' + dir.replace(/^--/, '').replace(/--$/, '').replace(/-/g, '/'),
          jsonlPath,
          sizeBytes: stat.size,
          modifiedAt: stat.mtime.toISOString(),
          model,
          provider,
          synced: !!state,
          turnsSynced: state?.turns_synced || 0,
        })
      } catch { continue }
    }
  }

  sessions.sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt))
  res.json({ sessions })
}
