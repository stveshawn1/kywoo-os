/**
 * Claude Code transcript adapter.
 * Parses .jsonl transcript files into structured conversation data.
 */

import { readFileSync } from 'fs'
import type {
  ParsedSession,
  ConversationTurn,
  ToolUsageMap,
  FileChange,
  AdapterMeta,
} from './types.js'

// ── JSONL message types ────────────────────────────────────

interface TranscriptMessage {
  type: string
  uuid: string
  timestamp: string
  parentUuid?: string | null
  sessionId?: string
  cwd?: string
  version?: string
  gitBranch?: string
  message?: {
    role?: string
    content?: string | ContentBlock[]
    model?: string
    usage?: TokenUsage
  }
  // tool_use fields (not used as standalone — embedded in assistant content)
  name?: string
  input?: Record<string, unknown>
  output?: unknown
}

interface ContentBlock {
  type: string
  text?: string
  thinking?: string
  name?: string
  id?: string
  input?: Record<string, unknown>
}

interface TokenUsage {
  input_tokens?: number
  output_tokens?: number
  cache_read_input_tokens?: number
  cache_creation_input_tokens?: number
}

// ── Parser ─────────────────────────────────────────────────

export function parseClaudeTranscript(filePath: string): ParsedSession {
  const raw = readFileSync(filePath, 'utf-8')
  const lines = raw.split('\n').filter((l) => l.trim())
  const messages: TranscriptMessage[] = []

  for (const line of lines) {
    try {
      messages.push(JSON.parse(line) as TranscriptMessage)
    } catch {
      // skip malformed lines
    }
  }

  // Extract metadata from first meaningful message
  const firstMsg = messages.find((m) => m.sessionId)
  const sessionId = firstMsg?.sessionId || 'unknown'
  const cwd = firstMsg?.cwd || ''
  const branch = firstMsg?.gitBranch || ''

  // Collect user messages (real user input, not system/command)
  // Deduplicate: Claude Code replays earlier messages on context compaction/resume.
  // Use UUID to deduplicate, and also skip messages that start with system tags.
  const seenUuids = new Set<string>()
  const userMessages: TranscriptMessage[] = []
  for (const msg of messages) {
    if (msg.type !== 'user') continue
    // Deduplicate by UUID
    if (seenUuids.has(msg.uuid)) continue
    seenUuids.add(msg.uuid)
    const content = msg.message?.content
    if (typeof content !== 'string') continue
    // Skip system commands (/compact, /context, etc.) and HTML tags
    if (content.startsWith('<')) continue
    // Skip "This session is being continued" messages (context resume)
    if (content.startsWith('This session is being continued')) continue
    if (content.length < 5) continue
    userMessages.push(msg)
  }

  // Collect all assistant messages in order (deduplicated)
  const seenAssistantUuids = new Set<string>()
  const assistantMessages: TranscriptMessage[] = messages.filter((m) => {
    if (m.type !== 'assistant' || !m.message?.content) return false
    if (seenAssistantUuids.has(m.uuid)) return false
    seenAssistantUuids.add(m.uuid)
    return true
  })

  // Group: each user message starts a turn; collect assistant messages until next user message
  const turns: ConversationTurn[] = []
  let model = ''
  let totalInputTokens = 0
  let totalOutputTokens = 0

  for (let i = 0; i < userMessages.length; i++) {
    const userMsg = userMessages[i]
    const nextUserMsg = userMessages[i + 1]
    const userTs = new Date(userMsg.timestamp).getTime()
    const nextUserTs = nextUserMsg
      ? new Date(nextUserMsg.timestamp).getTime()
      : Infinity

    // Find assistant messages between this user msg and the next
    const turnAssistants = assistantMessages.filter((a) => {
      const ts = new Date(a.timestamp).getTime()
      return ts >= userTs && ts < nextUserTs
    })

    const textParts: string[] = []
    const responseBlocks: import('./types.js').ResponseBlock[] = []
    const toolUsage: ToolUsageMap = {}
    const filesChanged = new Map<string, string[]>()
    let turnInputTokens = 0
    let turnOutputTokens = 0

    for (const aMsg of turnAssistants) {
      const content = aMsg.message?.content
      if (!Array.isArray(content)) continue

      // Extract model from first assistant message that has it
      if (!model && aMsg.message?.model) {
        model = aMsg.message.model
      }

      // Token usage
      const usage = aMsg.message?.usage
      if (usage) {
        const inp =
          (usage.input_tokens || 0) +
          (usage.cache_read_input_tokens || 0) +
          (usage.cache_creation_input_tokens || 0)
        turnInputTokens += inp
        turnOutputTokens += usage.output_tokens || 0
      }

      for (const block of content) {
        if (block.type === 'text' && block.text) {
          textParts.push(block.text)
          responseBlocks.push({ type: 'text', text: block.text })
        } else if (block.type === 'tool_use' && block.name) {
          // Count tool usage
          toolUsage[block.name] = (toolUsage[block.name] || 0) + 1

          // Build tool call block
          const toolBlock: import('./types.js').ResponseBlock = {
            type: 'tool_call',
            toolName: block.name,
          }
          if (block.input?.file_path) {
            toolBlock.toolFile = (block.input.file_path as string)
              .replace(/.*\/packages\//, 'packages/')
          }
          if (block.name === 'Bash' && block.input?.command) {
            toolBlock.toolCommand = (block.input.command as string).slice(0, 80)
          }
          responseBlocks.push(toolBlock)

          // Track file changes for Edit/Write
          if (
            (block.name === 'Edit' || block.name === 'Write') &&
            block.input?.file_path
          ) {
            const fp = block.input.file_path as string
            const existing = filesChanged.get(fp) || []
            existing.push(block.name)
            filesChanged.set(fp, existing)
          }
        }
        // Skip thinking blocks
      }
    }

    totalInputTokens += turnInputTokens
    totalOutputTokens += turnOutputTokens

    const userQuery = userMsg.message?.content as string
    const assistantText = textParts.join('\n\n').trim()

    // Only include turns with actual content
    if (!assistantText && filesChanged.size === 0) continue

    const fileChangesList: FileChange[] = []
    for (const [path, ops] of filesChanged) {
      fileChangesList.push({ path, ops })
    }

    turns.push({
      turnNumber: turns.length + 1,
      userQuery,
      assistantText,
      responseBlocks,
      timestamp: userMsg.timestamp,
      toolUsage,
      filesChanged: fileChangesList,
      tokensInput: turnInputTokens,
      tokensOutput: turnOutputTokens,
    })
  }

  // Aggregate total tool usage and file changes
  const totalToolUsage: ToolUsageMap = {}
  const allFilesMap = new Map<string, string[]>()

  for (const turn of turns) {
    for (const [tool, count] of Object.entries(turn.toolUsage)) {
      totalToolUsage[tool] = (totalToolUsage[tool] || 0) + count
    }
    for (const fc of turn.filesChanged) {
      const existing = allFilesMap.get(fc.path) || []
      existing.push(...fc.ops)
      allFilesMap.set(fc.path, existing)
    }
  }

  const totalFilesChanged: FileChange[] = []
  for (const [path, ops] of allFilesMap) {
    totalFilesChanged.push({ path, ops })
  }

  const timestamps = messages
    .filter((m) => m.timestamp)
    .map((m) => m.timestamp)
  const startedAt = timestamps[0] || new Date().toISOString()
  const endedAt = timestamps[timestamps.length - 1] || startedAt

  const meta: AdapterMeta = {
    source: 'claude-code',
    sessionId,
    model,
    project: cwd,
    branch,
    startedAt,
    endedAt,
    tokensInput: totalInputTokens,
    tokensOutput: totalOutputTokens,
  }

  return { meta, turns, totalToolUsage, totalFilesChanged }
}
