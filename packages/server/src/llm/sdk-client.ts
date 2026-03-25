/**
 * Unified LLM client using Claude Agent SDK.
 * All Claude calls in Kywoo go through this module.
 * Supports both Claude CLI OAuth (`KYWOO_AUTH_MODE=oauth`) and API key (`ANTHROPIC_API_KEY`).
 */

import { execSync } from 'child_process'
import { query, type SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import { ensureClaudeRuntimeDir } from '../claude-runtime.js'

// ── Types ──────────────────────────────────────────────────

export interface InternalLLMOptions {
  prompt: string
  systemPrompt?: string
  model?: string
  cwd?: string
}

export interface AgentQueryOptions {
  prompt: string
  model?: string
  systemPrompt?: string
  tools?: string[]
  allowedTools?: string[]
  maxTurns?: number
  cwd?: string
  persistSession?: boolean
  resume?: string
  mcpServers?: Record<string, unknown>
  permissionMode?: string
  onEvent?: (msg: SDKMessage) => void
}

export interface AgentQueryResult {
  text: string
  sessionId?: string
  costUsd: number
  numTurns: number
  durationMs: number
}

// ── Internal: environment resolver (supports both API key & OAuth) ──

export function buildSdkEnv(baseEnv: NodeJS.ProcessEnv = process.env): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = { ...baseEnv, KYWOO_SPAWNED: '1' }
  const mode = (baseEnv.KYWOO_AUTH_MODE || 'auto').toLowerCase()
  // In explicit oauth mode (or when no API key is configured), strip Anthropic API env vars
  // so the Agent SDK falls back cleanly to Claude Code CLI OAuth login.
  if (mode === 'oauth' || !baseEnv.ANTHROPIC_API_KEY) {
    delete env.ANTHROPIC_API_KEY
    delete env.ANTHROPIC_BASE_URL
    delete env.ANTHROPIC_MODEL
  }
  return env
}

function cleanEnv(): Record<string, string | undefined> {
  return buildSdkEnv(process.env)
}

/** Resolve path to installed claude CLI binary */
function getClaudePath(): string | undefined {
  try {
    const cmd = process.platform === 'win32' ? 'where claude' : 'which claude'
    return execSync(cmd, { encoding: 'utf-8' }).split(/\r?\n/)[0]?.trim() || undefined
  } catch {
    return undefined
  }
}

// ── Internal LLM call ──────────────────────────────────────

/**
 * Lightweight, fire-and-forget LLM call for Kywoo internals.
 * - No tools, no session persistence, no CLAUDE.md
 * - Used by: Feed Pipeline Stage 2, Stigmergy evaluation, Contract generation
 */
export async function internalLLMCall(opts: InternalLLMOptions): Promise<string> {
  const runtimeCwd = opts.cwd || ensureClaudeRuntimeDir('internal', 'llm')
  const q = query({
    prompt: opts.prompt,
    options: {
      model: opts.model || 'claude-haiku-4-5-20251001',
      systemPrompt: opts.systemPrompt || 'You are a concise analytical assistant. Always respond with valid JSON when asked.',
      tools: [],
      maxTurns: 1,
      cwd: runtimeCwd,
      persistSession: false,
      permissionMode: 'plan',
      settingSources: [],
      env: cleanEnv(),
      extraArgs: { 'no-session-persistence': null },
      pathToClaudeCodeExecutable: getClaudePath(),
    }
  })

  let result = ''

  for await (const msg of q) {
    if (msg.type === 'assistant') {
      for (const block of msg.message.content) {
        if (block.type === 'text') {
          result += block.text
        }
      }
    }
    if (msg.type === 'result' && msg.subtype !== 'success') {
      throw new Error(`LLM call failed: ${JSON.stringify(msg)}`)
    }
  }

  return result
}

// ── Agent query (for user-facing tasks) ────────────────────

/**
 * Full agent execution for user-initiated tasks.
 * - Tools enabled, session persisted, MCP servers supported
 * - Used by: Agent task execution, Chat provider
 */
