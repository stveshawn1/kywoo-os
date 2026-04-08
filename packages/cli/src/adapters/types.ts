/**
 * Common types for adapter output.
 * Adapters convert agent-specific formats into this intermediate representation.
 */

export interface AdapterMeta {
  source: string               // e.g. "claude-code"
  sessionId: string
  model?: string
  project?: string             // cwd / project path
  branch?: string
  startedAt: string            // ISO timestamp
  endedAt?: string
  tokensInput: number
  tokensOutput: number
}

export interface ToolUsageMap {
  [toolName: string]: number
}

export interface FileChange {
  path: string
  ops: string[]    // e.g. ["Write"], ["Edit", "Edit"]
}

export interface ResponseBlock {
  type: 'text' | 'tool_call'
  text?: string          // for type: 'text'
  toolName?: string      // for type: 'tool_call'
  toolFile?: string      // file_path if Edit/Write/Read
  toolCommand?: string   // command if Bash (truncated)
}

export interface ConversationTurn {
  turnNumber: number
  userQuery: string
  assistantText: string           // legacy: joined text blocks
  responseBlocks: ResponseBlock[] // ordered text + tool_call blocks
  timestamp: string
  toolUsage: ToolUsageMap
  filesChanged: FileChange[]
  tokensInput: number
  tokensOutput: number
}

export interface ParsedSession {
  meta: AdapterMeta
  turns: ConversationTurn[]
  totalToolUsage: ToolUsageMap
  totalFilesChanged: FileChange[]
}
