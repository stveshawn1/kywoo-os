/**
 * Stigmergy Engine — Contract-aware dispatcher.
 *
 * Role: thin dispatcher that evaluates contract conditions and routes to executors.
 * - Contracts are persisted in SQLite (survive restarts)
 * - Event loop checks every 30s for due contracts
 * - cron/event triggers use deterministic rule engine (zero LLM cost)
 * - state/composite triggers will use LLM evaluation (Phase 3)
 * - Task execution is async and decoupled from dispatch
 */
import { getDatabase } from '../storage/sessions.js'
import { generateId } from '@kywoo/shared'
import type {
  ContractTriggerType,
  TriggerConfig,
  ActionConfig,
  CronTriggerConfig,
  StateTriggerConfig,
} from '@kywoo/shared'
import { getRecentFeedEvents, getFeedEventsByTags } from '../feed/state.js'

const POLL_INTERVAL_MS = 30_000
let pollTimer: ReturnType<typeof setInterval> | null = null

// ---- Schema ----

export function initContractSchema(): void {
  const db = getDatabase()

  db.exec(`
    CREATE TABLE IF NOT EXISTS contracts (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      enabled INTEGER NOT NULL DEFAULT 1,
      trigger_type TEXT NOT NULL,
      trigger_config TEXT NOT NULL,
      action_prompt TEXT NOT NULL,
      action_config TEXT NOT NULL DEFAULT '{}',
      cooldown INTEGER NOT NULL DEFAULT 0,
      max_executions INTEGER,
      execution_count INTEGER NOT NULL DEFAULT 0,
      skip_count INTEGER NOT NULL DEFAULT 0,
      last_triggered_at TEXT,
      next_run_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS contract_executions (
      id TEXT PRIMARY KEY,
      contract_id TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'running',
      trigger_snapshot TEXT,
      started_at TEXT NOT NULL,
      completed_at TEXT,
      result_document_id TEXT,
      error TEXT,
      FOREIGN KEY (contract_id) REFERENCES contracts(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_contracts_enabled ON contracts(enabled);
    CREATE INDEX IF NOT EXISTS idx_contracts_trigger_type ON contracts(trigger_type);
    CREATE INDEX IF NOT EXISTS idx_contract_executions_contract ON contract_executions(contract_id);
  `)

  // Migrate: if old stigmergy_events table exists, drop it (data was seed-only)
  const oldTable = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='stigmergy_events'").get()
  if (oldTable) {
    db.exec('DROP TABLE IF EXISTS stigmergy_executions; DROP TABLE IF EXISTS stigmergy_events;')
    console.log('[stigmergy] Migrated: dropped legacy stigmergy_events/executions tables')
  }

  // Add agent_id column — references agents table for decoupled Agent/Contract
  try {
    db.prepare('SELECT agent_id FROM contracts LIMIT 0').get()
  } catch {
    db.exec("ALTER TABLE contracts ADD COLUMN agent_id TEXT DEFAULT 'agent_internal'")
    console.log('[stigmergy] Migrated: added agent_id column to contracts')
  }
}

// ---- Contract CRUD ----

export interface CreateContractInput {
  name: string
  description?: string
  triggerType: ContractTriggerType
  triggerConfig: TriggerConfig
  actionPrompt: string
  actionConfig?: ActionConfig
  cooldown?: number
  maxExecutions?: number
  enabled?: boolean
  agentId?: string
}

export function createContract(input: CreateContractInput): string {
  const db = getDatabase()
  const id = generateId('ctr')
  const now = new Date().toISOString()

  let nextRunAt: string | null = null
  if (input.triggerType === 'cron') {
    const cronConfig = input.triggerConfig as CronTriggerConfig
    nextRunAt = computeNextCronRun(cronConfig.cron_expression)
  }

  db.prepare(`
    INSERT INTO contracts (id, name, description, enabled, trigger_type, trigger_config, action_prompt, action_config, cooldown, max_executions, execution_count, skip_count, next_run_at, agent_id, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?, ?)
  `).run(
    id,
    input.name,
    input.description || '',
    input.enabled !== false ? 1 : 0,
    input.triggerType,
    JSON.stringify(input.triggerConfig),
    input.actionPrompt,
    JSON.stringify(input.actionConfig || {}),
    input.cooldown || 0,
    input.maxExecutions ?? null,
    nextRunAt,
    input.agentId || 'agent_internal',
    now, now
  )

  return id
}

