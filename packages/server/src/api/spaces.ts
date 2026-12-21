import type { Request, Response } from 'express'
import { listSpaces, getSpace, createSpace, updateSpace, deleteSpace } from '../storage/documents.js'

export async function handleListSpaces(_req: Request, res: Response): Promise<void> {
  res.json({ spaces: listSpaces() })
}

export async function handleCreateSpace(req: Request, res: Response): Promise<void> {
  const { name, icon } = req.body as { name?: string; icon?: string }
  if (!name) {
    res.status(400).json({ error: 'name is required' })
    return
  }
  const space = createSpace(name, icon)
  res.json(space)
}

export async function handleUpdateSpace(req: Request, res: Response): Promise<void> {
  const { id } = req.params
  const { name, icon } = req.body as { name?: string; icon?: string }
  const space = updateSpace(id, { name, icon })
  if (!space) {
    res.status(404).json({ error: 'Space not found' })
    return
  }
  res.json(space)
}

export async function handleDeleteSpace(req: Request, res: Response): Promise<void> {
  const { id } = req.params
  const success = deleteSpace(id)
  if (!success) {
    res.status(400).json({ error: 'Cannot delete default space' })
    return
  }
  res.json({ success: true })
}
