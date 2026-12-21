/**
 * Persona API — REST endpoints for Kywoo's identity, documents, and memory system.
 *
 * Routes:
 *   GET    /api/persona/presets              — list soul presets
 *   GET    /api/persona/presets/:id          — get one preset
 *   POST   /api/persona/soul/init            — initialize soul from preset
 *   GET    /api/persona/documents/:type      — get a document (soul/system/user_profile)
 *   PUT    /api/persona/documents/:type      — update a document
 *   GET    /api/persona/context              — get all persona context (for prompt assembly)
 *   GET    /api/persona/memory               — list memory entries
 *   POST   /api/persona/memory               — create memory entry
 *   PATCH  /api/persona/memory/:id           — update memory entry
 *   DELETE /api/persona/memory/:id           — delete memory entry
 *   GET    /api/persona/memory/index/:cat    — get categorical index
 *   GET    /api/persona/memory/stats         — memory stats
 *   POST   /api/persona/soul-input           — add a soul input signal
 *   GET    /api/persona/soul-inputs          — get unprocessed soul inputs
 *   GET    /api/persona/status               — overall persona setup status
 */

import type { Request, Response } from 'express'
import { listPresetSummaries, getPresetById } from '../persona/soul-presets.js'
import {
  getDocument,
  upsertDocument,
  initSoulFromPreset,
  getPersonaContext,
  type DocType,
} from '../persona/documents.js'
import {
  createMemory,
  getMemory,
  updateMemory,
  deleteMemory,
  listMemory,
  getCategoryIndex,
  getMemoryStats,
  addSoulInput,
  getUnprocessedSoulInputs,
  type MemoryCategory,
  type MemorySourceType,
} from '../persona/memory.js'

// ── Soul Presets ────────────────────────────────────────────

export function handleListPresets(_req: Request, res: Response): void {
  res.json(listPresetSummaries())
}

export function handleGetPreset(req: Request, res: Response): void {
  const preset = getPresetById(req.params.id)
  if (!preset) {
    res.status(404).json({ error: 'preset not found' })
    return
  }
  res.json(preset)
}

export function handleInitSoul(req: Request, res: Response): void {
  const { presetId } = req.body
  if (!presetId || typeof presetId !== 'string') {
    res.status(400).json({ error: 'presetId required' })
    return
  }
  const doc = initSoulFromPreset(presetId)
  if (!doc) {
    res.status(404).json({ error: 'preset not found' })
    return
  }
  res.json(doc)
}

// ── Documents ──────────────────────────────────────────────

const VALID_DOC_TYPES: DocType[] = ['soul', 'system', 'user_profile']

export function handleGetDocument(req: Request, res: Response): void {
  const docType = req.params.type as DocType
  if (!VALID_DOC_TYPES.includes(docType)) {
    res.status(400).json({ error: `invalid doc type, must be one of: ${VALID_DOC_TYPES.join(', ')}` })
    return
  }
  const doc = getDocument(docType)
  if (!doc) {
    res.status(404).json({ error: `${docType} not initialized` })
    return
  }
  res.json(doc)
}

export function handleUpdateDocument(req: Request, res: Response): void {
  const docType = req.params.type as DocType
  if (!VALID_DOC_TYPES.includes(docType)) {
    res.status(400).json({ error: `invalid doc type` })
    return
  }
  const { content, metadata } = req.body
  if (!content || typeof content !== 'string') {
    res.status(400).json({ error: 'content required' })
    return
  }
  const doc = upsertDocument(docType, content, metadata)
  res.json(doc)
}

// ── Persona Context (for prompt assembly) ──────────────────

export function handleGetPersonaContext(_req: Request, res: Response): void {
  res.json(getPersonaContext())
}

// ── Memory ─────────────────────────────────────────────────

export function handleListMemory(req: Request, res: Response): void {
  res.json(listMemory({
    category: req.query.category as MemoryCategory | undefined,
    tag: req.query.tag as string | undefined,
    sourceType: (req.query.sourceType as string | undefined) as MemorySourceType | undefined,
    limit: req.query.limit ? parseInt(req.query.limit as string, 10) : undefined,
    offset: req.query.offset ? parseInt(req.query.offset as string, 10) : undefined,
    since: req.query.since as string | undefined,
  }))
}

export function handleCreateMemory(req: Request, res: Response): void {
  const { content, category, tags, sourceType, sourceRef } = req.body
  if (!content || typeof content !== 'string') {
    res.status(400).json({ error: 'content required' })
    return
  }
  const entry = createMemory({ content, category, tags, sourceType, sourceRef })
  res.status(201).json(entry)
}

export function handleUpdateMemory(req: Request, res: Response): void {
  const { id } = req.params
  const { content, category, tags } = req.body
  const updated = updateMemory(id, { content, category, tags })
  if (!updated) {
    res.status(404).json({ error: 'memory entry not found' })
    return
  }
  res.json(updated)
}

export function handleDeleteMemory(req: Request, res: Response): void {
  const deleted = deleteMemory(req.params.id)
  if (!deleted) {
    res.status(404).json({ error: 'memory entry not found' })
    return
  }
  res.json({ ok: true })
}

export function handleGetCategoryIndex(req: Request, res: Response): void {
  const category = req.params.cat as MemoryCategory
  const markdown = getCategoryIndex(category)
  res.json({ category, markdown })
}

export function handleGetMemoryStats(_req: Request, res: Response): void {
  res.json(getMemoryStats())
}

// ── Soul Inputs ────────────────────────────────────────────

export function handleAddSoulInput(req: Request, res: Response): void {
  const { signalType, content, strength, sourceRef } = req.body
  if (!signalType || !content) {
    res.status(400).json({ error: 'signalType and content required' })
    return
  }
  const id = addSoulInput(signalType, content, strength, sourceRef)
  res.status(201).json({ id })
}

export function handleGetSoulInputs(_req: Request, res: Response): void {
  res.json(getUnprocessedSoulInputs())
}

// ── Status ─────────────────────────────────────────────────

export function handlePersonaStatus(_req: Request, res: Response): void {
  const soul = getDocument('soul')
  const system = getDocument('system')
  const userProfile = getDocument('user_profile')
  const memStats = getMemoryStats()

  res.json({
    soulInitialized: !!soul,
    soulPreset: soul?.metadata ? (soul.metadata as Record<string, unknown>).presetId : null,
    systemInitialized: !!system,
    userProfileInitialized: !!userProfile,
    memoryEntries: memStats.total,
    pendingSoulInputs: memStats.pendingSoulInputs,
    setupComplete: !!soul && !!userProfile,
  })
}