export interface ContractRow {
  id: string
  name: string
  description: string
  enabled: number
  trigger_type: string
  trigger_config: string
  action_prompt: string
  action_config: string
  cooldown: number
  max_executions: number | null
  execution_count: number
  skip_count: number
  last_triggered_at: string | null
  next_run_at: string | null
  created_at: string
  updated_at: string
}

export function listContracts(): ContractRow[] {
  const db = getDatabase()
  return db.prepare('SELECT * FROM contracts ORDER BY created_at DESC').all() as ContractRow[]
}

export function getContract(id: string): ContractRow | undefined {
  const db = getDatabase()
  return db.prepare('SELECT * FROM contracts WHERE id = ?').get(id) as ContractRow | undefined
}

export interface UpdateContractInput {
  name?: string
  description?: string
  enabled?: boolean
  triggerType?: ContractTriggerType
  triggerConfig?: TriggerConfig
  actionPrompt?: string
  actionConfig?: ActionConfig
  cooldown?: number
  maxExecutions?: number | null
}

export function updateContract(id: string, updates: UpdateContractInput): boolean {
  const db = getDatabase()
  const existing = getContract(id)
  if (!existing) return false

  const sets: string[] = []
  const vals: unknown[] = []

  if (updates.name !== undefined) { sets.push('name = ?'); vals.push(updates.name) }
  if (updates.description !== undefined) { sets.push('description = ?'); vals.push(updates.description) }
  if (updates.enabled !== undefined) { sets.push('enabled = ?'); vals.push(updates.enabled ? 1 : 0) }
  if (updates.triggerType !== undefined) { sets.push('trigger_type = ?'); vals.push(updates.triggerType) }
  if (updates.triggerConfig !== undefined) { sets.push('trigger_config = ?'); vals.push(JSON.stringify(updates.triggerConfig)) }
  if (updates.actionPrompt !== undefined) { sets.push('action_prompt = ?'); vals.push(updates.actionPrompt) }
  if (updates.actionConfig !== undefined) { sets.push('action_config = ?'); vals.push(JSON.stringify(updates.actionConfig)) }
  if (updates.cooldown !== undefined) { sets.push('cooldown = ?'); vals.push(updates.cooldown) }
  if (updates.maxExecutions !== undefined) { sets.push('max_executions = ?'); vals.push(updates.maxExecutions) }

  // Recompute next_run_at if trigger changed to cron
  const newTriggerType = updates.triggerType || existing.trigger_type
  if (newTriggerType === 'cron' && updates.triggerConfig) {
    const cronConfig = updates.triggerConfig as CronTriggerConfig
    sets.push('next_run_at = ?')
    vals.push(computeNextCronRun(cronConfig.cron_expression))
  }

  if (sets.length === 0) return false

  sets.push('updated_at = ?')
  vals.push(new Date().toISOString())
  vals.push(id)

  db.prepare(`UPDATE contracts SET ${sets.join(', ')} WHERE id = ?`).run(...vals)
  return true
}

export function deleteContract(id: string): boolean {
  const db = getDatabase()
  const result = db.prepare('DELETE FROM contracts WHERE id = ?').run(id)
  return result.changes > 0
}

// ---- Execution History ----

export function listExecutions(contractId?: string, limit: number = 50): unknown[] {
  const db = getDatabase()
  if (contractId) {
    return db.prepare('SELECT * FROM contract_executions WHERE contract_id = ? ORDER BY started_at DESC LIMIT ?').all(contractId, limit)
  }
  return db.prepare('SELECT * FROM contract_executions ORDER BY started_at DESC LIMIT ?').all(limit)
}

// ---- Dispatcher (Event Loop) ----

