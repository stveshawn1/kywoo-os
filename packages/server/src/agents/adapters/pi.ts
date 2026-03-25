import { execFileSync, spawn, type ChildProcess } from 'child_process'
import { existsSync } from 'fs'
import type {
  AgentInstallationStatus,
  AgentTask,
  AgentWorkspace,
} from '@kywoo/shared'
import { appendToDocumentById, setDocumentStatusById } from '../../storage/documents.js'
import { markSessionIdAsSpawned } from '../../api/agent-poller.js'
import type { AgentRuntimeAdapter, CreateWorkspaceInput, EnvironmentContext, StartAgentTaskInput } from '../interface.js'
import { getWorkspaceManager } from '../workspaces.js'
import { getAgentTaskRegistry } from '../tasks.js'

function resolveCommand(command: string): string | null {
  try {
    return execFileSync('which', [command], { encoding: 'utf-8' }).trim()
  } catch {
    // Fallback to known locations
  }
  const home = process.env.HOME || ''
  const directPaths = [
    `/opt/homebrew/bin/${command}`,
    `/usr/local/bin/${command}`,
    `${home}/.local/bin/${command}`,
    `${home}/.npm-global/bin/${command}`,
    `${home}/.nvm/current/bin/${command}`,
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

export class PiAdapter implements AgentRuntimeAdapter {
  readonly kind = 'pi' as const
  private command = resolveCommand('pi')
  private processes = new Map<string, ChildProcess>()

  /** Map of documentId -> Pi session file path for session continuity */
  private documentSessions = new Map<string, string>()

  async detectInstallation(): Promise<AgentInstallationStatus> {
    if (!this.command) {
      return { kind: this.kind, available: false, command: 'pi' }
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

    const installation = await this.detectInstallation()
    if (!installation.available || !installation.command) {
      getAgentTaskRegistry().pushEvent(task.id, { type: 'failed', taskId: task.id, error: 'Pi coding agent CLI is not available' })
      return task
    }

    getAgentTaskRegistry().updateStatus(task.id, 'running')
    if (task.targetDocumentId) {
      await setDocumentStatusById(task.targetDocumentId, 'streaming')
    }

    const fullPrompt = buildPromptWithContext(input.prompt, input.context)

    const args: string[] = ['-p', fullPrompt, '--mode', 'json']

    // Session continuity: use --session to resume from a specific JSONL file
    const existingSession = input.targetDocumentId
      ? this.documentSessions.get(input.targetDocumentId)
      : undefined
    if (existingSession) {
      args.push('--session', existingSession)
      args.push('-c') // continue previous session
    }

    // Don't pass provider API keys from the server's .env to Pi —
    // let it use its own authentication (/login credentials)
    const childEnv: Record<string, string | undefined> = { ...process.env, KYWOO_SPAWNED: '1' }
    delete childEnv.ANTHROPIC_API_KEY
    delete childEnv.ANTHROPIC_BASE_URL
    delete childEnv.OPENAI_API_KEY

    const child = spawn(installation.command, args, {
      cwd: workspace.rootPath,
      env: childEnv,
      stdio: ['ignore', 'pipe', 'pipe'],
    })

    this.processes.set(task.id, child)

    let stdoutBuffer = ''
    let stderrBuffer = ''

    child.stdout.on('data', async (chunk: Buffer) => {
      stdoutBuffer += chunk.toString('utf-8')
      const lines = stdoutBuffer.split('\n')
      stdoutBuffer = lines.pop() || ''

      for (const line of lines) {
        if (!line.trim()) continue
        try {
          const event = JSON.parse(line) as Record<string, unknown>

          // Session metadata — capture session id and file path
          if (event.type === 'session') {
            const sessionId = typeof event.id === 'string' ? event.id : undefined
            if (sessionId && input.targetDocumentId) {
              // Pi stores sessions at ~/.pi/agent/sessions/<encoded-cwd>/<timestamp>_<id>.jsonl
              // We track by session id; the actual file is resolved during sync
              this.documentSessions.set(input.targetDocumentId, sessionId)
              markSessionIdAsSpawned(sessionId)
            }
            getAgentTaskRegistry().pushEvent(task.id, {
              type: 'progress', taskId: task.id,
              message: existingSession
                ? `Pi session continued`
                : `Pi new session${sessionId ? ` (${sessionId.slice(0, 8)}...)` : ''}`,
            })
          }

          // Agent lifecycle
          if (event.type === 'agent_start') {
            getAgentTaskRegistry().pushEvent(task.id, {
              type: 'progress', taskId: task.id, message: 'Pi agent started',
            })
          }

          // Streaming message updates — the main content flow
          if (event.type === 'message_update') {
            const ame = event.assistantMessageEvent as Record<string, unknown> | undefined
            if (!ame) continue

            const ameType = ame.type as string

            // Text content delta
            if (ameType === 'text_delta' && typeof ame.delta === 'string') {
              getAgentTaskRegistry().pushEvent(task.id, {
                type: 'text_delta', taskId: task.id, text: ame.delta,
              })
              if (task.targetDocumentId) {
                await appendToDocumentById(task.targetDocumentId, ame.delta)
              }
            }

            // Tool use events
            if (ameType === 'tool_use_start') {
              const partial = ame.partial as Record<string, unknown> | undefined
              const toolName = typeof partial?.name === 'string' ? partial.name : 'unknown'
              getAgentTaskRegistry().pushEvent(task.id, {
                type: 'progress', taskId: task.id, message: `[tool] ${toolName}`,
              })
            }
          }

          // Tool execution lifecycle
          if (event.type === 'tool_execution_start') {
            const toolName = typeof event.toolName === 'string' ? event.toolName : ''
            getAgentTaskRegistry().pushEvent(task.id, {
              type: 'progress', taskId: task.id, message: `[executing] ${toolName}`,
            })
          }

          if (event.type === 'tool_execution_end') {
            getAgentTaskRegistry().pushEvent(task.id, {
              type: 'progress', taskId: task.id, message: '[tool_result]',
            })
          }

          // Message end — a full message is complete
          if (event.type === 'message_end') {
            const msg = event.message as Record<string, unknown> | undefined
            if (msg?.role === 'assistant') {
              // Check for error
              const errMsg = typeof msg.errorMessage === 'string' ? msg.errorMessage : undefined
              if (errMsg) {
                getAgentTaskRegistry().pushEvent(task.id, {
                  type: 'progress', taskId: task.id, message: `[error] ${errMsg}`,
                })
              }
            }
          }

          // Agent end — task completed
          if (event.type === 'agent_end') {
            getAgentTaskRegistry().pushEvent(task.id, {
              type: 'completed', taskId: task.id, summary: 'Pi task completed',
            })
            if (task.targetDocumentId) {
              await setDocumentStatusById(task.targetDocumentId, 'ready')
            }
          }
        } catch {
          // Ignore non-JSON lines
        }
      }
    })

    child.stderr.on('data', (chunk: Buffer) => {
      stderrBuffer += chunk.toString('utf-8')
    })

    child.on('error', async (error) => {
      this.processes.delete(task.id)
      getAgentTaskRegistry().pushEvent(task.id, { type: 'failed', taskId: task.id, error: error.message })
      if (task.targetDocumentId) await setDocumentStatusById(task.targetDocumentId, 'ready')
    })

    child.on('close', async (code) => {
      this.processes.delete(task.id)
      if (code !== 0 && !getAgentTaskRegistry().isDone(task.id)) {
        getAgentTaskRegistry().pushEvent(task.id, {
          type: 'failed', taskId: task.id,
          error: stderrBuffer.trim() || `Pi exited with code ${code ?? 'unknown'}`,
        })
        if (task.targetDocumentId) await setDocumentStatusById(task.targetDocumentId, 'ready')
      }
      // If process exited cleanly but we never got agent_end, mark completed
      if (code === 0 && !getAgentTaskRegistry().isDone(task.id)) {
        getAgentTaskRegistry().pushEvent(task.id, {
          type: 'completed', taskId: task.id, summary: 'Pi task completed',
        })
        if (task.targetDocumentId) await setDocumentStatusById(task.targetDocumentId, 'ready')
      }
    })

    return task
  }

  async cancelTask(taskId: string): Promise<void> {
    const child = this.processes.get(taskId)
    if (child) { child.kill('SIGTERM'); this.processes.delete(taskId) }
    getAgentTaskRegistry().updateStatus(taskId, 'cancelled')
  }
}
