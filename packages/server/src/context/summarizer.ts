import { getRecentCaptures, saveCapture, type CaptureRecord } from './capture.js'
import { getAssistantTurnsForSession } from './jsonl-reader.js'
import {
  incrementStat,
  addFloatStat,
  setTimestampStat,
  estimateCost,
  getTimestampStat,
} from '../dejavu/stats.js'
import { getConfig, type PromptStyle } from '../dejavu/config.js'

// ── Turn pairing ──────────────────────────────────────────

interface Turn {
  userText: string          // What the user said (truncated to ~500 chars during sync)
  userTimestamp: string     // When the user said it
  userUuid: string          // UUID for pairing
  assistantText: string | null  // Full assistant response (capped at config.summaryAssistantCapChars)
  toolNames: string[]
  toolFiles: string[]
  hadError: boolean
}

/** Pair user_message captures with their assistant turns, read from the session's JSONL on-demand.
 *  Assistant turns are NOT persisted in the DB — we extract them here just for the LLM prompt. */
function pairTurns(
  sessionId: string,
  userCaptures: CaptureRecord[],
  assistantCapChars: number,
  includeAssistant: boolean,
): Turn[] {
  // Collect user UUIDs from capture metadata
  const userUuids: string[] = []
  const uuidByCaptureId = new Map<string, string>()
  for (const u of userCaptures) {
    let uuid = ''
    try {
      uuid = u.metadataJson ? (JSON.parse(u.metadataJson) as { uuid?: string }).uuid || '' : ''
    } catch { /* */ }
    if (uuid) {
      userUuids.push(uuid)
      uuidByCaptureId.set(u.id, uuid)
    }
  }

  // Only re-parse JSONL if we actually need assistant turns (saves I/O)
  const assistantMap = includeAssistant
    ? getAssistantTurnsForSession(sessionId, userUuids, assistantCapChars)
    : new Map()

  const turns: Turn[] = []
  for (const u of userCaptures) {
    const userUuid = uuidByCaptureId.get(u.id) || ''
    const a = userUuid ? assistantMap.get(userUuid) : undefined

    turns.push({
      userText: u.content,
      userTimestamp: u.timestamp,
      userUuid,
      assistantText: a?.text || null,
      toolNames: a?.toolNames || [],
      toolFiles: a?.toolFiles || [],
      hadError: !!a?.hadError,
    })
  }

  return turns
}

// ── Prompt builders ───────────────────────────────────────

function formatTurn(turn: Turn, showAssistant: boolean, idx: number): string {
  const time = turn.userTimestamp.slice(11, 16)
  const lines: string[] = [`[Turn ${idx + 1} @ ${time}]`, `USER: ${turn.userText}`]

  if (showAssistant && turn.assistantText) {
    lines.push(`ASSISTANT: ${turn.assistantText}`)
    if (turn.toolNames.length > 0) {
      const tools = turn.toolNames.join(', ')
      const files = turn.toolFiles.length > 0 ? ` | files: ${turn.toolFiles.join(', ')}` : ''
      const err = turn.hadError ? ' | ERROR' : ''
      lines.push(`TOOLS: ${tools}${files}${err}`)
    }
  } else if (showAssistant) {
    if (turn.toolNames.length > 0) {
      lines.push(`TOOLS: ${turn.toolNames.join(', ')}${turn.hadError ? ' | ERROR' : ''}`)
    } else {
      lines.push(`ASSISTANT: [no response captured]`)
    }
  }
  // For context-only turns (older window), only show the user query

  return lines.join('\n')
}

interface PromptBundle {
  system: string
  user: string
}

function buildPromptHighlights(contextTurns: Turn[], focusTurns: Turn[]): PromptBundle {
  const blocks: string[] = []
  contextTurns.forEach((t, i) => blocks.push(formatTurn(t, false, i)))
  focusTurns.forEach((t, i) => blocks.push(formatTurn(t, true, contextTurns.length + i)))

  return {
    system:
      "You are an editor who picks out the most information-rich moments from a user-AI coding session. You write neutral, factual prose. Critically: detect the language the user writes in (Chinese, English, Japanese, etc.) and write your output in that same language.",
    user: `Below is a recent slice of conversation between a user and an AI coding assistant.
The earlier turns are shown without assistant responses (context only).
The later turns include the full assistant response so you can see what actually happened.

${blocks.join('\n\n')}

Pick 2-4 moments from this slice worth remembering. Each moment should be 1-2 short sentences.

Good moments include:
- A clear decision the user made (or reversed)
- A specific thing the agent did and the result it produced
- An error or correction (agent did X, user said it was wrong, agent did Y)
- A surprise discovery or unexpected finding
- A pattern across multiple turns (the user kept asking about X)

Bad moments to avoid:
- "The user asked about X" (too vague)
- Emotional labels like "decisive", "frustrated", "thoughtful"
- Generic summaries like "the user is planning..."
- Restating what was said without adding context

Output: just the moments, no headers or bullet markers, blank line between them.
Write in the same language the user uses in this conversation.`,
  }
}

