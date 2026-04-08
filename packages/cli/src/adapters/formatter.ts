/**
 * Converts a ParsedSession into markdown documents.
 * No YAML frontmatter — Tiptap doesn't parse it.
 * No markdown tables — Tiptap StarterKit doesn't support them.
 */

import type { ParsedSession, ConversationTurn, ToolUsageMap, FileChange, ResponseBlock } from './types.js'

export interface FormattedDocument {
  title: string
  content: string
  isParent: boolean
}

export interface ChildDocRef {
  turnNumber: number
  title: string
  filename: string
}

// ── Helpers ──────────────────────────────────────────────────

function formatToolUsageList(usage: ToolUsageMap): string {
  const entries = Object.entries(usage).sort((a, b) => b[1] - a[1])
  if (entries.length === 0) return '*none*'
  const total = entries.reduce((s, [, c]) => s + c, 0)
  const lines: string[] = []
  for (const [name, count] of entries) {
    const pct = ((count / total) * 100).toFixed(1)
    lines.push(`- **${name}** — ${count} (${pct}%)`)
  }
  return lines.join('\n')
}

function formatToolUsageInline(usage: ToolUsageMap): string {
  const entries = Object.entries(usage).sort((a, b) => b[1] - a[1])
  if (entries.length === 0) return 'none'
  return entries.map(([name, count]) => `**${name}** ${count}`).join(' · ')
}

function formatTokens(input: number, output: number): string {
  const fmt = (n: number): string => {
    if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`
    if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`
    return String(n)
  }
  return `Input: **${fmt(input)}** · Output: **${fmt(output)}** · Total: **${fmt(input + output)}**`
}

