import { generateId } from '@kywoo/shared'
import type { AgentWorkspace } from '@kywoo/shared'
import type { CreateWorkspaceInput } from './interface.js'

export class WorkspaceManager {
  private workspaces = new Map<string, AgentWorkspace>()

  async create(input: CreateWorkspaceInput): Promise<AgentWorkspace> {
    const workspace: AgentWorkspace = {
      id: generateId('ws'),
      rootPath: input.rootPath,
      repoPath: input.repoPath,
      branch: input.branch,
      visiblePaths: input.visiblePaths,
      createdAt: Date.now(),
    }

    this.workspaces.set(workspace.id, workspace)
    return workspace
  }

  get(id: string): AgentWorkspace | undefined {
    return this.workspaces.get(id)
  }

  list(): AgentWorkspace[] {
    return Array.from(this.workspaces.values())
  }
}

let workspaceManager: WorkspaceManager | null = null

export function getWorkspaceManager(): WorkspaceManager {
  if (!workspaceManager) {
    workspaceManager = new WorkspaceManager()
  }
  return workspaceManager
}
