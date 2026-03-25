import type { AgentProvider, ProviderConfig } from './interface.js'
import { createClaudeProvider } from './claude.js'

export type { AgentProvider, ChatOptions, ProviderConfig, ProviderFactory } from './interface.js'
export { createClaudeProvider } from './claude.js'

const providers: Map<string, AgentProvider> = new Map()

/**
 * Initialize a provider with configuration.
 */
export function initProvider(type: string, config: ProviderConfig = {}): AgentProvider {
  let provider: AgentProvider

  switch (type) {
    case 'claude':
      provider = createClaudeProvider(config)
      break
    default:
      throw new Error(`Unknown provider type: ${type}`)
  }

  providers.set(type, provider)
  return provider
}

/**
 * Get an initialized provider by type.
 */
export function getProvider(type: string = 'claude'): AgentProvider {
  const provider = providers.get(type)
  if (!provider) {
    // Auto-initialize with default config
    return initProvider(type)
  }
  return provider
}

/**
 * Check if a provider is initialized.
 */
export function hasProvider(type: string): boolean {
  return providers.has(type)
}

/**
 * Get all initialized providers.
 */
export function getAllProviders(): Map<string, AgentProvider> {
  return new Map(providers)
}

/**
 * Shutdown all providers (cleanup).
 */
export async function shutdownProviders(): Promise<void> {
  providers.clear()
}
