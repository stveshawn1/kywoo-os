/**
 * Stigmergy API routes — CRUD for context contracts and execution history.
 */
import type { Request, Response } from 'express'
import {
  createContract,
  listContracts,
  getContract,
  updateContract,
  deleteContract,
  listExecutions,
  runContractNow,
  type CreateContractInput,
} from '../stigmergy/engine.js'

export function handleCreateContract(req: Request, res: Response): void {
  try {
    const input: CreateContractInput = {
      name: req.body.name,
      description: req.body.description,
      triggerType: req.body.triggerType,
      triggerConfig: req.body.triggerConfig,
      actionPrompt: req.body.actionPrompt,
      actionConfig: req.body.actionConfig,
      cooldown: req.body.cooldown,
      maxExecutions: req.body.maxExecutions,
      enabled: req.body.enabled,
    }

    if (!input.name || !input.triggerType || !input.triggerConfig || !input.actionPrompt) {
      res.status(400).json({ error: 'name, triggerType, triggerConfig, and actionPrompt are required' })
      return
    }

    const validTypes = ['cron', 'event', 'state', 'composite']
    if (!validTypes.includes(input.triggerType)) {
      res.status(400).json({ error: `triggerType must be one of: ${validTypes.join(', ')}` })
      return
    }

    const id = createContract(input)
    res.json({ id })
  } catch (err) {
    res.status(500).json({ error: `Failed to create contract: ${err}` })
  }
}

export function handleListContracts(_req: Request, res: Response): void {
  try {
    const contracts = listContracts()
    res.json({ contracts })
  } catch (err) {
    res.status(500).json({ error: `Failed to list contracts: ${err}` })
  }
}

export function handleGetContract(req: Request, res: Response): void {
  try {
    const contract = getContract(req.params.id)
    if (!contract) {
      res.status(404).json({ error: 'Contract not found' })
      return
    }
    res.json(contract)
  } catch (err) {
    res.status(500).json({ error: `Failed to get contract: ${err}` })
  }
}

export function handleUpdateContract(req: Request, res: Response): void {
  try {
    const ok = updateContract(req.params.id, req.body)
    if (!ok) {
      res.status(404).json({ error: 'Contract not found' })
      return
    }
    res.json({ ok: true })
  } catch (err) {
    res.status(500).json({ error: `Failed to update contract: ${err}` })
  }
}

export function handleDeleteContract(req: Request, res: Response): void {
  try {
    const ok = deleteContract(req.params.id)
    if (!ok) {
      res.status(404).json({ error: 'Contract not found' })
      return
    }
    res.json({ ok: true })
  } catch (err) {
    res.status(500).json({ error: `Failed to delete contract: ${err}` })
  }
}

export function handleRunContract(req: Request, res: Response): void {
  try {
    const force = req.body?.force === true
    const ok = runContractNow(req.params.id, force)
    if (!ok) {
      // Distinguish cooldown vs not-found
      const contract = getContract(req.params.id)
      if (!contract) {
        res.status(404).json({ error: 'Contract not found' })
      } else {
        res.status(429).json({ error: 'Contract is in cooldown', cooldown: contract.cooldown, lastTriggered: contract.last_triggered_at })
      }
      return
    }
    res.json({ ok: true, message: 'Contract dispatched' })
  } catch (err) {
    res.status(500).json({ error: `Failed to run contract: ${err}` })
  }
}

export async function handleGenerateContract(req: Request, res: Response): Promise<void> {
  const { description, dryRun } = req.body
  if (!description) {
    res.status(400).json({ error: 'description is required' })
    return
  }

  try {
    const { internalLLMCall } = await import('../llm/sdk-client.js')

    const prompt = `You are generating a contract for Kywoo, a personal context OS. Contracts define automated behaviors that trigger based on the user's context.

## How the system works

Kywoo has a **Feed Pipeline** that continuously observes user activity (API traces, document edits, agent tasks, syncs) and produces **Feed Events** — objective observations with tags, significance scores (0-1), and TTL. Examples:
- [0.7] "User delegated a coding task to Claude Code for the kywoo project" {agent, claude-code, kywoo}
- [0.4] "User edited document 'Context OS Spec' twice in 5 minutes" {editing, context-os}
- [0.3] "Background sync imported 2 new Claude Code sessions" {sync, claude-code}

Contracts are evaluated against these Feed Events every 30 seconds.

## Trigger types — choose carefully

**"state" (STRONGLY PREFERRED)** — Semantic/AI-driven trigger. An LLM reads recent Feed Events + the condition_text and decides TRIGGER or SKIP. This is the right choice for most contracts because it leverages the full context pipeline.
- triggerConfig: {"condition_text": "natural language condition describing when to trigger", "tag_filter": ["optional", "tags", "to", "pre-filter"], "min_significance": 0.3}
- tag_filter narrows which Feed Events the LLM sees (reduces cost). Omit for broad conditions.
- min_significance filters out low-importance events before LLM evaluation.

**"cron"** — Time-based trigger. Only use when the contract should run on a strict schedule regardless of user activity (e.g., daily summary, weekly report).
- triggerConfig: {"cron_expression": "0 20 * * *"}

**"event"** — Exact string match on internally emitted events. Only use if you know a specific internal event is emitted by the codebase (e.g., "session_synced"). Most user-facing behaviors should use "state" instead, since event triggers require hardcoded emitters in the backend.

**"composite"** — Combines cron + state. Runs at cron schedule but only triggers if state condition is also met. Use for "check every day at 8pm IF the user was active today" patterns.

## Important constraints
- Default to "state" unless the user explicitly asks for a schedule or there is a clear reason to use another type.
- condition_text should be specific and evaluatable against Feed Events. Bad: "when something interesting happens". Good: "when the user has been working on content creation or social media related topics in the last 2 hours".
- actionPrompt should be a detailed instruction for Claude. It will receive relevant context documents when executed. Include output format expectations.
- cooldown prevents re-triggering too quickly. Default 1800 (30 min) for content generation, 300 (5 min) for quick checks.
- The action output is saved as a document in the Content space.

## User's request
"${description}"

Output ONLY valid JSON:
{
  "name": "snake_case_name",
  "description": "what this contract does",
  "triggerType": "state" | "cron" | "event" | "composite",
  "triggerConfig": { ... },
  "actionPrompt": "detailed prompt",
  "cooldown": number_in_seconds
}`

    const text = await internalLLMCall({ prompt, model: 'claude-sonnet-4-6' })
    const jsonStr = text.replace(/^```json?\n?/m, '').replace(/\n?```$/m, '').trim()
    const config = JSON.parse(jsonStr)

    // dryRun: return config without creating (used by AI edit)
    if (dryRun) {
      res.json({ config })
      return
    }

    // Create the contract
    const id = createContract({
      name: config.name || 'generated_contract',
      description: config.description || description,
      triggerType: config.triggerType,
      triggerConfig: config.triggerConfig,
      actionPrompt: config.actionPrompt,
      cooldown: config.cooldown || 300,
    })

    res.json({ id, config })
  } catch (err) {
    res.status(500).json({ error: `Failed to generate contract: ${err}` })
  }
}

export function handleListExecutions(req: Request, res: Response): void {
  try {
    const contractId = req.query.contractId as string | undefined
    const limit = Number(req.query.limit) || 50
    const executions = listExecutions(contractId, limit)
    res.json({ executions })
  } catch (err) {
    res.status(500).json({ error: `Failed to list executions: ${err}` })
  }
}
