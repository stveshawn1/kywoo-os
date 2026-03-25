import { EventEmitter } from 'events'
import { generateId } from '@kywoo/shared'
import type { AgentTask, AgentTaskEvent, AgentKind } from '@kywoo/shared'

interface TaskRuntime {
  task: AgentTask
  events: AgentTaskEvent[]
  emitter: EventEmitter
  done: boolean
}

export class AgentTaskRegistry {
  private tasks = new Map<string, TaskRuntime>()

  create(input: {
    workspaceId: string
    prompt: string
    agentKind: AgentKind
    targetDocumentId?: string
    targetAnnotationId?: string
  }): AgentTask {
    const task: AgentTask = {
      id: generateId('task'),
      workspaceId: input.workspaceId,
      agentKind: input.agentKind,
      status: 'queued',
      prompt: input.prompt,
      targetDocumentId: input.targetDocumentId,
      targetAnnotationId: input.targetAnnotationId,
      createdAt: Date.now(),
    }

    this.tasks.set(task.id, {
      task,
      events: [],
      emitter: new EventEmitter(),
      done: false,
    })

    return task
  }

  get(taskId: string): AgentTask | undefined {
    return this.tasks.get(taskId)?.task
  }

  updateStatus(taskId: string, status: AgentTask['status']): void {
    const runtime = this.tasks.get(taskId)
    if (!runtime) return
    runtime.task.status = status
    this.tasks.set(taskId, runtime)
  }

  pushEvent(taskId: string, event: AgentTaskEvent): void {
    const runtime = this.tasks.get(taskId)
    if (!runtime) return

    runtime.events.push(event)
    runtime.emitter.emit('event', event)

    if (event.type === 'completed' || event.type === 'failed') {
      runtime.done = true
      runtime.emitter.emit('done')
      if (event.type === 'completed') {
        runtime.task.status = 'completed'
      }
      if (event.type === 'failed') {
        runtime.task.status = 'failed'
      }
    }
  }

  listEvents(taskId: string): AgentTaskEvent[] {
    return this.tasks.get(taskId)?.events ?? []
  }

  subscribe(taskId: string, callback: (event: AgentTaskEvent) => void): () => void {
    const runtime = this.tasks.get(taskId)
    if (!runtime) return () => undefined

    const listener = (event: AgentTaskEvent) => callback(event)
    runtime.emitter.on('event', listener)
    return () => {
      runtime.emitter.off('event', listener)
    }
  }

  isDone(taskId: string): boolean {
    return this.tasks.get(taskId)?.done ?? false
  }

  stream(taskId: string): AsyncIterable<AgentTaskEvent> {
    const runtime = this.tasks.get(taskId)

    return (async function* streamEvents() {
      if (!runtime) {
        yield { type: 'failed', taskId, error: 'Task not found' }
        return
      }

      let cursor = 0

      while (true) {
        while (cursor < runtime.events.length) {
          yield runtime.events[cursor]
          cursor += 1
        }

        if (runtime.done) {
          return
        }

        await new Promise<void>((resolve) => {
          const onEvent = () => {
            runtime.emitter.off('done', onDone)
            resolve()
          }
          const onDone = () => {
            runtime.emitter.off('event', onEvent)
            resolve()
          }
          runtime.emitter.once('event', onEvent)
          runtime.emitter.once('done', onDone)
        })
      }
    })()
  }
}

let registry: AgentTaskRegistry | null = null

export function getAgentTaskRegistry(): AgentTaskRegistry {
  if (!registry) {
    registry = new AgentTaskRegistry()
  }
  return registry
}
