/**
 * CRUD operations for agents and agent_sessions tables.
 */

import { getDatabase } from './sessions.js'
import { generateId } from '@kywoo/shared'

// ── Types ──────────────────────────────────────────────────

export interface AgentRecord {
  id: string
  name: string
  kind: string           // 'internal' | 'claude-code' | 'codex' | 'pi'
  model: string | null
  systemPrompt: string | null
  toolsJson: string | null       // JSON array of tool names
  mcpServersJson: string | null  // JSON MCP server config
  maxTurns: number
  permissionMode: string
  createdAt: string
  updatedAt: string
}

export interface AgentSessionRecord {
  id: string
  agentId: string
  status: 'idle' | 'running' | 'completed' | 'failed'
  prompt: string
  rootPath: string | null
  triggeredBy: string
  sdkSessionId: string | null
  costUsd: number | null
  numTurns: number | null
  errorMessage: string | null
  createdAt: string
  completedAt: string | null
}

export interface SessionEventRecord {
  id: number
  sessionId: string
  eventType: string
  payloadJson: string
  createdAt: string
}

// ── Agent CRUD ─────────────────────────────────────────────

export function listAgents(): AgentRecord[] {
  const db = getDatabase()
  return db.prepare('SELECT * FROM agents ORDER BY created_at ASC').all() as AgentRecord[]
}

export function getAgent(id: string): AgentRecord | null {
  const db = getDatabase()
  return (db.prepare('SELECT * FROM agents WHERE id = ?').get(id) as AgentRecord) || null
}

