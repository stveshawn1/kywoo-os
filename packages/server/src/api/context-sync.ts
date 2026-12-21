/**
 * Context Sync — lightweight alternative to full-text sync.
 *
 * Parses Claude Code JSONL files, extracts user queries (truncated),
 * saves them to context_captures, and triggers Haiku summarization
 * when enough messages accumulate.
 *
 * Replaces the old full-text sync that wrote entire conversations
 * to the documents table.
 */

import type { Request, Response } from 'express'
import { readFileSync, existsSync, statSync, readdirSync, mkdirSync, writeFileSync } from 'fs'
import { join } from 'path'
import { getDatabase } from '../storage/sessions.js'
import { saveCapture } from '../context/capture.js'
import { checkAndSummarize } from '../context/summarizer.js'
import { getSyncMaxAgeDays } from './agent-poller.js'
import {
  incrementStat,
  setTimestampStat,
} from '../dejavu/stats.js'

// ── Config ────────────────────────────────────────────────

const MAX_QUERY_CHARS = 500
const BATCH_SIZE = 50 // max new messages per sync call

// ── Types ─────────────────────────────────────────────────

interface TranscriptMessage {
  type: string
  uuid: string
  parentUuid?: string | null
  timestamp: string
  sessionId?: string
  cwd?: string
  gitBranch?: string
  isSidechain?: boolean
  message?: {
    role?: string
    content?: string | ContentBlock[]
    model?: string
  }
}

interface ContentBlock {
  type: string
  text?: string
  source?: {
    type?: string
    media_type?: string
    data?: string
  }
}

// ── Image extraction ──────────────────────────────────────

import { getDefaultImagesDir } from '../paths.js'

const IMAGE_CACHE_DIR = getDefaultImagesDir()

/** Extract image blocks from a user message and save them to disk.
 *  Returns a map of image number (from [Image #N] references) → true if saved. */
