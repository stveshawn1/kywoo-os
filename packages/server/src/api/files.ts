import type { Request, Response } from 'express'
import {
  createAnnotation,
  createDocument,
  deleteDocumentByFilename,
  duplicateDocument,
  getDocumentByFilename,
  getDocumentSortInfo,
  getNotesDir,
  insertAtPosition,
  listDocuments,
  moveDocument,
  reorderDocument,
  updateAnnotationStatus,
  updateAnnotationTarget,
  updateDocumentByFilename,
} from '../storage/documents.js'

export async function handleListFiles(req: Request, res: Response): Promise<void> {
  const spaceId = req.query.spaceId as string | undefined
  const files = await listDocuments(spaceId)
  res.json({ files, notesDir: getNotesDir() })
}

export async function handleCreateFile(req: Request, res: Response): Promise<void> {
  const {
    title,
    content,
    parent,
    originAnnotationId,
    spaceId,
  } = req.body as {
    title: string
    content: string
    parent?: string
    originAnnotationId?: string
    spaceId?: string
  }

  if (!title) {
    res.status(400).json({ error: 'title is required' })
    return
  }

  const file = await createDocument({
    title,
    markdown: content || '',
    sourceType: parent ? 'ai_followup' : 'human',
    parentDocumentId: parent,
    originAnnotationId,
    spaceId,
  })

  if (originAnnotationId) {
    updateAnnotationTarget(originAnnotationId, file.id)
  }

  res.json(file)
}

export async function handleGetFile(req: Request, res: Response): Promise<void> {
  const { filename } = req.params
  const file = await getDocumentByFilename(filename)

  if (!file) {
    res.status(404).json({ error: 'File not found' })
    return
  }

  res.json({
    filename: file.filename,
    id: file.id,
    title: file.title,
    content: file.markdown,
    structuredContent: file.content,
    annotations: file.annotations,
    meta: {
      status: file.status,
      source_type: file.sourceType,
      parent: file.parentDocumentId,
      origin_annotation: file.originAnnotationId,
    },
    createdAt: file.createdAt,
    updatedAt: file.updatedAt,
    parent: file.parentDocumentId,
    originAnnotationId: file.originAnnotationId,
  })
}

export async function handleUpdateFile(req: Request, res: Response): Promise<void> {
  const { filename } = req.params
  const { content, title } = req.body as { content: string; title?: string }

  const file = await updateDocumentByFilename(filename, {
    markdown: content,
    title,
  })

  if (!file) {
    res.status(404).json({ error: 'File not found' })
    return
  }

  res.json({
    filename: file.filename,
    id: file.id,
    title: file.title,
    updatedAt: file.updatedAt,
    size: file.size,
  })
}

export async function handleDeleteFile(req: Request, res: Response): Promise<void> {
  const { filename } = req.params
  const deleted = await deleteDocumentByFilename(filename)

  if (!deleted) {
    res.status(404).json({ error: 'File not found' })
    return
  }

  res.json({ success: true })
}

export async function handleUpdateAnnotationStatus(req: Request, res: Response): Promise<void> {
  const { annotationId } = req.params
  const { status } = req.body as { status: string }

  if (!status) {
    res.status(400).json({ error: 'status is required' })
    return
  }

  try {
    updateAnnotationStatus(annotationId, status)
    res.json({ success: true })
  } catch (error) {
    res.status(500).json({
      error: error instanceof Error ? error.message : 'Failed to update annotation',
    })
  }
}

export async function handleCreateAnnotation(req: Request, res: Response): Promise<void> {
  const { id: documentId } = req.params
  const {
    selectedText,
    anchor,
    kind,
    status,
    commentText,
  } = req.body as {
    selectedText: string
    anchor?: Record<string, unknown>
    kind?: 'follow_up' | 'comment' | 'ai_action'
    status?: 'pending' | 'streaming' | 'completed' | 'error'
    commentText?: string
  }

  if (!selectedText) {
    res.status(400).json({ error: 'selectedText is required' })
    return
  }

  try {
    const annotation = await createAnnotation({
      documentId,
      selectedText,
      anchor: (anchor || {}) as {
        nodeId?: string
        startOffset?: number
        endOffset?: number
        quote?: string
        contextBefore?: string
        contextAfter?: string
      },
      kind,
      status,
      commentText,
    })
    res.json(annotation)
  } catch (error) {
    res.status(404).json({
      error: error instanceof Error ? error.message : 'Failed to create annotation',
    })
  }
}

// ─── Tree operations ─────────────────────────────────────

export async function handleMoveFile(req: Request, res: Response): Promise<void> {
  const { filename } = req.params
  const { parentId, beforeId, afterId } = req.body as {
    parentId?: string | null
    beforeId?: string   // place before this sibling
    afterId?: string    // place after this sibling
  }
  const file = await getDocumentByFilename(filename)
  if (!file) { res.status(404).json({ error: 'File not found' }); return }

  // Determine target parent and sort position
  let targetParent: string | null = parentId ?? null
  let sortOrder: number | undefined

  if (beforeId) {
    const ref = getDocumentSortInfo(beforeId)
    if (ref) {
      targetParent = ref.parentDocumentId
      insertAtPosition(targetParent, ref.sortOrder)
      sortOrder = ref.sortOrder
    }
  } else if (afterId) {
    const ref = getDocumentSortInfo(afterId)
    if (ref) {
      targetParent = ref.parentDocumentId
      const newPos = ref.sortOrder + 1
      insertAtPosition(targetParent, newPos)
      sortOrder = newPos
    }
  }

  const ok = moveDocument(file.id, targetParent, sortOrder)
  if (!ok) { res.status(400).json({ error: 'Invalid move (circular reference)' }); return }
  res.json({ success: true })
}

export async function handleCopyFile(req: Request, res: Response): Promise<void> {
  const { filename } = req.params
  const file = await getDocumentByFilename(filename)
  if (!file) { res.status(404).json({ error: 'File not found' }); return }
  const copy = await duplicateDocument(file.id)
  if (!copy) { res.status(500).json({ error: 'Failed to copy' }); return }
  res.json(copy)
}
