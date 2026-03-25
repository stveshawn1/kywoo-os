import { generateId } from '@kywoo/shared'
import type { ChatMessage, StreamEvent, SessionOptions, ContentBlock } from '@kywoo/shared'
import type { AgentProvider, ChatOptions, ProviderConfig } from './interface.js'
import { query } from '@anthropic-ai/claude-agent-sdk'
import { ensureClaudeRuntimeDir } from '../claude-runtime.js'
import { buildSdkEnv } from '../llm/sdk-client.js'

const DEFAULT_SYSTEM_PROMPT = `You are KyWoo, an AI learning companion. Help users explore and deeply understand any topic.

When explaining concepts:
1. Start with an intuitive, plain-language explanation
2. Follow with a precise definition and step-by-step breakdown
3. Use a concrete, real-world example to show why this matters
4. Explain through counterfactual: "If [concept] didn't exist, what would happen?"

Adapt to the user's knowledge level. If they ask follow-up questions about basic terms, provide more foundational context. Use Markdown formatting with clear headers and bullet points.`

export class ClaudeProvider implements AgentProvider {
  readonly name = 'claude'
  private model: string
  private sessions: Map<string, SessionState> = new Map()

  constructor(config: ProviderConfig) {
    this.model = config.model || 'claude-sonnet-4-6'
  }

  async createSession(options: SessionOptions): Promise<string> {
    const sessionId = generateId('sess')
    this.sessions.set(sessionId, {
      id: sessionId,
      systemPrompt: options.systemPrompt || DEFAULT_SYSTEM_PROMPT,
      createdAt: Date.now(),
    })
    return sessionId
  }

  async *chat(
    sessionId: string,
    messages: ChatMessage[],
    options?: ChatOptions
  ): AsyncIterable<StreamEvent> {
    const session = this.sessions.get(sessionId)
    const systemPrompt = options?.systemPrompt || session?.systemPrompt || DEFAULT_SYSTEM_PROMPT

    // Build the last user message as prompt (Agent SDK takes a single prompt string)
    const lastUserMsg = [...messages].reverse().find(m => m.role === 'user')
    if (!lastUserMsg) {
      yield { type: 'error', error: 'No user message found' }
      return
    }

    const prompt = typeof lastUserMsg.content === 'string'
      ? lastUserMsg.content
      : this.extractText(lastUserMsg.content)

    const cleanEnv = buildSdkEnv(process.env)
    const runtimeCwd = ensureClaudeRuntimeDir('chat', 'provider')

    try {
      const q = query({
        prompt,
        options: {
          model: options?.model || this.model,
          systemPrompt,
          tools: [],
          maxTurns: 1,
          cwd: runtimeCwd,
          persistSession: false,
          permissionMode: 'plan',
          settingSources: [],
          includePartialMessages: true,
          env: cleanEnv,
          extraArgs: { 'no-session-persistence': null },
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
      }

      yield { type: 'done' }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown error'
      yield { type: 'error', error: message }
    }
  }

  async destroySession(sessionId: string): Promise<void> {
    this.sessions.delete(sessionId)
  }

  private extractText(content: ContentBlock[]): string {
    return content
      .filter(b => b.type === 'text')
      .map(b => b.text || '')
      .join('\n')
  }
}

interface SessionState {
  id: string
  systemPrompt: string
  createdAt: number
}

export function createClaudeProvider(config: ProviderConfig = {}): AgentProvider {
  return new ClaudeProvider(config)
}
