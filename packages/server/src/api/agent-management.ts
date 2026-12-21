/**
 * REST API for Agent definitions and Agent Sessions.
 */
import type { Request, Response } from 'express'
import {
  listAgents,
  getAgent,
  createAgent,
  updateAgent,
  deleteAgent,
  listAgentSessions,
  getAgentSession,
  listSessionEvents,
} from '../storage/agent-store.js'

// ── Agent CRUD ─────────────────────────────────────────────

export function handleListAgents(_req: Request, res: Response): void {
  try {
    const agents = listAgents()
    res.json({ agents })
  } catch (err) {
    res.status(500).json({ error: `Failed to list agents: ${err}` })
  }
}

export function handleGetAgent(req: Request, res: Response): void {
  try {
    const agent = getAgent(req.params.id)
    if (!agent) {
      res.status(404).json({ error: 'Agent not found' })
      return
    }
    res.json(agent)
  } catch (err) {
    res.status(500).json({ error: `Failed to get agent: ${err}` })
  }
}

export function handleCreateAgent(req: Request, res: Response): void {
  try {
    const { name, kind, model, systemPrompt, tools, maxTurns, permissionMode } = req.body
    if (!name || !kind) {
      res.status(400).json({ error: 'name and kind are required' })
      return
    }
    const agent = createAgent({ name, kind, model, systemPrompt, tools, maxTurns, permissionMode })
    res.json(agent)
  } catch (err) {
    res.status(500).json({ error: `Failed to create agent: ${err}` })
  }
}

export function handleUpdateAgent(req: Request, res: Response): void {
  try {
    const existing = getAgent(req.params.id)
    if (!existing) {
      res.status(404).json({ error: 'Agent not found' })
      return
    }
    updateAgent(req.params.id, req.body)
    const updated = getAgent(req.params.id)
    res.json(updated)
  } catch (err) {
    res.status(500).json({ error: `Failed to update agent: ${err}` })
  }
}

export function handleDeleteAgent(req: Request, res: Response): void {
  try {
    const deleted = deleteAgent(req.params.id)
    if (!deleted) {
      res.status(400).json({ error: 'Cannot delete internal agents' })
      return
    }
    res.json({ ok: true })
  } catch (err) {
    res.status(500).json({ error: `Failed to delete agent: ${err}` })
  }
}

// ── Agent Session endpoints ────────────────────────────────

export function handleListSessions(req: Request, res: Response): void {
  try {
    const { agentId, status, limit } = req.query
    const sessions = listAgentSessions({
      agentId: agentId as string | undefined,
      status: status as string | undefined,
      limit: limit ? Number(limit) : 50,
    })
    res.json({ sessions })
  } catch (err) {
    res.status(500).json({ error: `Failed to list sessions: ${err}` })
  }
}

export function handleGetSession(req: Request, res: Response): void {
  try {
    const session = getAgentSession(req.params.id)
    if (!session) {
      res.status(404).json({ error: 'Session not found' })
      return
    }
    res.json(session)
  } catch (err) {
    res.status(500).json({ error: `Failed to get session: ${err}` })
  }
}

export function handleGetSessionEvents(req: Request, res: Response): void {
  try {
    const { limit, offset } = req.query
    const events = listSessionEvents(req.params.id, {
      limit: limit ? Number(limit) : 100,
      offset: offset ? Number(offset) : undefined,
    })
    res.json({ events })
  } catch (err) {
    res.status(500).json({ error: `Failed to get session events: ${err}` })
  }
}