function buildPromptNarrative(contextTurns: Turn[], focusTurns: Turn[]): PromptBundle {
  const blocks: string[] = []
  contextTurns.forEach((t, i) => blocks.push(formatTurn(t, false, i)))
  focusTurns.forEach((t, i) => blocks.push(formatTurn(t, true, contextTurns.length + i)))

  return {
    system:
      "You are a quiet observer who narrates what happened in a user-AI coding session in plain prose. Detect the language the user writes in and respond in that same language.",
    user: `Below is a recent slice of conversation between a user and an AI coding assistant.

${blocks.join('\n\n')}

Write a 150-300 word narrative paragraph describing what happened in this slice, in chronological order. Focus on concrete actions and results. Skip turns that have no information value. If a turn produced an error, a back-and-forth, or a clear decision, mention it specifically.

Do NOT use headers, bullet points, or labels like "intent" / "decision" / "emotion". Just plain prose. Write in the same language the user uses.`,
  }
}

function buildPromptMinimal(contextTurns: Turn[], focusTurns: Turn[]): PromptBundle {
  const blocks: string[] = []
  contextTurns.forEach((t, i) => blocks.push(formatTurn(t, false, i)))
  focusTurns.forEach((t, i) => blocks.push(formatTurn(t, true, contextTurns.length + i)))

  return {
    system:
      "You record facts about user-AI interactions, one line per turn. Detect the language the user writes in and respond in that same language.",
    user: `${blocks.join('\n\n')}

For each meaningful turn write one line in the format:
- user did X → agent did Y → result Z

Skip turns with no information (greetings, clarifications, repeated questions). Maximum 40 chars per line side. Write in the same language the user uses.`,
  }
}

function buildPrompt(style: PromptStyle, contextTurns: Turn[], focusTurns: Turn[]): PromptBundle {
  switch (style) {
    case 'narrative': return buildPromptNarrative(contextTurns, focusTurns)
    case 'minimal': return buildPromptMinimal(contextTurns, focusTurns)
    case 'highlights':
    default: return buildPromptHighlights(contextTurns, focusTurns)
  }
}

// ── Summarize ─────────────────────────────────────────────

/** Hard safety cap on total prompt size. Haiku's context window is ~200k tokens
 *  (~800k chars). We stay well under that so the fixed prompt scaffolding +
 *  user text + system prompt all fit comfortably. */
const MAX_TOTAL_PROMPT_CHARS = 150_000

/** If the prompt would exceed the budget, progressively shorten assistant text
 *  across focus turns (longest first) until it fits. */
function budgetPromptSize(focusTurns: Turn[]): Turn[] {
  const fixedPerTurn = 120 // rough overhead for headers and user text
  const usage = (t: Turn) =>
    (t.assistantText?.length || 0) + t.userText.length + fixedPerTurn
  let total = focusTurns.reduce((s, t) => s + usage(t), 0)
  if (total <= MAX_TOTAL_PROMPT_CHARS) return focusTurns

  // Clone so we don't mutate the caller's turns
  const copy: Turn[] = focusTurns.map((t) => ({ ...t }))
  // Iteratively truncate the longest assistantText by 20% until within budget
  // (or until we've collapsed everything to just tool summaries).
  let guard = 20
  while (total > MAX_TOTAL_PROMPT_CHARS && guard-- > 0) {
    const longest = copy.reduce((a, b) => ((a.assistantText?.length || 0) >= (b.assistantText?.length || 0) ? a : b))
    if (!longest.assistantText) break
    const targetLen = Math.floor(longest.assistantText.length * 0.8)
    if (targetLen < 200) {
      longest.assistantText = '[response omitted due to size budget]'
    } else {
      longest.assistantText = longest.assistantText.slice(0, targetLen) + '\n[…truncated]'
    }
    total = copy.reduce((s, t) => s + usage(t), 0)
  }
  return copy
}

