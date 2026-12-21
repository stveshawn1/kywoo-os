/**
 * On-demand JSONL reader for agent sessions.
 *
 * Lets the summarizer pair user_message captures with their corresponding
 * assistant responses WITHOUT needing to persist assistant text in the DB.
 *
 * The jsonl_path for each session is already tracked in context_sync_state
 * (written by context-sync.ts when ingesting). This module simply re-reads
 * that file on demand.
 */

import { readFileSync, existsSync } from 'fs'
import { getDatabase } from '../storage/sessions.js'

// ── Types ─────────────────────────────────────────────────

interface ContentBlock {
  type: string
  text?: string
  name?: string
  input?: Record<string, unknown>
  is_error?: boolean
}

interface TranscriptMessage {
  type: string
  uuid: string
  parentUuid?: string | null
  timestamp: string
  sessionId?: string
  message?: {
    content?: string | ContentBlock[]
  }
}

export interface AssistantTurnSummary {
  text: string          // Assistant text response (concatenated text blocks), capped
  toolNames: string[]   // Tool names called in this turn
  toolFiles: string[]   // Files modified (Edit/Write)
  hadError: boolean     // Whether any tool_result reported an error
}

// ── Helpers ───────────────────────────────────────────────

function getSessionJsonlPath(sessionId: string): string | null {
  const db = getDatabase()
  const row = db
    .prepare('SELECT jsonl_path FROM context_sync_state WHERE session_id = ?')
    .get(sessionId) as { jsonl_path: string } | undefined
  return row?.jsonl_path ?? null
}

function parseJsonl(filePath: string): TranscriptMessage[] {
  try {
    const raw = readFileSync(filePath, 'utf-8')
    const messages: TranscriptMessage[] = []
    for (const line of raw.split('\n')) {
      if (!line.trim()) continue
      try {
        messages.push(JSON.parse(line))
      } catch { /* skip malformed */ }
    }
    return messages
  } catch {
    return []
  }
}

/** Extract the assistant turn that follows a given user UUID. */
function extractTurnAfter(
  messages: TranscriptMessage[],
  userUuid: string,
  nextUserUuid: string | null,
  capChars: number,
): AssistantTurnSummary | null {
  const startIdx = messages.findIndex((m) => m.uuid === userUuid)
  if (startIdx < 0) return null
  const endIdx = nextUserUuid
    ? messages.findIndex((m, i) => i > startIdx && m.uuid === nextUserUuid)
    : messages.length

  const textParts: string[] = []
  const toolNames: string[] = []
  const toolFiles: string[] = []
  let hadError = false

  const effectiveEnd = endIdx >= 0 ? endIdx : messages.length

  for (let i = startIdx + 1; i < effectiveEnd; i++) {
    const m = messages[i]
    const content = m.message?.content
    if (!Array.isArray(content)) continue

    if (m.type === 'assistant') {
      for (const block of content) {
        if (block.type === 'text' && block.text) {
          textParts.push(block.text)
        } else if (block.type === 'tool_use' && block.name) {
          toolNames.push(block.name)
          const fp = block.input?.file_path as string | undefined
          if (fp && (block.name === 'Edit' || block.name === 'Write' || block.name === 'NotebookEdit')) {
            toolFiles.push(fp.replace(/.*\/packages\//, 'packages/').slice(0, 100))
          }
        }
      }
    } else if (m.type === 'user') {
      for (const block of content) {
        if (block.type === 'tool_result' && block.is_error) hadError = true
      }
    }
  }

  let text = textParts.join('\n').trim()
  if (text.length > capChars) {
    text = text.slice(0, capChars) + '\n[…truncated]'
  }

  if (!text && toolNames.length === 0) return null
  return { text, toolNames, toolFiles, hadError }
}

// ── Public API ────────────────────────────────────────────

/**
 * Read the JSONL for a session and produce a map of user UUID → assistant turn.
 * Only includes entries for the given userUuids (others are skipped).
 *
 * Returns an empty map if the JSONL file is missing or the session isn't tracked.
 */
export function getAssistantTurnsForSession(
  sessionId: string,
  userUuids: string[],
  capChars: number,
): Map<string, AssistantTurnSummary> {
  const result = new Map<string, AssistantTurnSummary>()
  if (userUuids.length === 0) return result

  const jsonlPath = getSessionJsonlPath(sessionId)
  if (!jsonlPath || !existsSync(jsonlPath)) return result

  const messages = parseJsonl(jsonlPath)
  if (messages.length === 0) return result

  // Build an ordered list of user UUIDs as they appear in the JSONL
  const orderedUserUuids: string[] = []
  for (const m of messages) {
    if (m.type === 'user' && m.uuid) orderedUserUuids.push(m.uuid)
  }

  const wanted = new Set(userUuids)
  for (let i = 0; i < orderedUserUuids.length; i++) {
    const uuid = orderedUserUuids[i]
    if (!wanted.has(uuid)) continue
    const nextUuid = i + 1 < orderedUserUuids.length ? orderedUserUuids[i + 1] : null
    const turn = extractTurnAfter(messages, uuid, nextUuid, capChars)
    if (turn) result.set(uuid, turn)
  }

  return result
}