function extractAndSaveImages(content: ContentBlock[] | undefined, sessionId: string): void {
  if (!Array.isArray(content)) return
  const sessionDir = join(IMAGE_CACHE_DIR, sessionId)

  // Count image blocks and save each with a sequential number based on position
  // We use [Image #N] references in the text to determine N.
  // Approach: scan text blocks for [Image #N] markers, pair them with image blocks in order.
  const imageNumbers: string[] = []
  for (const block of content) {
    if (block.type === 'text' && block.text) {
      const matches = [...block.text.matchAll(/\[Image[: ]*#(\d+)\]/g)]
      for (const m of matches) imageNumbers.push(m[1])
    }
  }

  let imgIdx = 0
  for (const block of content) {
    if (block.type !== 'image') continue
    if (!block.source?.data) continue

    // Determine which [Image #N] this corresponds to
    const num = imageNumbers[imgIdx] ?? String(imgIdx + 1)
    imgIdx++

    const filePath = join(sessionDir, `${num}.png`)

    // Always overwrite — after /compact, Claude Code may reuse image numbers
    // for new images. The cached file could be stale from a prior conversation.
    try {
      mkdirSync(sessionDir, { recursive: true })
      writeFileSync(filePath, Buffer.from(block.source.data, 'base64'))
    } catch (err) {
      console.error(`[context-sync] Failed to save image ${filePath}:`, err)
    }
  }
}

interface ContextSyncState {
  session_id: string
  jsonl_path: string
  messages_captured: number
  last_user_uuid: string
  paused: number
  updated_at: string
}

// ── DB init ───────────────────────────────────────────────

function ensureContextSyncTable(): void {
  const db = getDatabase()
  db.exec(`
    CREATE TABLE IF NOT EXISTS context_sync_state (
      session_id TEXT PRIMARY KEY,
      jsonl_path TEXT NOT NULL,
      messages_captured INTEGER NOT NULL DEFAULT 0,
      last_user_uuid TEXT NOT NULL DEFAULT '',
      paused INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL
    )
  `)
}

function getState(sessionId: string): ContextSyncState | null {
  const db = getDatabase()
  return db.prepare('SELECT * FROM context_sync_state WHERE session_id = ?').get(sessionId) as ContextSyncState | null
}

function upsertState(state: ContextSyncState): void {
  const db = getDatabase()
  db.prepare(`
    INSERT INTO context_sync_state (session_id, jsonl_path, messages_captured, last_user_uuid, paused, updated_at)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(session_id) DO UPDATE SET
      messages_captured = excluded.messages_captured,
      last_user_uuid = excluded.last_user_uuid,
      paused = excluded.paused,
      updated_at = excluded.updated_at
  `).run(state.session_id, state.jsonl_path, state.messages_captured, state.last_user_uuid, state.paused, state.updated_at)
}

// ── JSONL parsing ─────────────────────────────────────────

function parseJsonl(filePath: string): TranscriptMessage[] {
  const raw = readFileSync(filePath, 'utf-8')
  const messages: TranscriptMessage[] = []
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue
    try {
      messages.push(JSON.parse(line))
    } catch { /* skip malformed lines */ }
  }
  return messages
}

function extractUserText(content: string | ContentBlock[] | undefined): string | null {
  if (!content) return null

  // Strip file-path metadata: [Image source: ...] and [Image: source: ...]
  const stripSourceMeta = (t: string): string =>
    t.replace(/\[Image[: ]*source:\s*[^\]]+\]/g, '').trim()

  // Strip image number markers: [Image #N]
  const stripImageMarkers = (t: string): string =>
    t.replace(/\[Image[: ]*#\d+\]\s*/g, '').trim()

  if (typeof content === 'string') {
    // Skip system injections and meta messages
    if (content.startsWith('<system-reminder') || content.startsWith('<local-command')) return null
    if (content.startsWith('<command-name>') || content.startsWith('<command-message>')) return null
    if (content.startsWith('<task-notification>')) return null
    if (content.startsWith('This session is being continued')) return null
    // Plain string content never has actual image blocks → strip everything
    const stripped = stripImageMarkers(stripSourceMeta(content))
    return stripped || null
  }
  if (!Array.isArray(content)) return null

  // Check if this message actually contains image data blocks.
  // If yes, keep [Image #N] markers so the UI can render them.
  // If no, strip them (they're just text references to older images).
  const hasImageBlocks = content.some((b) => b.type === 'image' && b.source?.data)

  const parts: string[] = []
  for (const block of content) {
    if (block.type === 'text' && block.text) {
      let cleaned = stripSourceMeta(block.text).trim()
      if (!hasImageBlocks) {
        cleaned = stripImageMarkers(cleaned)
      }
      if (cleaned) parts.push(cleaned)
    }
  }
  return parts.join('\n').trim() || null
}

interface ExtractedUserMessage {
  uuid: string
  text: string
  timestamp: string
}

// Note: assistant response extraction lives in context/jsonl-reader.ts now.
// It's used on-demand by the summarizer — we don't persist it to the DB.

function extractUserMessages(messages: TranscriptMessage[]): ExtractedUserMessage[] {
  const seenUuids = new Set<string>()
  // Dedup by (parentUuid + content). Claude Code writes the same user message
  // multiple times with different UUIDs when tool use is interrupted/retried.
  const seenBranches = new Set<string>()
  const result: ExtractedUserMessage[] = []

  for (const msg of messages) {
    if (msg.type !== 'user') continue
    if (!msg.uuid || seenUuids.has(msg.uuid)) continue
    seenUuids.add(msg.uuid)

    const text = extractUserText(msg.message?.content)
    if (!text) continue
    // Skip very short messages (likely just commands)
    if (text.length < 5) continue

    // Branch-level dedup: same parent + same content → treat as duplicate
    const branchKey = `${msg.parentUuid || 'root'}::${text.slice(0, 200)}`
    if (seenBranches.has(branchKey)) continue
    seenBranches.add(branchKey)

    result.push({
      uuid: msg.uuid,
      text: text.slice(0, MAX_QUERY_CHARS),
      timestamp: msg.timestamp,
    })
  }

  return result
}

// ── Handler ───────────────────────────────────────────────

export async function handleContextSync(req: Request, res: Response): Promise<void> {
  const { jsonlPath } = req.body as { jsonlPath?: string }

  if (!jsonlPath || !existsSync(jsonlPath)) {
    res.status(400).json({ error: 'jsonlPath is required and must exist' })
    return
  }

  ensureContextSyncTable()

  const messages = parseJsonl(jsonlPath)
  if (messages.length === 0) {
    res.status(400).json({ error: 'Empty or invalid JSONL' })
    return
  }

  // Skip subagent/sidechain sessions
  const firstMsg = messages.find((m) => m.sessionId) as TranscriptMessage | undefined
  if ((firstMsg as any)?.isSidechain === true || jsonlPath.includes('/subagents/')) {
    res.json({ status: 'skipped', reason: 'subagent session' })
    return
  }

  const sessionId = firstMsg?.sessionId || 'unknown'

  const result = await withLock(sessionId, async () => {
    return _doContextSync(messages, sessionId, jsonlPath)
  })
  res.json(result)
}

// Per-session lock to prevent concurrent syncs
const locks = new Map<string, Promise<void>>()
function withLock<T>(sessionId: string, fn: () => Promise<T>): Promise<T> {
  const prev = locks.get(sessionId) || Promise.resolve()
  const next = prev.then(fn, fn)
  const cleanup = next.then(() => {}, () => {})
  locks.set(sessionId, cleanup)
  cleanup.then(() => { if (locks.get(sessionId) === cleanup) locks.delete(sessionId) })
  return next
}

async function _doContextSync(
  messages: TranscriptMessage[],
  sessionId: string,
  jsonlPath: string,
): Promise<Record<string, unknown>> {
  // Check file age
  const existingState = getState(sessionId)
  if (!existingState) {
    try {
      const fileMtime = statSync(jsonlPath).mtimeMs
      if (Date.now() - fileMtime > getSyncMaxAgeDays() * 24 * 60 * 60 * 1000) {
        return { status: 'skipped', reason: 'file too old' }
      }
    } catch { /* proceed */ }
  }

  const allUserMsgs = extractUserMessages(messages)
  if (allUserMsgs.length === 0) {
    return { status: 'no_messages', sessionId }
  }

  let state = existingState
  if (state?.paused) {
    return { status: 'paused', sessionId, messagesCaptured: state.messages_captured }
  }

  // Determine new messages since last sync
  let newMessages: ExtractedUserMessage[]
  if (state?.last_user_uuid) {
    const lastIdx = allUserMsgs.findIndex((m) => m.uuid === state!.last_user_uuid)
    if (lastIdx >= 0) {
      newMessages = allUserMsgs.slice(lastIdx + 1)
    } else {
      newMessages = allUserMsgs.length > (state.messages_captured || 0)
        ? allUserMsgs.slice(state.messages_captured)
        : []
    }
  } else {
    newMessages = allUserMsgs
  }

  if (newMessages.length === 0) {
    // Still check if we need to summarize — there may be unsummarized messages
    // even though nothing new arrived in this tick.
    checkAndSummarize('claude_code', sessionId).catch((err) => {
      console.error('[context-sync] summarize error:', err)
    })
    return { status: 'up_to_date', sessionId, messagesCaptured: allUserMsgs.length }
  }

  // Batch limit
  const batch = newMessages.slice(0, BATCH_SIZE)

  // Extract and save any inline images (base64 → disk cache)
  for (const msg of messages) {
    if (msg.type !== 'user') continue
    const content = msg.message?.content
    if (Array.isArray(content) && content.some((b) => b.type === 'image')) {
      extractAndSaveImages(content, sessionId)
    }
  }

  // Pre-fetch existing contents for this session to avoid duplicate saves.
  // Claude Code sometimes writes the same user message multiple times in JSONL
  // (interrupted retries, branching conversations, session resume with new UUIDs).
  const db = getDatabase()
  const existingRows = db
    .prepare(`SELECT content FROM context_captures WHERE agent_kind = 'claude_code' AND session_id = ? AND capture_type = 'user_message'`)
    .all(sessionId) as Array<{ content: string }>
  const existingContents = new Set(existingRows.map((r) => r.content))

  // Save user messages only. Assistant responses are NOT persisted —
  // the summarizer reads them on-demand from the source JSONL when needed.
  let savedCount = 0
  for (const msg of batch) {
    if (existingContents.has(msg.text)) continue
    saveCapture({
      agentKind: 'claude_code',
      sessionId,
      captureType: 'user_message',
      content: msg.text,
      weight: 1.0,
      timestamp: msg.timestamp,
      metadata: { uuid: msg.uuid, syncedAt: new Date().toISOString() },
    })
    existingContents.add(msg.text)
    savedCount++
  }

  incrementStat('context_syncs')
  incrementStat('user_messages_captured', savedCount)
  setTimestampStat('last_sync_at')

  // Update sync state
  const processedUpTo = batch[batch.length - 1]
  const totalCaptured = allUserMsgs.indexOf(processedUpTo) + 1

  const newState: ContextSyncState = {
    session_id: sessionId,
    jsonl_path: jsonlPath,
    messages_captured: totalCaptured,
    last_user_uuid: processedUpTo.uuid,
    paused: 0,
    updated_at: new Date().toISOString(),
  }
  upsertState(newState)

  // Trigger summarization (fire-and-forget, don't block the response)
  checkAndSummarize('claude_code', sessionId).catch((err) => {
    console.error('[context-sync] summarize error:', err)
  })

  const hasMore = newMessages.length > BATCH_SIZE
  return {
    status: hasMore ? 'syncing' : 'synced',
    sessionId,
    messagesCaptured: totalCaptured,
    newMessages: savedCount,
    skippedDuplicates: batch.length - savedCount,
    remaining: hasMore ? newMessages.length - BATCH_SIZE : 0,
  }
}

// ── Status endpoint ───────────────────────────────────────

export function handleContextSyncStatus(_req: Request, res: Response): void {
  ensureContextSyncTable()
  const db = getDatabase()
  const states = db.prepare('SELECT * FROM context_sync_state ORDER BY updated_at DESC').all() as ContextSyncState[]
  res.json({ sessions: states })
}

// ── Pause / Resume ────────────────────────────────────────

export function handleContextSyncPause(req: Request, res: Response): void {
  const { sessionId } = req.params
  const { paused } = req.body as { paused: boolean }
  ensureContextSyncTable()
  const state = getState(sessionId)
  if (!state) { res.status(404).json({ error: 'Session not found' }); return }
  const db = getDatabase()
  db.prepare('UPDATE context_sync_state SET paused = ?, updated_at = ? WHERE session_id = ?')
    .run(paused ? 1 : 0, new Date().toISOString(), sessionId)
  res.json({ sessionId, paused })
}

// ── Reset ─────────────────────────────────────────────────

export function handleContextSyncReset(req: Request, res: Response): void {
  const { sessionId } = req.params
  ensureContextSyncTable()
  const state = getState(sessionId)
  if (!state) { res.status(404).json({ error: 'Session not found' }); return }
  const db = getDatabase()
  db.prepare("UPDATE context_sync_state SET messages_captured = 0, last_user_uuid = '', updated_at = ? WHERE session_id = ?")
    .run(new Date().toISOString(), sessionId)
  // Also delete captured user_messages for this session
  db.prepare("DELETE FROM context_captures WHERE agent_kind = 'claude_code' AND session_id = ?").run(sessionId)
  res.json({ sessionId, status: 'reset' })
}

// ── Delete ────────────────────────────────────────────────

export function handleContextSyncDelete(req: Request, res: Response): void {
  const { sessionId } = req.params
  ensureContextSyncTable()
  const state = getState(sessionId)
  if (!state) { res.status(404).json({ error: 'Session not found' }); return }
  const db = getDatabase()
  db.prepare("DELETE FROM context_captures WHERE agent_kind = 'claude_code' AND session_id = ?").run(sessionId)
  db.prepare('DELETE FROM context_sync_state WHERE session_id = ?').run(sessionId)
  res.json({ sessionId, status: 'deleted' })
}

// ── Scan ──────────────────────────────────────────────────

interface ScannedSession {
  sessionId: string
  projectDir: string
  jsonlPath: string
  sizeBytes: number
  modifiedAt: string
  synced: boolean
  messagesCaptured: number
}

export function handleContextSyncScan(_req: Request, res: Response): void {
  ensureContextSyncTable()
  const home = process.env.HOME || ''
  const claudeDir = `${home}/.claude/projects`

  const sessions: ScannedSession[] = []

  let projectDirs: string[]
  try {
    projectDirs = readdirSync(claudeDir, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
  } catch {
    res.json({ sessions: [] })
    return
  }

  for (const dir of projectDirs) {
    const fullDir = join(claudeDir, dir)
    let files: string[]
    try {
      files = readdirSync(fullDir).filter((f) => f.endsWith('.jsonl'))
    } catch { continue }

    for (const file of files) {
      const jsonlPath = join(fullDir, file)
      try {
        const stat = statSync(jsonlPath)
        const head = readFileSync(jsonlPath, { encoding: 'utf-8', flag: 'r' }).slice(0, 500)
        const firstLine = head.split('\n')[0]
        let sessionId = file.replace('.jsonl', '')
        try {
          const parsed = JSON.parse(firstLine)
          if (parsed.sessionId) sessionId = parsed.sessionId
        } catch { /* use filename */ }

        // Skip subagent directories
        if (dir === 'subagents' || jsonlPath.includes('/subagents/')) continue

        const syncState = getState(sessionId)
        sessions.push({
          sessionId,
          projectDir: dir.replace(/^-/, '/').replace(/-/g, '/'),
          jsonlPath,
          sizeBytes: stat.size,
          modifiedAt: stat.mtime.toISOString(),
          synced: !!syncState,
          messagesCaptured: syncState?.messages_captured || 0,
        })
      } catch { continue }
    }
  }

  sessions.sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt))
  res.json({ sessions })
}