export async function summarizeTurns(turns: Turn[], focusCount: number, style: PromptStyle): Promise<string> {
  const { internalLLMCall } = await import('../llm/sdk-client.js')

  // turns are ordered oldest → newest. focusCount = the most recent N that include assistant text.
  const splitIdx = Math.max(0, turns.length - focusCount)
  const contextTurns = turns.slice(0, splitIdx)
  const focusTurns = budgetPromptSize(turns.slice(splitIdx))

  const prompt = buildPrompt(style, contextTurns, focusTurns)

  const model = 'claude-haiku-4-5-20251001'
  const result = await internalLLMCall({
    prompt: prompt.user,
    systemPrompt: prompt.system,
    model,
  })

  // Track cost — input is the full prompt + system prompt
  const inputChars = prompt.user.length + prompt.system.length
  const cost = estimateCost(model, inputChars, result.length)
  addFloatStat('summary_cost_usd', cost)

  return result
}

// ── Per-session lock (prevents concurrent summarize calls from racing) ──

const summarizeLocks = new Map<string, Promise<void>>()

function withSummarizeLock<T>(sessionId: string, fn: () => Promise<T>): Promise<T> {
  const prev = summarizeLocks.get(sessionId) || Promise.resolve()
  const next = prev.then(fn, fn)
  const cleanup = next.then(() => {}, () => {})
  summarizeLocks.set(sessionId, cleanup)
  cleanup.then(() => {
    if (summarizeLocks.get(sessionId) === cleanup) summarizeLocks.delete(sessionId)
  })
  return next
}

// ── Auto-summarize when enough captures accumulate ────────

export async function checkAndSummarize(agentKind: string, sessionId: string): Promise<void> {
  // Serialize per-session to avoid race conditions where two concurrent syncs
  // both see the same unsummarized count and both generate a summary from the
  // same batch.
  return withSummarizeLock(`${agentKind}::${sessionId}`, () => _doSummarize(agentKind, sessionId))
}

function getUuid(c: CaptureRecord): string | null {
  try {
    return c.metadataJson ? (JSON.parse(c.metadataJson) as { uuid?: string }).uuid || null : null
  } catch {
    return null
  }
}

