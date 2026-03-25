import type { AgentRuntimeAdapter } from './interface.js'
import { ClaudeCodeAdapter } from './adapters/claude-code.js'
import { CodexAdapter } from './adapters/codex.js'
import { PiAdapter } from './adapters/pi.js'

const adapters = new Map<string, AgentRuntimeAdapter>([
  ['claude_code', new ClaudeCodeAdapter()],
  ['codex', new CodexAdapter()],
  ['pi', new PiAdapter()],
])

export function getAgentAdapter(kind: string): AgentRuntimeAdapter {
  const adapter = adapters.get(kind)
  if (!adapter) {
    throw new Error(`Unknown agent kind: ${kind}`)
  }
  return adapter
}

export function listAgentAdapters(): AgentRuntimeAdapter[] {
  return Array.from(adapters.values())
}
