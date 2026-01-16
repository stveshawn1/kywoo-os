// ============================================
// AI Provider Types
// ============================================

export type ProviderType = 'claude'

export interface ContentBlock {
  type: 'text' | 'image'
  text?: string
  image?: {
    base64: string
    mediaType: 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp'
  }
}

export interface ChatMessage {
  role: 'user' | 'assistant'
  content: string | ContentBlock[]
}

export interface ToolDefinition {
  name: string
  description: string
  inputSchema: Record<string, unknown>
}

export interface ToolCall {
  id: string
  name: string
  input: unknown
}

export interface ToolResult {
  callId: string
  output: unknown
  isError?: boolean
}

export interface StreamEvent {
  type: 'text' | 'tool_call' | 'tool_result' | 'thinking' | 'done' | 'error'
  content?: string
  toolCall?: ToolCall
  toolResult?: ToolResult
  error?: string
}

export interface SessionOptions {
  provider: ProviderType
  systemPrompt?: string
  tools?: string[]
  model?: string
}

// ============================================
// Session Types
// ============================================

export interface Session {
  id: string
  provider: ProviderType
  createdAt: number
  updatedAt: number
  title?: string
}

export interface Message {
  id: string
  sessionId: string
  parentId: string | null
  role: 'user' | 'assistant'
  content: string | ContentBlock[]
  createdAt: number
  status: 'pending' | 'streaming' | 'completed' | 'error'
  toolCalls?: ToolCall[]
  source?: MessageSource
  depth: number
  childrenIds: string[]
}

export interface MessageSource {
  type: 'text' | 'image' | 'voice' | 'screenshot' | 'selection' | 'suggestion' | 'direct'
  originalText?: string
  imagePath?: string
  text?: string
  position?: { start: number; end: number }
}

// ============================================
// Document Types
// ============================================

export type DocumentStatus = 'draft' | 'streaming' | 'ready' | 'archived'
export type DocumentSourceType =
  | 'human'
  | 'ai_root'
  | 'ai_followup'
  | 'imported_markdown'
  | 'synced_file'
  | 'content_proposal'
  | 'contract_output'
  | 'screen_capture'

export type DocumentSyncState = 'synced' | 'dirty' | 'error'

export interface DocumentNode {
  id: string
  type: 'heading' | 'paragraph' | 'list_item' | 'blockquote' | 'code'
  text: string
  level?: number
}

export interface StructuredDocument {
  type: 'doc'
  version: 1
  nodes: DocumentNode[]
}

export interface DocumentAnchor {
  nodeId?: string
  startOffset?: number
  endOffset?: number
  quote?: string
  contextBefore?: string
  contextAfter?: string
}

export type AnnotationKind = 'follow_up' | 'comment' | 'ai_action'
export type AnnotationStatus = 'pending' | 'streaming' | 'completed' | 'error'
export type RelationType = 'follow_up' | 'reference' | 'derived_from'

export interface Annotation {
  id: string
  documentId: string
  kind: AnnotationKind
  status: AnnotationStatus
  anchor: DocumentAnchor
  selectedText: string
  quote?: string
  commentText?: string
  targetDocumentId?: string
  targetTaskId?: string
  createdAt: string
  updatedAt: string
}

export interface DocumentRelation {
  id: string
  fromDocumentId: string
  toDocumentId: string
  type: RelationType
  annotationId?: string
  createdAt: string
}

// ============================================
// Knowledge Space Types
// ============================================

export interface KnowledgeSpace {
  id: string
  name: string
  slug: string
  icon?: string
  isDefault: boolean
  createdAt: string
}

export interface DocumentRecord {
  id: string
  filename: string
  title: string
  slug: string
  createdAt: string
  updatedAt: string
  status: DocumentStatus
  sourceType: DocumentSourceType
  syncState: DocumentSyncState
  parentDocumentId?: string
  originAnnotationId?: string
  spaceId?: string
  sortOrder: number
  size: number
}

export interface DocumentDetail extends DocumentRecord {
  markdown: string
  content: StructuredDocument
  annotations: Annotation[]
}

export interface CreateDocumentInput {
  title: string
  markdown?: string
  sourceType?: DocumentSourceType
  parentDocumentId?: string
  originAnnotationId?: string
  spaceId?: string
  /** Stable identifier linking this document to a specific turn in an agent session (user message UUID/ID) */
  turnId?: string
  /** Override created_at (e.g. use session start time instead of now) */
  createdAt?: string
}