function formatFileChanges(files: FileChange[]): string {
  if (files.length === 0) return ''
  const lines: string[] = []
  for (const f of files) {
    const shortPath = f.path.replace(/.*\/packages\//, 'packages/')
    const opSummary = summarizeOps(f.ops)
    lines.push(`- \`${shortPath}\` ${opSummary}`)
  }
  return lines.join('\n')
}

function summarizeOps(ops: string[]): string {
  const counts: Record<string, number> = {}
  for (const op of ops) {
    counts[op] = (counts[op] || 0) + 1
  }
  return Object.entries(counts)
    .map(([op, n]) => (n > 1 ? `[${op} x${n}]` : `[${op}]`))
    .join(' ')
}

function formatDate(iso: string): string {
  return iso.slice(0, 10)
}

function formatTimestamp(iso: string): string {
  return iso.slice(0, 16).replace('T', ' ')
}

function truncateQuery(query: string, maxLen = 60): string {
  const oneLine = query.replace(/\\/g, ' ').replace(/\s+/g, ' ').trim()
  return oneLine.length > maxLen ? oneLine.slice(0, maxLen) + '...' : oneLine
}

function deriveTurnTitle(turn: ConversationTurn): string {
  return truncateQuery(turn.userQuery, 50)
}

/**
 * Format response blocks into markdown with interleaved tool calls.
 */
function formatResponseBlocks(blocks: ResponseBlock[]): string {
  const lines: string[] = []
  // Collapse consecutive tool calls into one block
  let pendingTools: ResponseBlock[] = []

  const flushTools = () => {
    if (pendingTools.length === 0) return
    lines.push('')
    for (const t of pendingTools) {
      let detail = ''
      if (t.toolFile) {
        detail = ` \`${t.toolFile}\``
      } else if (t.toolCommand) {
        detail = ` \`${t.toolCommand}\``
      }
      lines.push(`- **${t.toolName}**${detail}`)
    }
    lines.push('')
    pendingTools = []
  }

  for (const block of blocks) {
    if (block.type === 'tool_call') {
      pendingTools.push(block)
    } else if (block.type === 'text' && block.text) {
      flushTools()
      lines.push(block.text)
      lines.push('')
    }
  }
  flushTools()

  return lines.join('\n').trim()
}

// ── Parent document ────────────────────────────────────────

export function formatParentDocument(session: ParsedSession): FormattedDocument {
  const sessionShort = session.meta.sessionId.slice(0, 8)
  const date = formatDate(session.meta.startedAt)
  const title = `Claude Code — ${date} — ${sessionShort}`
  const content = buildParentContent(session, title, [])
  return { title, content, isParent: true }
}

export function buildParentWithLinks(
  session: ParsedSession,
  childRefs: ChildDocRef[]
): string {
  const sessionShort = session.meta.sessionId.slice(0, 8)
  const date = formatDate(session.meta.startedAt)
  const title = `Claude Code — ${date} — ${sessionShort}`
  return buildParentContent(session, title, childRefs)
}

function buildParentContent(
  session: ParsedSession,
  title: string,
  childRefs: ChildDocRef[]
): string {
  const { meta, turns, totalToolUsage, totalFilesChanged } = session
  const lines: string[] = []

  lines.push(`# ${title}`)
  lines.push('')

  // Session info as plain text lines (no blockquote)
  lines.push(`**Model:** ${meta.model || 'unknown'}`)
  lines.push('')
  lines.push(`**Branch:** ${meta.branch || '-'}`)
  lines.push('')
  lines.push(`**Turns:** ${turns.length}`)
  lines.push('')
  lines.push(`**Project:** \`${meta.project || 'unknown'}\``)
  lines.push('')
  lines.push(`**Period:** ${formatTimestamp(meta.startedAt)} → ${meta.endedAt ? formatTimestamp(meta.endedAt) : '...'}`)
  lines.push('')

  // Token usage
  lines.push('## Token Usage')
  lines.push('')
  lines.push(formatTokens(meta.tokensInput, meta.tokensOutput))
  lines.push('')

  // Tool usage as bullet list (not table — Tiptap doesn't support tables)
  lines.push('## Tool Usage')
  lines.push('')
  lines.push(formatToolUsageList(totalToolUsage))
  lines.push('')

  // Conversation list (plain numbered list, no links — SPA can't handle markdown links)
  if (turns.length > 0) {
    lines.push('## Conversations')
    lines.push('')
    for (const turn of turns) {
      const ts = formatTimestamp(turn.timestamp)
      const turnTitle = deriveTurnTitle(turn)
      lines.push(`${turn.turnNumber}. **${turnTitle}** *(${ts})*`)
    }
    lines.push('')
  }

  // Files changed
  if (totalFilesChanged.length > 0) {
    lines.push('## Files Changed')
    lines.push('')
    lines.push(formatFileChanges(totalFilesChanged))
    lines.push('')
  }

  return lines.join('\n')
}

// ── Child document (per turn) ──────────────────────────────

export function formatTurnDocument(
  turn: ConversationTurn,
  meta: ParsedSession['meta']
): FormattedDocument {
  const title = deriveTurnTitle(turn)
  const lines: string[] = []

  lines.push(`# ${title}`)
  lines.push('')

  // Metadata as plain text lines
  lines.push(`**Turn ${turn.turnNumber}** · ${formatTimestamp(turn.timestamp)}`)
  lines.push('')
  lines.push(`**Tools:** ${formatToolUsageInline(turn.toolUsage)}`)
  lines.push('')
  lines.push(`**Tokens:** input ${turn.tokensInput.toLocaleString()} · output ${turn.tokensOutput.toLocaleString()}`)
  lines.push('')

  // User query
  lines.push('## Query')
  lines.push('')
  lines.push(turn.userQuery)
  lines.push('')

  // Response with interleaved tool calls
  if (turn.responseBlocks.length > 0) {
    lines.push('## Response')
    lines.push('')
    lines.push(formatResponseBlocks(turn.responseBlocks))
    lines.push('')
  }

  // Files changed
  if (turn.filesChanged.length > 0) {
    lines.push('## Files Changed')
    lines.push('')
    lines.push(formatFileChanges(turn.filesChanged))
    lines.push('')
  }

  return { title, content: lines.join('\n'), isParent: false }
}

// ── Single document (no split) ─────────────────────────────

export function formatSingleDocument(session: ParsedSession): FormattedDocument {
  const { meta, turns, totalToolUsage, totalFilesChanged } = session
  const sessionShort = meta.sessionId.slice(0, 8)
  const date = formatDate(meta.startedAt)
  const title = `Claude Code — ${date} — ${sessionShort}`

  const lines: string[] = []

  lines.push(`# ${title}`)
  lines.push('')
  lines.push(`**Model:** ${meta.model || 'unknown'} · **Branch:** ${meta.branch || '-'} · **Turns:** ${turns.length}`)
  lines.push('')
  lines.push(`**Project:** \`${meta.project || 'unknown'}\``)
  lines.push('')
  lines.push(`**Period:** ${formatTimestamp(meta.startedAt)} → ${meta.endedAt ? formatTimestamp(meta.endedAt) : '...'}`)
  lines.push('')
  lines.push(`**Tokens:** ${formatTokens(meta.tokensInput, meta.tokensOutput)}`)
  lines.push('')

  for (const turn of turns) {
    lines.push(`## ${turn.turnNumber}. ${deriveTurnTitle(turn)}`)
    lines.push('')
    lines.push(`*${formatTimestamp(turn.timestamp)}* · ${formatToolUsageInline(turn.toolUsage)}`)
    lines.push('')
    lines.push(`**Query:** ${turn.userQuery}`)
    lines.push('')
    if (turn.responseBlocks.length > 0) {
      lines.push(formatResponseBlocks(turn.responseBlocks))
      lines.push('')
    }
    if (turn.filesChanged.length > 0) {
      lines.push('**Files:**')
      lines.push(formatFileChanges(turn.filesChanged))
      lines.push('')
    }
  }

  if (totalFilesChanged.length > 0) {
    lines.push('## All Files Changed')
    lines.push('')
    lines.push(formatFileChanges(totalFilesChanged))
    lines.push('')
  }

  lines.push('## Tool Usage')
  lines.push('')
  lines.push(formatToolUsageList(totalToolUsage))
  lines.push('')

  return { title, content: lines.join('\n'), isParent: true }
}
