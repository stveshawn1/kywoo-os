import { execFileSync } from 'child_process'
import { existsSync } from 'fs'
import { query, type SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import type {
  AgentInstallationStatus,
  AgentTask,
  AgentWorkspace,
} from '@kywoo/shared'
import { appendToDocumentById, setDocumentStatusById } from '../../storage/documents.js'
import { markSessionIdAsSpawned } from '../../api/agent-poller.js'
import { createAgentSession, updateAgentSession, appendSessionEvent } from '../../storage/agent-store.js'
import type { AgentRuntimeAdapter, CreateWorkspaceInput, EnvironmentContext, StartAgentTaskInput } from '../interface.js'
import { getWorkspaceManager } from '../workspaces.js'
import { getAgentTaskRegistry } from '../tasks.js'
import { createKywooMcpServer } from '../../llm/kywoo-mcp-inprocess.js'

function resolveCommand(command: string): string | null {
  try {
    return execFileSync('which', [command], { encoding: 'utf-8' }).trim()
  } catch { /* */ }
  const home = process.env.HOME || ''
  const directPaths = [
    `/opt/homebrew/bin/${command}`,
    `/usr/local/bin/${command}`,
    `${home}/.local/bin/${command}`,
    `${home}/.npm-global/bin/${command}`,
    `${home}/.nvm/current/bin/${command}`,
    `${home}/.cargo/bin/${command}`,
  ]
  for (const candidate of directPaths) {
    if (candidate && existsSync(candidate)) return candidate
  }
  return null
}

function buildPromptWithContext(prompt: string, context?: EnvironmentContext): string {
  const parts: string[] = []
  if (context?.currentDocumentMarkdown) {
    parts.push(`<current_document>\n${context.currentDocumentMarkdown}\n</current_document>`)
  }
  if (context?.selectedText) {
    parts.push(`<selected_text>\n${context.selectedText}\n</selected_text>`)
  }
  if (context?.projectStructure && context.projectStructure.length > 0) {
    parts.push(`<project_files>\n${context.projectStructure.join('\n')}\n</project_files>`)
  }
  parts.push(prompt)
  return parts.join('\n\n')
}

export class ClaudeCodeAdapter implements AgentRuntimeAdapter {
  readonly kind = 'claude_code' as const
  private command = resolveCommand('claude')
  private abortControllers = new Map<string, AbortController>()

  /** Map of documentId -> Claude Code session_id for session continuity */
  private documentSessions = new Map<string, string>()

  async detectInstallation(): Promise<AgentInstallationStatus> {
    if (!this.command) {
      return { kind: this.kind, available: false, command: 'claude' }
    }
    try {
      const version = execFileSync(this.command, ['--version'], { encoding: 'utf-8' }).trim()
      return { kind: this.kind, available: true, command: this.command, version }
    } catch {
      return { kind: this.kind, available: false, command: this.command }
    }
  }

  async createWorkspace(input: CreateWorkspaceInput): Promise<AgentWorkspace> {
    return getWorkspaceManager().create(input)
  }

  getSessionForDocument(documentId: string): string | undefined {
    return this.documentSessions.get(documentId)
  }

  async startTask(input: StartAgentTaskInput): Promise<AgentTask> {
    const task = getAgentTaskRegistry().create({
      workspaceId: input.workspaceId,
      prompt: input.prompt,
      agentKind: this.kind,
      targetDocumentId: input.targetDocumentId,
      targetAnnotationId: input.targetAnnotationId,
    })

    const workspace = getWorkspaceManager().get(input.workspaceId)
    if (!workspace) {
      getAgentTaskRegistry().pushEvent(task.id, { type: 'failed', taskId: task.id, error: 'Workspace not found' })
      return task
    }

    getAgentTaskRegistry().updateStatus(task.id, 'running')
    if (task.targetDocumentId) {
      await setDocumentStatusById(task.targetDocumentId, 'streaming')
    }

    // Existing session for resume
    const existingSessionId = input.sessionId
      || (input.targetDocumentId ? this.documentSessions.get(input.targetDocumentId) : undefined)

    const fullPrompt = buildPromptWithContext(input.prompt, input.context)
    const abortController = new AbortController()
    this.abortControllers.set(task.id, abortController)

    // Clean env — let SDK use subscription auth
    const cleanEnv: Record<string, string | undefined> = { ...process.env, KYWOO_SPAWNED: '1' }
    delete cleanEnv.ANTHROPIC_BASE_URL
    delete cleanEnv.ANTHROPIC_API_KEY
    delete cleanEnv.ANTHROPIC_MODEL

    // Run agent task in background (non-blocking)
    this.runAgentQuery(task, fullPrompt, {
      cwd: workspace.rootPath,
      resume: existingSessionId,
      abortController,
      env: cleanEnv,
      targetDocumentId: input.targetDocumentId,
    }).catch(err => {
      console.error(`[claude-code] Task ${task.id} unexpected error:`, err)
      if (!getAgentTaskRegistry().isDone(task.id)) {
        getAgentTaskRegistry().pushEvent(task.id, {
          type: 'failed', taskId: task.id,
          error: err.message || 'Unexpected error',
        })
      }
    })

    return task
  }

  private async runAgentQuery(
    task: AgentTask,
    prompt: string,
    opts: {
      cwd: string
      resume?: string
      abortController: AbortController
      env: Record<string, string | undefined>
      targetDocumentId?: string
    }
  ): Promise<void> {
    // Timeout: abort if no event for 3 minutes
    let lastActivityAt = Date.now()
    const TIMEOUT_MS = 3 * 60 * 1000
    const timeoutChecker = setInterval(() => {
      if (Date.now() - lastActivityAt > TIMEOUT_MS) {
        clearInterval(timeoutChecker)
        console.warn(`[claude-code] Task ${task.id} timed out after ${TIMEOUT_MS / 1000}s of inactivity`)
        opts.abortController.abort()
        if (!getAgentTaskRegistry().isDone(task.id)) {
          getAgentTaskRegistry().pushEvent(task.id, {
            type: 'failed', taskId: task.id,
            error: 'Task timed out — no response for 3 minutes.',
          })
          if (opts.targetDocumentId) setDocumentStatusById(opts.targetDocumentId, 'ready')
        }
      }
    }, 10_000)

    // Create persistent session record
    const session = createAgentSession({
      agentId: 'agent_code',
      prompt,
      rootPath: opts.cwd,
      triggeredBy: 'user',
    })
    updateAgentSession(session.id, { status: 'running' })

    try {
      const kywooMcp = createKywooMcpServer()

      const q = query({
        prompt,
        options: {
          abortController: opts.abortController,
          cwd: opts.cwd,
          resume: opts.resume,
          permissionMode: 'bypassPermissions',
          allowDangerouslySkipPermissions: true,
          settingSources: ['user', 'project'],
          mcpServers: { kywoo: kywooMcp as never },
          env: opts.env,
        }
      })

      for await (const msg of q) {
        lastActivityAt = Date.now()
        this.handleSDKMessage(task, msg, opts.targetDocumentId)

        // Persist significant events
        if (msg.type === 'assistant' || msg.type === 'result' || (msg.type === 'system' && msg.subtype === 'init')) {
          appendSessionEvent(session.id, msg.type, msg)
        }

        // Capture SDK session ID
        if (msg.type === 'system' && msg.subtype === 'init') {
          const sdkSessionId = (msg as Record<string, unknown>).session_id as string | undefined
          if (sdkSessionId) {
            updateAgentSession(session.id, { sdkSessionId })
          }
        }

        // Final result
        if (msg.type === 'result') {
          updateAgentSession(session.id, {
            status: msg.subtype === 'success' ? 'completed' : 'failed',
            costUsd: msg.total_cost_usd ?? 0,
            numTurns: msg.num_turns ?? 0,
            completedAt: new Date().toISOString(),
            errorMessage: msg.subtype === 'success' ? undefined : JSON.stringify(msg),
          })
        }
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Agent SDK error'
      updateAgentSession(session.id, {
        status: 'failed',
        errorMessage: message,
        completedAt: new Date().toISOString(),
      })
      if (!getAgentTaskRegistry().isDone(task.id)) {
        getAgentTaskRegistry().pushEvent(task.id, { type: 'failed', taskId: task.id, error: message })
        if (opts.targetDocumentId) await setDocumentStatusById(opts.targetDocumentId, 'ready')
      }
    } finally {
      clearInterval(timeoutChecker)
      this.abortControllers.delete(task.id)
    }
  }

  private handleSDKMessage(task: AgentTask, msg: SDKMessage, targetDocumentId?: string): void {
    // System init — capture session_id
    if (msg.type === 'system' && msg.subtype === 'init') {
      const sessionId = (msg as Record<string, unknown>).session_id as string | undefined
      if (sessionId && targetDocumentId) {
        this.documentSessions.set(targetDocumentId, sessionId)
        markSessionIdAsSpawned(sessionId)
      }
      getAgentTaskRegistry().pushEvent(task.id, {
        type: 'progress', taskId: task.id,
        message: sessionId
          ? `Claude Code session started (${sessionId.slice(0, 8)}...)`
          : 'Claude Code session started',
      })
    }

    // System status/tool progress
    if (msg.type === 'system' && msg.subtype && msg.subtype !== 'init') {
      getAgentTaskRegistry().pushEvent(task.id, {
        type: 'progress', taskId: task.id,
        message: `[system] ${msg.subtype}`,
      })
    }

    // Assistant message — text + tool use
    if (msg.type === 'assistant') {
      const content = msg.message?.content
      if (Array.isArray(content)) {
        for (const block of content) {
          if (block.type === 'text' && typeof block.text === 'string' && block.text) {
            getAgentTaskRegistry().pushEvent(task.id, {
              type: 'text_delta', taskId: task.id, text: block.text,
            })
            if (targetDocumentId) {
              appendToDocumentById(targetDocumentId, block.text)
            }
          }
          if (block.type === 'tool_use') {
            getAgentTaskRegistry().pushEvent(task.id, {
              type: 'progress', taskId: task.id,
              message: `[tool] ${block.name || 'unknown'}`,
            })
          }
        }
      }

      // Capture session_id from assistant messages
      const sessionId = (msg as Record<string, unknown>).session_id as string | undefined
      if (sessionId && targetDocumentId) {
        this.documentSessions.set(targetDocumentId, sessionId)
      }
    }

    // Result — completed or error
    if (msg.type === 'result') {
      const sessionId = (msg as Record<string, unknown>).session_id as string | undefined
      if (sessionId && targetDocumentId) {
        this.documentSessions.set(targetDocumentId, sessionId)
      }

      if (msg.subtype !== 'success') {
        getAgentTaskRegistry().pushEvent(task.id, {
          type: 'failed', taskId: task.id,
          error: JSON.stringify(msg),
        })
        if (targetDocumentId) setDocumentStatusById(targetDocumentId, 'ready')
      } else {
        getAgentTaskRegistry().pushEvent(task.id, {
          type: 'completed', taskId: task.id,
          summary: `Cost: $${msg.total_cost_usd?.toFixed(4) || '?'} | Turns: ${msg.num_turns || '?'}`,
        })
        if (targetDocumentId) setDocumentStatusById(targetDocumentId, 'ready')
      }
    }
  }

  async cancelTask(taskId: string): Promise<void> {
    const controller = this.abortControllers.get(taskId)
    if (controller) {
      controller.abort()
      this.abortControllers.delete(taskId)
    }
    getAgentTaskRegistry().updateStatus(taskId, 'cancelled')
  }
}
