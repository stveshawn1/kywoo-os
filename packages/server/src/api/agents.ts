import type { Request, Response } from 'express'
import { getAgentAdapter, listAgentAdapters } from '../agents/index.js'
import { getWorkspaceManager } from '../agents/workspaces.js'
import { getAgentTaskRegistry } from '../agents/tasks.js'
import { getNotesDir } from '../storage/documents.js'

export async function handleDiscoverAgents(_req: Request, res: Response): Promise<void> {
  const agents = await Promise.all(
    listAgentAdapters().map(async (adapter) => ({
      ...(await adapter.detectInstallation()),
    }))
  )

  res.json({ agents })
}

export async function handleCreateWorkspace(req: Request, res: Response): Promise<void> {
  const { rootPath, repoPath, branch, visiblePaths, agentKind } = req.body as {
    rootPath: string
    repoPath?: string
    branch?: string
    visiblePaths?: string[]
    agentKind?: 'claude_code' | 'codex'
  }

  const effectiveRoot = rootPath || getNotesDir()

  const workspace = agentKind
    ? await getAgentAdapter(agentKind).createWorkspace({ rootPath: effectiveRoot, repoPath, branch, visiblePaths })
    : await getWorkspaceManager().create({ rootPath: effectiveRoot, repoPath, branch, visiblePaths })

  res.json(workspace)
}

export async function handleCreateAgentTask(req: Request, res: Response): Promise<void> {
  const {
    agentKind,
    workspaceId,
    prompt,
    targetDocumentId,
    targetAnnotationId,
  } = req.body as {
    agentKind: 'claude_code' | 'codex'
    workspaceId: string
    prompt: string
    targetDocumentId?: string
    targetAnnotationId?: string
  }

  if (!agentKind || !workspaceId || !prompt) {
    res.status(400).json({ error: 'agentKind, workspaceId, and prompt are required' })
    return
  }

  try {
    const task = await getAgentAdapter(agentKind).startTask({
      workspaceId,
      prompt,
      targetDocumentId,
      targetAnnotationId,
    })
    res.json(task)
  } catch (error) {
    res.status(500).json({
      error: error instanceof Error ? error.message : 'Failed to start agent task',
    })
  }
}

/**
 * Quick task: auto-creates workspace + starts task in one call.
 * Frontend doesn't need to manage workspace lifecycle.
 */
export async function handleQuickAgentTask(req: Request, res: Response): Promise<void> {
  const {
    agentKind,
    prompt,
    rootPath,
    targetDocumentId,
    context,
  } = req.body as {
    agentKind: 'claude_code' | 'codex'
    prompt: string
    rootPath: string
    targetDocumentId?: string
    context?: { currentDocumentMarkdown?: string; selectedText?: string; projectStructure?: string[] }
  }

  if (!agentKind || !prompt) {
    res.status(400).json({ error: 'agentKind and prompt are required' })
    return
  }

  // Default rootPath to notes directory if not provided
  const effectiveRootPath = rootPath || getNotesDir()

  try {
    const adapter = getAgentAdapter(agentKind)
    const workspace = await adapter.createWorkspace({ rootPath: effectiveRootPath })

    // For Claude Code, look up existing session for this document
    let sessionId: string | undefined
    if (agentKind === 'claude_code' && targetDocumentId) {
      const ccAdapter = adapter as import('../agents/adapters/claude-code.js').ClaudeCodeAdapter
      sessionId = ccAdapter.getSessionForDocument(targetDocumentId)
    }

    const task = await adapter.startTask({
      workspaceId: workspace.id,
      prompt,
      targetDocumentId,
      context,
      sessionId,
    })
    res.json({ taskId: task.id, workspaceId: workspace.id, task })
  } catch (error) {
    res.status(500).json({
      error: error instanceof Error ? error.message : 'Failed to start agent task',
    })
  }
}

export async function handleCancelAgentTask(req: Request, res: Response): Promise<void> {
  const { id } = req.params
  const task = getAgentTaskRegistry().get(id)
  if (!task) {
    res.status(404).json({ error: 'Task not found' })
    return
  }

  try {
    const adapter = getAgentAdapter(task.agentKind)
    await adapter.cancelTask(id)
    res.json({ ok: true })
  } catch (error) {
    res.status(500).json({
      error: error instanceof Error ? error.message : 'Failed to cancel task',
    })
  }
}

export function handleGetAgentTask(req: Request, res: Response): void {
  const { id } = req.params
  const task = getAgentTaskRegistry().get(id)
  if (!task) {
    res.status(404).json({ error: 'Task not found' })
    return
  }

  res.json({
    task,
    events: getAgentTaskRegistry().listEvents(id),
  })
}

export function handleStreamAgentTask(req: Request, res: Response): void {
  const { id } = req.params
  const task = getAgentTaskRegistry().get(id)

  if (!task) {
    res.status(404).json({ error: 'Task not found' })
    return
  }

  res.setHeader('Content-Type', 'text/event-stream')
  res.setHeader('Cache-Control', 'no-cache')
  res.setHeader('Connection', 'keep-alive')

  for (const event of getAgentTaskRegistry().listEvents(id)) {
    res.write(`data: ${JSON.stringify(event)}\n\n`)
  }

  if (getAgentTaskRegistry().isDone(id)) {
    res.end()
    return
  }

  const unsubscribe = getAgentTaskRegistry().subscribe(id, (event) => {
    res.write(`data: ${JSON.stringify(event)}\n\n`)
    if (event.type === 'completed' || event.type === 'failed') {
      unsubscribe()
      res.end()
    }
  })

  req.on('close', () => {
    unsubscribe()
  })
}