export interface UpdateDocumentInput {
  title?: string
  markdown: string
  status?: DocumentStatus
}

export interface CreateAnnotationInput {
  documentId: string
  selectedText: string
  anchor: DocumentAnchor
  kind?: AnnotationKind
  status?: AnnotationStatus
  commentText?: string
  targetDocumentId?: string
}

// ============================================
// Agent Runtime Foundation Types
// ============================================

export type AgentKind = 'claude_code' | 'codex' | 'pi'

export interface AgentInstallationStatus {
  kind: AgentKind
  available: boolean
  version?: string
  command?: string
}

export interface AgentWorkspace {
  id: string
  rootPath: string
  repoPath?: string
  branch?: string
  visiblePaths?: string[]
  createdAt: number
}

export interface AgentTask {
  id: string
  workspaceId: string
  agentKind: AgentKind
  status: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled'
  prompt: string
  targetDocumentId?: string
  targetAnnotationId?: string
  createdAt: number
}

export type AgentTaskEvent =
  | { type: 'text_delta'; taskId: string; text: string }
  | { type: 'progress'; taskId: string; message: string }
  | {
      type: 'artifact'
      taskId: string
      artifactType: 'diff' | 'file' | 'doc'
      path?: string
      documentId?: string
    }
  | { type: 'completed'; taskId: string; summary?: string }
  | { type: 'failed'; taskId: string; error: string }

// ============================================
// API Types
// ============================================

export interface ChatRequest {
  sessionId?: string
  messages: ChatMessage[]
  provider?: ProviderType
  tools?: string[]
  systemPrompt?: string
}

export interface ChatResponse {
  sessionId: string
  messageId: string
}

export interface SessionListResponse {
  sessions: Session[]
  total: number
}

// ============================================
// Context Contract Types (Stigmergy Engine)
// ============================================

export type ContractTriggerType = 'cron' | 'event' | 'state' | 'composite'
export type ContractStatus = 'active' | 'paused' | 'completed' | 'expired'
export type ContractExecutionStatus = 'running' | 'completed' | 'failed'

/** Trigger config varies by trigger_type */
export interface CronTriggerConfig {
  cron_expression: string
}

export interface EventTriggerConfig {
  event_name: string
}

export interface StateTriggerConfig {
  condition_text: string
  tag_filter?: string[]
  min_significance?: number
}

export interface CompositeTriggerConfig {
  rules: Array<CronTriggerConfig | EventTriggerConfig>
  state_condition?: StateTriggerConfig
}

export type TriggerConfig = CronTriggerConfig | EventTriggerConfig | StateTriggerConfig | CompositeTriggerConfig

export interface ActionConfig {
  context_query?: string
  target_space_id?: string
  max_tokens?: number
  model?: string
}

export interface ContextContract {
  id: string
  name: string
  description: string
  enabled: boolean
  triggerType: ContractTriggerType
  triggerConfig: TriggerConfig
  actionPrompt: string
  actionConfig: ActionConfig
  cooldown: number
  maxExecutions?: number
  executionCount: number
  skipCount: number
  lastTriggeredAt?: string
  nextRunAt?: string
  createdAt: string
  updatedAt: string
}

export interface ContractExecution {
  id: string
  contractId: string
  status: ContractExecutionStatus
  triggerSnapshot?: string
  startedAt: string
  completedAt?: string
  resultDocumentId?: string
  error?: string
}

// ============================================
// API Trace Types
// ============================================

export interface BodySummary {
  [key: string]: unknown | { preview: string; length: number; hash: string }
}

export interface APITrace {
  id: string
  method: string
  path: string
  routePattern: string
  params: Record<string, string>
  query: Record<string, string>
  bodySummary: BodySummary
  responseStatus: number
  responseSummary: unknown
  durationMs: number
  timestamp: string
}

// ============================================
// Feed Event Types
// ============================================

export interface FeedEvent {
  id: string
  content: string
  tags: string[]
  significance: number      // 0-1, LLM judges importance
  sourceTraces: string[]    // trace IDs for traceability
  timestamp: string
  expiresAt: string
}

export type FeedPermissionLevel = 'private' | 'local_agents' | 'trusted' | 'collaborator' | 'public'
