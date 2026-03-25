import type {
  AgentInstallationStatus,
  AgentTask,
  AgentWorkspace,
  AgentKind,
} from '@kywoo/shared'

export interface CreateWorkspaceInput {
  rootPath: string
  repoPath?: string
  branch?: string
  visiblePaths?: string[]
}

export interface EnvironmentContext {
  currentDocumentMarkdown?: string
  selectedText?: string
  projectStructure?: string[]
}

export interface StartAgentTaskInput {
  workspaceId: string
  prompt: string
  targetDocumentId?: string
  targetAnnotationId?: string
  context?: EnvironmentContext
  /** Session ID for continuing conversation context (Claude Code: --resume) */
  sessionId?: string
}

export interface AgentRuntimeAdapter {
  readonly kind: AgentKind
  detectInstallation(): Promise<AgentInstallationStatus>
  createWorkspace(input: CreateWorkspaceInput): Promise<AgentWorkspace>
  startTask(input: StartAgentTaskInput): Promise<AgentTask>
  cancelTask(taskId: string): Promise<void>
}
