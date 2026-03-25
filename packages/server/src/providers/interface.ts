import type {
  ChatMessage,
  StreamEvent,
  SessionOptions,
  ToolDefinition,
} from '@kywoo/shared'

/**
 * Abstract interface for AI agent providers.
 * Implement this to add support for different AI backends.
 */
export interface AgentProvider {
  readonly name: string

  /**
   * Initialize a new session with the provider.
   */
  createSession(options: SessionOptions): Promise<string>

  /**
   * Stream a chat response from the provider.
   * Yields events as the response is generated.
   */
  chat(
    sessionId: string,
    messages: ChatMessage[],
    options?: ChatOptions
  ): AsyncIterable<StreamEvent>

  /**
   * Restore an existing session (for providers that support it).
   */
  restoreSession?(sessionId: string, context: unknown): Promise<void>

  /**
   * Clean up a session.
   */
  destroySession?(sessionId: string): Promise<void>
}

export interface ChatOptions {
  systemPrompt?: string
  tools?: ToolDefinition[]
  maxTokens?: number
  temperature?: number
  model?: string // Override default model
}

export type ProviderFactory = (config: ProviderConfig) => AgentProvider

export interface ProviderConfig {
  apiKey?: string
  baseUrl?: string
  model?: string
  [key: string]: unknown
}