export async function agentQuery(opts: AgentQueryOptions): Promise<AgentQueryResult> {
  const runtimeCwd = opts.cwd || (
    opts.persistSession === false
      ? ensureClaudeRuntimeDir('internal', 'agent-query')
      : process.cwd()
  )
  const q = query({
    prompt: opts.prompt,
    options: {
      model: opts.model || 'claude-sonnet-4-6',
      systemPrompt: opts.systemPrompt ? {
        type: 'preset',
        preset: 'claude_code',
        append: opts.systemPrompt,
      } : undefined,
      tools: opts.tools,
      allowedTools: opts.allowedTools,
      maxTurns: opts.maxTurns || 50,
      cwd: runtimeCwd,
      persistSession: opts.persistSession ?? true,
      resume: opts.resume,
      mcpServers: opts.mcpServers as Record<string, never>,
      permissionMode: (opts.permissionMode as never) || 'default',
      settingSources: ['user', 'project'],
      env: cleanEnv(),
      extraArgs: opts.persistSession === false ? { 'no-session-persistence': null } : undefined,
      pathToClaudeCodeExecutable: getClaudePath(),
    }
  })

  let text = ''
  let sessionId: string | undefined
  let costUsd = 0
  let numTurns = 0
  let durationMs = 0

  for await (const msg of q) {
    // Capture session ID from init
    if (msg.type === 'system' && msg.subtype === 'init') {
      sessionId = msg.session_id
    }

    // Collect text output
    if (msg.type === 'assistant') {
      for (const block of msg.message.content) {
        if (block.type === 'text') {
          text += block.text
        }
      }
    }

    // Final result
    if (msg.type === 'result') {
      costUsd = msg.total_cost_usd ?? 0
      numTurns = msg.num_turns ?? 0
      durationMs = msg.duration_ms ?? 0
      if (msg.subtype !== 'success') {
        throw new Error(`Agent query failed: ${JSON.stringify(msg)}`)
      }
    }

    // Forward all events to caller
    opts.onEvent?.(msg)
  }

  return { text, sessionId, costUsd, numTurns, durationMs }
}

// ── Streaming agent query (for chat UI) ────────────────────

/**
 * Streaming variant for chat interface.
 * Yields text chunks as they arrive.
 */
export async function* streamingAgentQuery(opts: AgentQueryOptions): AsyncGenerator<{
  type: 'text' | 'tool_use' | 'done'
  content?: string
  toolName?: string
  costUsd?: number
}> {
  const runtimeCwd = opts.cwd || ensureClaudeRuntimeDir('chat', 'streaming')
  const q = query({
    prompt: opts.prompt,
    options: {
      model: opts.model || 'claude-sonnet-4-6',
      systemPrompt: opts.systemPrompt,
      tools: opts.tools ?? [],
      maxTurns: opts.maxTurns || 10,
      cwd: runtimeCwd,
      persistSession: opts.persistSession ?? false,
      permissionMode: (opts.permissionMode as never) || 'plan',
      settingSources: opts.systemPrompt ? [] : ['user', 'project'],
      includePartialMessages: true,
      env: cleanEnv(),
      extraArgs: { 'no-session-persistence': null },
      pathToClaudeCodeExecutable: getClaudePath(),
    }
  })

  for await (const msg of q) {
    // Token-level streaming
    if (msg.type === 'stream_event') {
      const event = msg.event as unknown as Record<string, unknown>
      if (event.type === 'content_block_delta') {
        const delta = event.delta as Record<string, unknown>
        if (delta.type === 'text_delta' && typeof delta.text === 'string') {
          yield { type: 'text', content: delta.text }
        }
      }
    }

    // Tool use notification
    if (msg.type === 'assistant') {
      for (const block of msg.message.content) {
        if (block.type === 'tool_use') {
          yield { type: 'tool_use', toolName: block.name }
        }
      }
    }

    // Done
    if (msg.type === 'result') {
      yield { type: 'done', costUsd: msg.total_cost_usd }
    }
  }
}