function tick(): void {
  const db = getDatabase()
  const now = new Date().toISOString()

  // 1. Evaluate cron contracts
  const dueCron = db.prepare(`
    SELECT * FROM contracts
    WHERE enabled = 1 AND trigger_type = 'cron' AND next_run_at IS NOT NULL AND next_run_at <= ?
  `).all(now) as ContractRow[]

  for (const contract of dueCron) {
    if (!isInCooldown(contract, now)) {
      dispatch(contract)
    }
  }

  // 2. Evaluate composite contracts (rule part only — cron check)
  const dueComposite = db.prepare(`
    SELECT * FROM contracts WHERE enabled = 1 AND trigger_type = 'composite'
  `).all() as ContractRow[]

  for (const contract of dueComposite) {
    if (!isInCooldown(contract, now)) {
      const config = JSON.parse(contract.trigger_config)
      const cronRule = config.rules?.find((r: Record<string, unknown>) => 'cron_expression' in r)
      if (cronRule && contract.next_run_at && contract.next_run_at <= now) {
        if (config.state_condition) {
          // Cron matched, now also evaluate state condition
          const stateContract = { ...contract, trigger_config: JSON.stringify(config.state_condition) }
          evaluateStateContract(stateContract).catch(() => {})
        } else {
          dispatch(contract)
        }
      }
    }
  }

  // 3. Evaluate state contracts against Feed Events
  const stateContracts = db.prepare(`
    SELECT * FROM contracts WHERE enabled = 1 AND trigger_type = 'state'
  `).all() as ContractRow[]

  for (const contract of stateContracts) {
    if (isInCooldown(contract, now)) {
      console.log(`[stigmergy] Skipping "${contract.name}" — in cooldown`)
      continue
    }
    console.log(`[stigmergy] Evaluating state contract "${contract.name}"...`)
    evaluateStateContract(contract).catch(err =>
      console.error(`[stigmergy] State contract "${contract.name}" evaluation failed:`, err)
    )
  }

  // 4. Process pending event triggers (populated by triggerEvent())
  const triggers = pendingEventTriggers.splice(0)
  if (triggers.length > 0) {
    const eventContracts = db.prepare(`
      SELECT * FROM contracts WHERE enabled = 1 AND trigger_type = 'event'
    `).all() as ContractRow[]

    for (const trigger of triggers) {
      for (const contract of eventContracts) {
        const config = JSON.parse(contract.trigger_config) as { event_name: string }
        if (config.event_name === trigger.eventName && !isInCooldown(contract, now)) {
          dispatch(contract)
        }
      }
    }
  }
}

/**
 * Queue an event trigger for processing in the next tick.
 * Called by API trace middleware or other internal code when a notable event occurs.
 * Unlike the old emitEvent, this is specifically for 'event' type contracts.
 */
const pendingEventTriggers: Array<{ eventName: string; payload?: Record<string, unknown> }> = []

export function triggerEvent(eventName: string, payload?: Record<string, unknown>): void {
  pendingEventTriggers.push({ eventName, payload })
}

// ---- State Contract Evaluation ----

async function evaluateStateContract(contract: ContractRow): Promise<void> {
  const config = JSON.parse(contract.trigger_config) as StateTriggerConfig

  // Step 1: Pre-filter by tags (zero cost)
  let events
  if (config.tag_filter && config.tag_filter.length > 0) {
    events = getFeedEventsByTags(config.tag_filter, 30)
  } else {
    events = getRecentFeedEvents(30)
  }

  // Apply min_significance filter
  if (config.min_significance) {
    events = events.filter(e => e.significance >= config.min_significance!)
  }
  console.log(`[stigmergy] "${contract.name}" pre-filter: ${events.length} events (tags=${config.tag_filter?.join(',')}, minSig=${config.min_significance})`)

  // No matching events → skip
  if (events.length === 0) return

  // Step 2: LLM evaluates condition_text against the events
  const eventsContext = events.map(e =>
    `- [${e.significance.toFixed(1)}] ${e.content} {${e.tags.join(', ')}} (${e.timestamp.slice(11, 19)})`
  ).join('\n')

  const prompt = `You are a contract evaluator for a personal context OS. Given recent observations about user behavior and a trigger condition, decide if the condition is met.

Recent observations:
${eventsContext}

Contract: "${contract.name}"
Condition: "${config.condition_text}"

Does the condition match the current observations? Reply with ONLY one of:
- TRIGGER — if the condition is clearly met
- SKIP — if the condition is not met

One word only.`

  try {
    const { internalLLMCall } = await import('../llm/sdk-client.js')
    const answer = (await internalLLMCall({ prompt })).trim().toUpperCase()

    console.log(`[stigmergy] "${contract.name}" LLM eval answer: ${answer}`)
    if (answer.includes('TRIGGER')) {
      console.log(`[stigmergy] State contract "${contract.name}" triggered by LLM evaluation`)
      dispatch(contract)
    }
  } catch (err) {
    console.error(`[stigmergy] "${contract.name}" eval exception:`, err)
  }
}