export function createAgent(input: {
  name: string
  kind: string
  model?: string
  systemPrompt?: string
  tools?: string[]
  maxTurns?: number
  permissionMode?: string
}): AgentRecord {
  const db = getDatabase()
  const now = new Date().toISOString()
  const id = generateId('agent')
  const record: AgentRecord = {
    id,
    name: input.name,
    kind: input.kind,
    model: input.model || null,
    systemPrompt: input.systemPrompt || null,
    toolsJson: input.tools ? JSON.stringify(input.tools) : null,
    mcpServersJson: null,
    maxTurns: input.maxTurns ?? 50,
    permissionMode: input.permissionMode || 'default',
    createdAt: now,
    updatedAt: now,
  }
  db.prepare(`
    INSERT INTO agents (id, name, kind, model, system_prompt, tools_json, mcp_servers_json, max_turns, permission_mode, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(record.id, record.name, record.kind, record.model, record.systemPrompt, record.toolsJson, record.mcpServersJson, record.maxTurns, record.permissionMode, record.createdAt, record.updatedAt)
  return record
}

export function updateAgent(id: string, input: Partial<Pick<AgentRecord, 'name' | 'model' | 'systemPrompt' | 'maxTurns' | 'permissionMode'> & { tools?: string[] }>): void {
  const db = getDatabase()
  const sets: string[] = []
  const values: unknown[] = []

  if (input.name !== undefined) { sets.push('name = ?'); values.push(input.name) }
  if (input.model !== undefined) { sets.push('model = ?'); values.push(input.model) }
  if (input.systemPrompt !== undefined) { sets.push('system_prompt = ?'); values.push(input.systemPrompt) }
  if (input.tools !== undefined) { sets.push('tools_json = ?'); values.push(JSON.stringify(input.tools)) }
  if (input.maxTurns !== undefined) { sets.push('max_turns = ?'); values.push(input.maxTurns) }
  if (input.permissionMode !== undefined) { sets.push('permission_mode = ?'); values.push(input.permissionMode) }

  if (sets.length === 0) return
  sets.push('updated_at = ?')
  values.push(new Date().toISOString())
  values.push(id)

  db.prepare(`UPDATE agents SET ${sets.join(', ')} WHERE id = ?`).run(...values)
}

export function deleteAgent(id: string): boolean {
  const db = getDatabase()
  const result = db.prepare('DELETE FROM agents WHERE id = ? AND kind != ?').run(id, 'internal')
  return result.changes > 0
}

// ── Agent Session CRUD ─────────────────────────────────────

export function createAgentSession(input: {
  agentId: string
  prompt: string
  rootPath?: string
  triggeredBy?: string
}): AgentSessionRecord {
  const db = getDatabase()
  const now = new Date().toISOString()
  const id = generateId('asess')
  const record: AgentSessionRecord = {
    id,
    agentId: input.agentId,
    status: 'idle',
    prompt: input.prompt,
    rootPath: input.rootPath || null,
    triggeredBy: input.triggeredBy || 'user',
    sdkSessionId: null,
    costUsd: null,
    numTurns: null,
    errorMessage: null,
    createdAt: now,
    completedAt: null,
  }
  db.prepare(`
    INSERT INTO agent_sessions (id, agent_id, status, prompt, root_path, triggered_by, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(record.id, record.agentId, record.status, record.prompt, record.rootPath, record.triggeredBy, record.createdAt)
  return record
}

export function updateAgentSession(id: string, input: Partial<Pick<AgentSessionRecord, 'status' | 'sdkSessionId' | 'costUsd' | 'numTurns' | 'errorMessage' | 'completedAt'>>): void {
  const db = getDatabase()
  const sets: string[] = []
  const values: unknown[] = []

  if (input.status !== undefined) { sets.push('status = ?'); values.push(input.status) }
  if (input.sdkSessionId !== undefined) { sets.push('sdk_session_id = ?'); values.push(input.sdkSessionId) }
  if (input.costUsd !== undefined) { sets.push('cost_usd = ?'); values.push(input.costUsd) }
  if (input.numTurns !== undefined) { sets.push('num_turns = ?'); values.push(input.numTurns) }
  if (input.errorMessage !== undefined) { sets.push('error_message = ?'); values.push(input.errorMessage) }
  if (input.completedAt !== undefined) { sets.push('completed_at = ?'); values.push(input.completedAt) }

  if (sets.length === 0) return
  values.push(id)
  db.prepare(`UPDATE agent_sessions SET ${sets.join(', ')} WHERE id = ?`).run(...values)
}

export function getAgentSession(id: string): AgentSessionRecord | null {
  const db = getDatabase()
  const row = db.prepare('SELECT * FROM agent_sessions WHERE id = ?').get(id) as Record<string, unknown> | undefined
  return row ? mapSessionRow(row) : null
}

export function listAgentSessions(opts?: { agentId?: string; status?: string; limit?: number }): AgentSessionRecord[] {
  const db = getDatabase()
  let sql = 'SELECT * FROM agent_sessions'
  const conditions: string[] = []
  const params: unknown[] = []

  if (opts?.agentId) { conditions.push('agent_id = ?'); params.push(opts.agentId) }
  if (opts?.status) { conditions.push('status = ?'); params.push(opts.status) }
  if (conditions.length) sql += ' WHERE ' + conditions.join(' AND ')
  sql += ' ORDER BY created_at DESC'
  if (opts?.limit) { sql += ' LIMIT ?'; params.push(opts.limit) }

  return (db.prepare(sql).all(...params) as Record<string, unknown>[]).map(mapSessionRow)
}

function mapSessionRow(row: Record<string, unknown>): AgentSessionRecord {
  return {
    id: row.id as string,
    agentId: row.agent_id as string,
    status: row.status as AgentSessionRecord['status'],
    prompt: row.prompt as string,
    rootPath: row.root_path as string | null,
    triggeredBy: row.triggered_by as string,
    sdkSessionId: row.sdk_session_id as string | null,
    costUsd: row.cost_usd as number | null,
    numTurns: row.num_turns as number | null,
    errorMessage: row.error_message as string | null,
    createdAt: row.created_at as string,
    completedAt: row.completed_at as string | null,
  }
}

// ── Session Events ─────────────────────────────────────────

export function appendSessionEvent(sessionId: string, eventType: string, payload: unknown): void {
  const db = getDatabase()
  db.prepare(`
    INSERT INTO session_events (session_id, event_type, payload_json, created_at)
    VALUES (?, ?, ?, ?)
  `).run(sessionId, eventType, JSON.stringify(payload), new Date().toISOString())
}

export function listSessionEvents(sessionId: string, opts?: { limit?: number; offset?: number }): SessionEventRecord[] {
  const db = getDatabase()
  let sql = 'SELECT * FROM session_events WHERE session_id = ? ORDER BY id ASC'
  const params: unknown[] = [sessionId]
  if (opts?.limit) { sql += ' LIMIT ?'; params.push(opts.limit) }
  if (opts?.offset) { sql += ' OFFSET ?'; params.push(opts.offset) }
  return db.prepare(sql).all(...params) as SessionEventRecord[]
}