async function _doSummarize(agentKind: string, sessionId: string): Promise<void> {
  const config = getConfig()
  const batchSize = config.summaryBatchSize

  // Pull ALL user_messages for this session (session-scoped query).
  // getRecentCaptures returns DESC by timestamp → reverse to ASC for chronological ordering.
  const sessionUserCaptures = getRecentCaptures({
    days: 30,
    types: ['user_message'],
    agentKind,
    sessionId,
    limit: 1000,
  })
  sessionUserCaptures.reverse()

  // Existing summaries (DESC → newest first)
  const sessionSummaries = getRecentCaptures({
    days: 30,
    types: ['summary'],
    agentKind,
    sessionId,
    limit: 100,
  })

  // Compute the UUID set already covered by past summaries.
  // (Previously we used `summaries.length * batchSize` which breaks if batchSize changes.)
  const coveredUuids = new Set<string>()
  for (const s of sessionSummaries) {
    try {
      const meta = s.metadataJson ? JSON.parse(s.metadataJson) as { sourceUserUuids?: string[] } : null
      if (Array.isArray(meta?.sourceUserUuids)) {
        for (const u of meta!.sourceUserUuids) if (u) coveredUuids.add(u)
      }
    } catch { /* */ }
  }

  // Figure out unsummarized captures (preserves chronological order)
  const unsummarizedCaptures = sessionUserCaptures.filter((c) => {
    const uuid = getUuid(c)
    return uuid && !coveredUuids.has(uuid)
  })
  if (unsummarizedCaptures.length === 0) return

  // Compute last-summary time (uses metadata.generatedAt — the REAL generation time,
  // not the capture.timestamp column which we set to conversation time).
  let lastGeneratedAt: number | null = null
  for (const s of sessionSummaries) {
    try {
      const meta = s.metadataJson ? JSON.parse(s.metadataJson) as { generatedAt?: string } : null
      if (meta?.generatedAt) {
        const ts = new Date(meta.generatedAt).getTime()
        if (lastGeneratedAt === null || ts > lastGeneratedAt) lastGeneratedAt = ts
      }
    } catch { /* */ }
  }
  const timeSinceLast = lastGeneratedAt === null ? Infinity : Date.now() - lastGeneratedAt

  // Decide: normal trigger vs idle flush vs skip.
  //   Normal:     count >= batchSize AND time >= min_interval
  //   Idle flush: any unsummarized AND time >= idle_flush
  const normalTrigger =
    unsummarizedCaptures.length >= batchSize &&
    timeSinceLast >= config.summaryMinIntervalMs
  const idleFlushTrigger =
    !normalTrigger &&
    config.summaryIdleFlushMs > 0 &&
    timeSinceLast >= config.summaryIdleFlushMs
  if (!normalTrigger && !idleFlushTrigger) return

  // Build window. In both cases, include up to `batchSize` earlier summarized
  // captures as "context" (user-query-only, no assistant response in prompt).
  // Focus differs:
  //   Normal: the earliest batchSize unsummarized turns
  //   Idle flush: unsummarized turns capped at 2×batchSize (remainder caught next flush,
  //               prevents the prompt blowing past Haiku's context window)
  const IDLE_FLUSH_MAX_FOCUS = batchSize * 2
  const focusCaptures = normalTrigger
    ? unsummarizedCaptures.slice(0, batchSize)
    : unsummarizedCaptures.slice(0, IDLE_FLUSH_MAX_FOCUS)
  const firstFocusIdx = sessionUserCaptures.indexOf(focusCaptures[0])
  const contextCaptures = firstFocusIdx > 0
    ? sessionUserCaptures.slice(Math.max(0, firstFocusIdx - batchSize), firstFocusIdx)
    : []
  const windowUserCaptures = [...contextCaptures, ...focusCaptures]
  if (windowUserCaptures.length === 0) return

  // Read assistant responses on-demand from the session's source JSONL.
  const turns = pairTurns(sessionId, windowUserCaptures, config.summaryAssistantCapChars, true)
  if (turns.length === 0) return

  // Dedup defense: if the exact sourceUserUuids set matches an existing summary, skip.
  const focusUuids = focusCaptures.map(getUuid).filter((x): x is string => !!x)
  const focusKey = [...focusUuids].sort().join('|')
  for (const s of sessionSummaries) {
    try {
      const meta = s.metadataJson ? JSON.parse(s.metadataJson) as { sourceUserUuids?: string[] } : null
      if (meta?.sourceUserUuids) {
        const existingKey = [...meta.sourceUserUuids].sort().join('|')
        if (existingKey === focusKey) return
      }
    } catch { /* */ }
  }

  try {
    // focusCount tells summarizeTurns how many trailing turns should show assistant text.
    const summary = await summarizeTurns(turns, focusCaptures.length, config.summaryPromptStyle)

    // Summary's timestamp column = timestamp of the last user message in this batch
    // (so it sorts chronologically with its source conversation). Actual generation time
    // goes into metadata.generatedAt for the interval gate.
    const summaryTimestamp = focusCaptures[focusCaptures.length - 1].timestamp

    saveCapture({
      agentKind,
      sessionId,
      captureType: 'summary',
      content: summary,
      weight: 1.5,
      timestamp: summaryTimestamp,
      metadata: {
        promptStyle: config.summaryPromptStyle,
        batchSize,
        triggerKind: normalTrigger ? 'normal' : 'idle_flush',
        contextTurns: contextCaptures.length,
        focusTurns: focusCaptures.length,
        generatedAt: new Date().toISOString(),
        sourceUserUuids: focusUuids,
      },
    })
    incrementStat('summaries_generated')
    if (idleFlushTrigger) incrementStat('summaries_idle_flushes')
    setTimestampStat('last_summary_at')
    void getTimestampStat // keep import used
    const kind = normalTrigger ? 'normal' : 'idle_flush'
    console.log(`[summarizer] Generated ${config.summaryPromptStyle} summary (${kind}) for ${agentKind}/${sessionId.slice(0, 8)} (${contextCaptures.length} ctx + ${focusCaptures.length} focus)`)
  } catch (err) {
    console.error('[summarizer] Failed to summarize captures:', err)
  }
}

// Backward-compat shim — kept so any external callers don't break.
// Does not include assistant context (caller didn't give us a session to look up).
export async function summarizeCaptures(captures: CaptureRecord[]): Promise<string> {
  const fakeTurns: Turn[] = captures.map((c) => ({
    userText: c.content,
    userTimestamp: c.timestamp,
    userUuid: '',
    assistantText: null,
    toolNames: [],
    toolFiles: [],
    hadError: false,
  }))
  return summarizeTurns(fakeTurns, 0, 'highlights')
}