function isInCooldown(contract: ContractRow, now: string): boolean {
  if (contract.cooldown <= 0 || !contract.last_triggered_at) return false
  const lastMs = new Date(contract.last_triggered_at).getTime()
  const nowMs = new Date(now).getTime()
  return (nowMs - lastMs) < contract.cooldown * 1000
}

function dispatch(contract: ContractRow): void {
  const db = getDatabase()

  // Check max executions
  if (contract.max_executions !== null && contract.execution_count >= contract.max_executions) {
    db.prepare("UPDATE contracts SET enabled = 0, updated_at = ? WHERE id = ?")
      .run(new Date().toISOString(), contract.id)
    return
  }

  // Don't run if already has a running execution
  const running = db.prepare("SELECT id FROM contract_executions WHERE contract_id = ? AND status = 'running'")
    .get(contract.id)
  if (running) return

  // Create execution record
  const execId = generateId('exec')
  const now = new Date().toISOString()
  db.prepare(`
    INSERT INTO contract_executions (id, contract_id, status, trigger_snapshot, started_at)
    VALUES (?, ?, 'running', ?, ?)
  `).run(execId, contract.id, contract.trigger_type, now)

  // Update contract counters + next_run_at
  let nextRun: string | null = null
  if (contract.trigger_type === 'cron') {
    const config = JSON.parse(contract.trigger_config) as CronTriggerConfig
    nextRun = computeNextCronRun(config.cron_expression)
  } else if (contract.trigger_type === 'composite') {
    const config = JSON.parse(contract.trigger_config)
    const cronRule = config.rules?.find((r: Record<string, unknown>) => 'cron_expression' in r) as CronTriggerConfig | undefined
    if (cronRule) nextRun = computeNextCronRun(cronRule.cron_expression)
  }

  db.prepare(`
    UPDATE contracts
    SET execution_count = execution_count + 1, last_triggered_at = ?, next_run_at = ?, updated_at = ?
    WHERE id = ?
  `).run(now, nextRun, now, contract.id)

  // Execute task (async, non-blocking)
  executeTask(execId, contract)
}

// ---- Task Executor ----

