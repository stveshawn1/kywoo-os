import { execFileSync, spawn, type ChildProcess } from 'child_process'
import { existsSync } from 'fs'
import type {
  AgentInstallationStatus,
  AgentTask,
  AgentWorkspace,
} from '@kywoo/shared'
import { appendToDocumentById, setDocumentStatusById } from '../../storage/documents.js'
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
    parts.push(`Here is the current document content (this is our ongoing conversation context):\n\n${context.currentDocumentMarkdown}`)
  }
  if (context?.selectedText) {
    parts.push(`The user selected this text: "${context.selectedText}"`)
  }
  parts.push(`User's new question: ${prompt}`)
  return parts.join('\n\n')
}

export class CodexAdapter implements AgentRuntimeAdapter {
  readonly kind = 'codex' as const
  private command = resolveCommand('codex')
  private processes = new Map<string, ChildProcess>()

  async detectInstallation(): Promise<AgentInstallationStatus> {
    if (!this.command) {
      return { kind: this.kind, available: false, command: 'codex' }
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
      getAgentTaskRegistry().pushEvent(task.id, { type: 'failed', taskId: task.id, error: 'Codex CLI is not available' })
      return task
    }

    getAgentTaskRegistry().updateStatus(task.id, 'running')
    if (task.targetDocumentId) {
      await setDocumentStatusById(task.targetDocumentId, 'streaming')
    }

    // Codex doesn't support session resume, so we inject document content as context
    const fullPrompt = buildPromptWithContext(input.prompt, input.context)

    const args = [
      'exec',
      '--skip-git-repo-check',
      '--sandbox', 'danger-full-access',
      '--json',
      fullPrompt,
    ]

    // Strip API keys from child env — let Codex use its own OAuth auth
    const childEnv = { ...process.env }
    delete childEnv.OPENAI_API_KEY

    const child = spawn(installation.command, args, {
      cwd: workspace.rootPath,
      env: childEnv,
      stdio: ['ignore', 'pipe', 'pipe'],
    })

    this.processes.set(task.id, child)

    // Timeout: auto-cancel if no output for 2 minutes
    let lastActivityAt = Date.now()
    const TIMEOUT_MS = 2 * 60 * 1000
    const timeoutChecker = setInterval(() => {
      if (Date.now() - lastActivityAt > TIMEOUT_MS) {
        clearInterval(timeoutChecker)
        if (this.processes.has(task.id)) {
          console.warn(`[codex] Task ${task.id} timed out after ${TIMEOUT_MS / 1000}s of inactivity`)
          child.kill('SIGTERM')
          this.processes.delete(task.id)
          getAgentTaskRegistry().pushEvent(task.id, {
            type: 'failed', taskId: task.id,
            error: 'Task timed out — no response from Codex CLI for 2 minutes. Check Codex authentication (run `codex auth` in terminal).',
          })
          if (task.targetDocumentId) setDocumentStatusById(task.targetDocumentId, 'ready')
        }
      }
    }, 10_000)

    let stdoutBuffer = ''
    let stderrBuffer = ''

    child.stdout.on('data', async (chunk: Buffer) => {
      lastActivityAt = Date.now()
      stdoutBuffer += chunk.toString('utf-8')
      const lines = stdoutBuffer.split('\n')
      stdoutBuffer = lines.pop() || ''

      for (const line of lines) {
        if (!line.trim()) continue
        try {
          const event = JSON.parse(line) as Record<string, unknown>
          const msg = event.msg as Record<string, unknown> | undefined
          const type = typeof msg?.type === 'string' ? msg.type : null

          if (type === 'task_started') {
            getAgentTaskRegistry().pushEvent(task.id, {
              type: 'progress', taskId: task.id, message: 'Codex task started',
            })
          }

          if (type === 'agent_reasoning' && typeof msg?.text === 'string') {
            getAgentTaskRegistry().pushEvent(task.id, {
              type: 'progress', taskId: task.id, message: `[thinking] ${msg.text.slice(0, 150)}`,
            })
          }

          if (type === 'agent_message' && typeof msg?.message === 'string') {
            getAgentTaskRegistry().pushEvent(task.id, {
              type: 'text_delta', taskId: task.id, text: msg.message,
            })
            if (task.targetDocumentId) {
              await appendToDocumentById(task.targetDocumentId, msg.message)
            }
          }

          if (type === 'function_call') {
            const name = typeof msg?.name === 'string' ? msg.name : ''
            getAgentTaskRegistry().pushEvent(task.id, {
              type: 'progress', taskId: task.id, message: `[tool] ${name}`,
            })
          }

          if (type === 'function_call_output') {
            getAgentTaskRegistry().pushEvent(task.id, {
              type: 'progress', taskId: task.id, message: '[tool_result]',
            })
          }

          if (type === 'token_count') {
            getAgentTaskRegistry().pushEvent(task.id, {
              type: 'completed', taskId: task.id, summary: 'Codex task completed',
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
      lastActivityAt = Date.now()
      stderrBuffer += chunk.toString('utf-8')
    })

    child.on('error', async (error) => {
      this.processes.delete(task.id)
      getAgentTaskRegistry().pushEvent(task.id, { type: 'failed', taskId: task.id, error: error.message })
      if (task.targetDocumentId) await setDocumentStatusById(task.targetDocumentId, 'ready')
    })

    child.on('close', async (code) => {
      clearInterval(timeoutChecker)
      this.processes.delete(task.id)
      if (code !== 0 && !getAgentTaskRegistry().isDone(task.id)) {
        getAgentTaskRegistry().pushEvent(task.id, {
          type: 'failed', taskId: task.id,
          error: stderrBuffer.trim() || `Codex exited with code ${code ?? 'unknown'}`,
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