async function executeTask(execId: string, contract: ContractRow): Promise<void> {
  const db = getDatabase()
  const actionConfig: ActionConfig = JSON.parse(contract.action_config)

  try {
    // Gather context based on action_config.context_query
    let context = ''
    if (actionConfig.context_query) {
      const pattern = `%${actionConfig.context_query}%`
      const rows = db.prepare(`
        SELECT d.title, SUBSTR(dc.markdown_shadow, 1, 2000) as snippet
        FROM documents d JOIN document_contents dc ON dc.document_id = d.id
        WHERE d.title LIKE ? OR dc.markdown_shadow LIKE ?
        ORDER BY d.updated_at DESC LIMIT 5
      `).all(pattern, pattern) as Array<{ title: string; snippet: string }>
      context = rows.map(r => `## ${r.title}\n\n${r.snippet}`).join('\n\n---\n\n')
    }

    // Inject recent Feed Events as context (what the user has been doing)
    const triggerConfig = JSON.parse(contract.trigger_config)
    const tagFilter = triggerConfig.tag_filter as string[] | undefined
    let feedEvents
    if (tagFilter && tagFilter.length > 0) {
      feedEvents = getFeedEventsByTags(tagFilter, 30)
    } else {
      feedEvents = getRecentFeedEvents(30)
    }
    const feedContext = feedEvents.length > 0
      ? feedEvents.map(e => `- [${e.significance.toFixed(1)}] ${e.content} {${e.tags.join(', ')}} (${e.timestamp.slice(11, 19)})`).join('\n')
      : ''

    let fullPrompt = contract.action_prompt
    if (feedContext) {
      fullPrompt = `Recent user activity observations:\n\n${feedContext}\n\n---\n\n${fullPrompt}`
    }
    if (context) {
      fullPrompt = `Relevant context:\n\n${context}\n\n---\n\n${fullPrompt}`
    }

    const model = actionConfig.model || 'claude-sonnet-4-6'
    console.log(`[stigmergy] Executing contract "${contract.name}" (${execId}) via Agent SDK, model=${model}`)

    const { internalLLMCall } = await import('../llm/sdk-client.js')
    const text = await internalLLMCall({ prompt: fullPrompt, model })

    if (text.includes('NO_ACTION_NEEDED')) {
      console.log(`[stigmergy] No action needed for contract "${contract.name}"`)
      db.prepare("UPDATE contract_executions SET status = 'completed', completed_at = ? WHERE id = ?")
        .run(new Date().toISOString(), execId)
      return
    }

    // Save result as document
    const targetSpaceId = actionConfig.target_space_id || 'space_content'
    const now = new Date().toISOString()
    const docId = generateId('doc')
    const titleMatch = text.match(/^#\s+(.+)$/m)
    const title = titleMatch ? titleMatch[1].slice(0, 80) : `${contract.name} — ${now.slice(0, 10)}`
    const slug = title.replace(/[^\w\u4e00-\u9fff-]/g, '-').replace(/-+/g, '-').slice(0, 60)
    const filename = `${now.slice(0, 10)}-${slug}-${execId.slice(-6)}.md`

    db.prepare(`
      INSERT INTO documents (id, filename, title, slug, created_at, updated_at, status, source_type, sync_state, space_id)
      VALUES (?, ?, ?, ?, ?, ?, 'ready', 'contract_output', 'synced', ?)
    `).run(docId, filename, title, slug, now, now, targetSpaceId)

    db.prepare(`
      INSERT INTO document_contents (document_id, schema_version, content_json, markdown_shadow)
      VALUES (?, 1, ?, ?)
    `).run(docId, JSON.stringify({ type: 'doc', version: 1, nodes: [] }), text)

    console.log(`[stigmergy] Contract "${contract.name}" produced document: ${title}`)

    db.prepare("UPDATE contract_executions SET status = 'completed', completed_at = ?, result_document_id = ? WHERE id = ?")
      .run(new Date().toISOString(), docId, execId)

  } catch (err) {
    console.error(`[stigmergy] Contract "${contract.name}" execution failed:`, err)
    db.prepare("UPDATE contract_executions SET status = 'failed', completed_at = ?, error = ? WHERE id = ?")
      .run(new Date().toISOString(), `${err}`, execId)

    // Failed execution should not consume cooldown — reset so it can retry on next tick
    db.prepare(`
      UPDATE contracts
      SET last_triggered_at = NULL, execution_count = MAX(0, execution_count - 1), updated_at = ?
      WHERE id = ?
    `).run(new Date().toISOString(), contract.id)
    console.log(`[stigmergy] Reset cooldown for "${contract.name}" due to execution failure`)
  }
}

// ---- Cron Parser ----

function computeNextCronRun(expr: string): string {
  const parts = expr.trim().split(/\s+/)
  if (parts.length !== 5) {
    return new Date(Date.now() + 3600_000).toISOString()
  }

  const [minStr, hourStr] = parts
  const now = new Date()
  const next = new Date(now)

  const minute = minStr === '*' ? 0 : parseInt(minStr, 10)
  const hour = hourStr === '*' ? now.getHours() : parseInt(hourStr, 10)

  next.setHours(hour, minute, 0, 0)

  if (next <= now) {
    next.setDate(next.getDate() + 1)
  }

  return next.toISOString()
}

// ---- Lifecycle ----

function cleanupOldExecutions(): void {
  const db = getDatabase()
  // Keep last 200 executions, delete older ones
  const count = db.prepare('SELECT COUNT(*) as cnt FROM contract_executions').get() as { cnt: number }
  if (count.cnt > 200) {
    db.prepare(`
      DELETE FROM contract_executions WHERE id NOT IN (
        SELECT id FROM contract_executions ORDER BY started_at DESC LIMIT 200
      )
    `).run()
    console.log(`[stigmergy] Cleaned up ${count.cnt - 200} old executions`)
  }
}

export function startStigmergyEngine(): void {
  initContractSchema()
  cleanupOldExecutions()
  pollTimer = setInterval(tick, POLL_INTERVAL_MS)
  tick()
  console.log('[stigmergy] Engine started (30s poll interval)')
}

export function stopStigmergyEngine(): void {
  if (pollTimer) {
    clearInterval(pollTimer)
    pollTimer = null
  }
  console.log('[stigmergy] Engine stopped')
}

export function runContractNow(contractId: string, force = false): boolean {
  const contract = getContract(contractId)
  if (!contract) return false
  if (!force && isInCooldown(contract, new Date().toISOString())) {
    return false // still in cooldown
  }
  dispatch(contract)
  return true
}
