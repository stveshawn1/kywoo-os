import fs from 'fs/promises'
import path from 'path'
import crypto from 'crypto'
import { generateId } from '@kywoo/shared'
import type {
  Annotation,
  CreateAnnotationInput,
  CreateDocumentInput,
  DocumentAnchor,
  DocumentDetail,
  KnowledgeSpace,
  DocumentNode,
  DocumentRecord,
  DocumentRelation,
  StructuredDocument,
  UpdateDocumentInput,
} from '@kywoo/shared'
import { getDatabase } from './sessions.js'

let NOTES_DIR = process.env.KYWOO_NOTES_DIR || path.resolve(process.cwd(), '../../notes')

export function setNotesDir(dir: string): void {
  NOTES_DIR = dir
}

interface DocumentRow {
  id: string
  filename: string
  title: string
  slug: string
  created_at: string
  updated_at: string
  status: string
  source_type: string
  sync_state: string
  parent_document_id: string | null
  origin_annotation_id: string | null
  space_id: string | null
  sort_order: number
}

interface DocumentContentRow {
  document_id: string
  schema_version: number
  content_json: string
  markdown_shadow: string
}

interface AnnotationRow {
  id: string
  document_id: string
  kind: string
  status: string
  anchor_json: string
  selected_text: string
  quote: string | null
  comment_text: string | null
  target_document_id: string | null
  target_task_id: string | null
  created_at: string
  updated_at: string
}

interface RelationRow {
  id: string
  from_document_id: string
  to_document_id: string
  type: string
  annotation_id: string | null
  created_at: string
}

export async function ensureNotesDir(): Promise<void> {
  await fs.mkdir(NOTES_DIR, { recursive: true })
}

export function getNotesDir(): string {
  return NOTES_DIR
}

function slugifyTitle(title: string): string {
  return title
    .replace(/[^\w\u4e00-\u9fff\u3040-\u309f\u30a0-\u30ff-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60) || 'untitled'
}

function generateFilename(title: string, existing: Set<string>): string {
  const datePrefix = new Date().toISOString().slice(0, 10)
  const slug = slugifyTitle(title)
  let filename = `${datePrefix}-${slug}.md`
  let counter = 1
  while (existing.has(filename)) {
    filename = `${datePrefix}-${slug}-${counter}.md`
    counter += 1
  }
  return filename
}

function extractFrontmatter(content: string): { meta: Record<string, string>; body: string } {
  const match = content.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/)
  if (!match) return { meta: {}, body: content }

  const meta: Record<string, string> = {}
  for (const line of match[1].split('\n')) {
    const colonIdx = line.indexOf(': ')
    if (colonIdx > 0) {
      meta[line.slice(0, colonIdx).trim()] = line.slice(colonIdx + 2).trim()
    }
  }

  return { meta, body: match[2] }
}

function buildFrontmatter(meta: Record<string, string>): string {
  return `---\n${Object.entries(meta)
    .map(([key, value]) => `${key}: ${value}`)
    .join('\n')}\n---`
}

function makeDocumentId(): string {
  return crypto.randomBytes(6).toString('hex')
}

function makeNodeId(): string {
  return generateId('node')
}

function splitMarkdownIntoBlocks(markdown: string): Array<Omit<DocumentNode, 'id'>> {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n')
  const blocks: Array<Omit<DocumentNode, 'id'>> = []
  let paragraphBuffer: string[] = []
  let codeBuffer: string[] = []
  let inCodeBlock = false

  const flushParagraph = () => {
    const text = paragraphBuffer.join(' ').trim()
    if (text) {
      blocks.push({ type: 'paragraph', text })
    }
    paragraphBuffer = []
  }

  const flushCode = () => {
    if (codeBuffer.length > 0) {
      blocks.push({ type: 'code', text: codeBuffer.join('\n') })
    }
    codeBuffer = []
  }

  for (const line of lines) {
    if (line.startsWith('```')) {
      flushParagraph()
      if (inCodeBlock) {
        flushCode()
      }
      inCodeBlock = !inCodeBlock
      continue
    }

    if (inCodeBlock) {
      codeBuffer.push(line)
      continue
    }

    const headingMatch = line.match(/^(#{1,6})\s+(.+)$/)
    if (headingMatch) {
      flushParagraph()
      blocks.push({
        type: 'heading',
        text: headingMatch[2].trim(),
        level: headingMatch[1].length,
      })
      continue
    }

    const listMatch = line.match(/^[-*+]\s+(.+)$/)
    if (listMatch) {
      flushParagraph()
      blocks.push({ type: 'list_item', text: listMatch[1].trim() })
      continue
    }

    const quoteMatch = line.match(/^>\s?(.+)$/)
    if (quoteMatch) {
      flushParagraph()
      blocks.push({ type: 'blockquote', text: quoteMatch[1].trim() })
      continue
    }

    if (line.trim() === '') {
      flushParagraph()
      continue
    }

    paragraphBuffer.push(line.trim())
  }

  flushParagraph()
  if (inCodeBlock) {
    flushCode()
  }

  return blocks
}

function reconcileNodes(markdown: string, previous?: StructuredDocument): StructuredDocument {
  const previousNodes: DocumentNode[] = previous?.nodes ?? []
  const available: Array<DocumentNode & { used: boolean }> = previousNodes.map((node) => ({
    ...node,
    used: false,
  }))
  const nextNodes = splitMarkdownIntoBlocks(markdown).map((block) => {
    const match = available.find(
      (candidate) =>
        !candidate.used &&
        candidate.type === block.type &&
        candidate.text === block.text &&
        candidate.level === block.level
    )

    if (match) {
      match.used = true
      return { id: match.id, type: block.type, text: block.text, level: block.level }
    }

    return { id: makeNodeId(), type: block.type, text: block.text, level: block.level }
  })

  return {
    type: 'doc',
    version: 1,
    nodes: nextNodes,
  }
}

function findAnchorFromSelection(
  content: StructuredDocument,
  selectedText: string
): DocumentAnchor {
  for (const node of content.nodes) {
    const startOffset = node.text.indexOf(selectedText)
    if (startOffset !== -1) {
      return {
        nodeId: node.id,
        startOffset,
        endOffset: startOffset + selectedText.length,
        quote: selectedText,
      }
    }
  }

  return { quote: selectedText }
}

function rowToDocument(row: DocumentRow, markdown: string): DocumentRecord {
  return {
    id: row.id,
    filename: row.filename,
    title: row.title,
    slug: row.slug,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    status: row.status as DocumentRecord['status'],
    sourceType: row.source_type as DocumentRecord['sourceType'],
    syncState: row.sync_state as DocumentRecord['syncState'],
    parentDocumentId: row.parent_document_id || undefined,
    originAnnotationId: row.origin_annotation_id || undefined,
    spaceId: row.space_id || undefined,
    sortOrder: row.sort_order ?? 0,
    size: Buffer.byteLength(markdown),
  }
}

function rowToAnnotation(row: AnnotationRow): Annotation {
  return {
    id: row.id,
    documentId: row.document_id,
    kind: row.kind as Annotation['kind'],
    status: row.status as Annotation['status'],
    anchor: JSON.parse(row.anchor_json),
    selectedText: row.selected_text,
    quote: row.quote || undefined,
    commentText: row.comment_text || undefined,
    targetDocumentId: row.target_document_id || undefined,
    targetTaskId: row.target_task_id || undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

function rowToRelation(row: RelationRow): DocumentRelation {
  return {
    id: row.id,
    fromDocumentId: row.from_document_id,
    toDocumentId: row.to_document_id,
    type: row.type as DocumentRelation['type'],
    annotationId: row.annotation_id || undefined,
    createdAt: row.created_at,
  }
}

async function writeShadowFile(document: DocumentRecord, markdown: string): Promise<void> {
  await ensureNotesDir()
  const meta: Record<string, string> = {
    id: document.id,
    title: document.title,
    created: document.createdAt,
    updated: document.updatedAt,
    status: document.status,
    source_type: document.sourceType,
  }
  if (document.parentDocumentId) meta.parent = document.parentDocumentId
  if (document.originAnnotationId) meta.origin_annotation = document.originAnnotationId

  const fileContent = `${buildFrontmatter(meta)}\n\n${markdown}`
  await fs.writeFile(path.join(NOTES_DIR, document.filename), fileContent, 'utf-8')
}

async function readMarkdownFiles(): Promise<
  Array<{ filename: string; meta: Record<string, string>; markdown: string }>
> {
  await ensureNotesDir()
  const entries = await fs.readdir(NOTES_DIR, { withFileTypes: true })
  const files: Array<{ filename: string; meta: Record<string, string>; markdown: string }> = []

  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('.md')) continue
    const fullContent = await fs.readFile(path.join(NOTES_DIR, entry.name), 'utf-8')
    const { meta, body } = extractFrontmatter(fullContent)
    files.push({ filename: entry.name, meta, markdown: body.trim() })
  }

  return files
}

export async function bootstrapMarkdownNotes(): Promise<void> {
  const db = getDatabase()
  const files = await readMarkdownFiles()

  for (const file of files) {
    const existing = db
      .prepare('SELECT id FROM documents WHERE filename = ?')
      .get(file.filename) as { id: string } | undefined

    if (existing) continue

    const now = file.meta.updated || file.meta.created || new Date().toISOString()
    const docId = file.meta.id || makeDocumentId()
    const title = file.meta.title || file.filename.replace(/\.md$/, '')
    const content = reconcileNodes(file.markdown)

    db.prepare(`
      INSERT INTO documents (id, filename, title, slug, created_at, updated_at, status, source_type, sync_state, parent_document_id, origin_annotation_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      docId,
      file.filename,
      title,
      slugifyTitle(title),
      file.meta.created || now,
      file.meta.updated || now,
      file.meta.status || 'ready',
      file.meta.source_type || 'imported_markdown',
      'synced',
      file.meta.parent || null,
      file.meta.origin_annotation || null
    )

    db.prepare(`
      INSERT INTO document_contents (document_id, schema_version, content_json, markdown_shadow)
      VALUES (?, ?, ?, ?)
    `).run(docId, 1, JSON.stringify(content), file.markdown)
  }
}

// ── Knowledge Space CRUD ─────────────────────────────────

export function listSpaces(): KnowledgeSpace[] {
  const db = getDatabase()
  const rows = db.prepare('SELECT * FROM knowledge_spaces ORDER BY sort_order ASC, is_default DESC, created_at ASC').all() as Array<{
    id: string; name: string; slug: string; icon: string | null; is_default: number; created_at: string
  }>
  return rows.map((r) => ({ id: r.id, name: r.name, slug: r.slug, icon: r.icon || undefined, isDefault: !!r.is_default, createdAt: r.created_at }))
}

export function getSpace(id: string): KnowledgeSpace | null {
  const db = getDatabase()
  const row = db.prepare('SELECT * FROM knowledge_spaces WHERE id = ?').get(id) as {
    id: string; name: string; slug: string; icon: string | null; is_default: number; created_at: string
  } | undefined
  if (!row) return null
  return { id: row.id, name: row.name, slug: row.slug, icon: row.icon || undefined, isDefault: !!row.is_default, createdAt: row.created_at }
}

export function createSpace(name: string, icon?: string): KnowledgeSpace {
  const db = getDatabase()
  const id = generateId('space')
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
  const now = new Date().toISOString()
  db.prepare('INSERT INTO knowledge_spaces (id, name, slug, icon, is_default, created_at) VALUES (?, ?, ?, ?, 0, ?)').run(id, name, slug, icon || null, now)
  return { id, name, slug, icon, isDefault: false, createdAt: now }
}

export function updateSpace(id: string, updates: { name?: string; icon?: string }): KnowledgeSpace | null {
  const space = getSpace(id)
  if (!space) return null
  const db = getDatabase()
  const name = updates.name || space.name
  const icon = updates.icon !== undefined ? updates.icon : space.icon
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
  db.prepare('UPDATE knowledge_spaces SET name = ?, slug = ?, icon = ? WHERE id = ?').run(name, slug, icon || null, id)
  return { ...space, name, slug, icon }
}

export function deleteSpace(id: string): boolean {
  const space = getSpace(id)
  if (!space || space.isDefault) return false
  const db = getDatabase()
  // Move docs to Notes space before deleting
  db.prepare("UPDATE documents SET space_id = 'space_notes' WHERE space_id = ?").run(id)
  db.prepare('DELETE FROM knowledge_spaces WHERE id = ?').run(id)
  return true
}

// ── Document CRUD ────────────────────────────────────────

export async function listDocuments(spaceId?: string): Promise<DocumentRecord[]> {
  await bootstrapMarkdownNotes()
  const db = getDatabase()
  let sql = `
    SELECT d.*, dc.markdown_shadow
    FROM documents d
    JOIN document_contents dc ON dc.document_id = d.id
  `
  const params: string[] = []
  if (spaceId) {
    sql += ' WHERE d.space_id = ?'
    params.push(spaceId)
  }
  sql += ' ORDER BY d.sort_order ASC, d.created_at DESC'
  const rows = db.prepare(sql).all(...params) as Array<DocumentRow & { markdown_shadow: string }>
  return rows.map((row) => rowToDocument(row, row.markdown_shadow))
}

export async function getDocumentByFilename(filename: string): Promise<DocumentDetail | null> {
  await bootstrapMarkdownNotes()
  const db = getDatabase()
  const row = db
    .prepare(`
      SELECT d.*, dc.schema_version, dc.content_json, dc.markdown_shadow
      FROM documents d
      JOIN document_contents dc ON dc.document_id = d.id
      WHERE d.filename = ?
    `)
    .get(filename) as (DocumentRow & DocumentContentRow) | undefined

  if (!row) return null

  const annotations = listAnnotationsByDocumentId(row.id)
  return {
    ...rowToDocument(row, row.markdown_shadow),
    markdown: row.markdown_shadow,
    content: JSON.parse(row.content_json),
    annotations,
  }
}

export async function getDocumentById(id: string): Promise<DocumentDetail | null> {
  await bootstrapMarkdownNotes()
  const db = getDatabase()
  const row = db
    .prepare(`
      SELECT d.*, dc.schema_version, dc.content_json, dc.markdown_shadow
      FROM documents d
      JOIN document_contents dc ON dc.document_id = d.id
      WHERE d.id = ?
    `)
    .get(id) as (DocumentRow & DocumentContentRow) | undefined

  if (!row) return null

  return {
    ...rowToDocument(row, row.markdown_shadow),
    markdown: row.markdown_shadow,
    content: JSON.parse(row.content_json),
    annotations: listAnnotationsByDocumentId(row.id),
  }
}

export async function createDocument(input: CreateDocumentInput): Promise<DocumentRecord> {
  await bootstrapMarkdownNotes()
  const db = getDatabase()
  const existingFilenames = new Set(
    (db.prepare('SELECT filename FROM documents').all() as Array<{ filename: string }>).map((row) => row.filename)
  )

  const now = new Date().toISOString()
  const markdown = input.markdown || ''
  const content = reconcileNodes(markdown)
  const title = input.title || 'Untitled'
  // Inherit space from parent doc if not explicitly set
  let spaceId = input.spaceId
  if (!spaceId && input.parentDocumentId) {
    const parent = db.prepare('SELECT space_id FROM documents WHERE id = ?').get(input.parentDocumentId) as { space_id: string } | undefined
    if (parent) spaceId = parent.space_id
  }
  if (!spaceId) spaceId = 'space_notes'

  const document: DocumentRecord = {
    id: makeDocumentId(),
    filename: generateFilename(title, existingFilenames),
    title,
    slug: slugifyTitle(title),
    createdAt: input.createdAt || now,
    updatedAt: input.createdAt || now,
    status: markdown ? 'ready' : 'draft',
    sourceType: input.sourceType || 'human',
    syncState: 'synced',
    parentDocumentId: input.parentDocumentId,
    originAnnotationId: input.originAnnotationId,
    spaceId,
    size: Buffer.byteLength(markdown),
    sortOrder: 0,
  }

  // Retry with suffix on filename collision (concurrent creates can race past existingFilenames check)
  let retries = 3
  while (retries > 0) {
    try {
      db.prepare(`
        INSERT INTO documents (id, filename, title, slug, created_at, updated_at, status, source_type, sync_state, parent_document_id, origin_annotation_id, space_id, turn_id)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        document.id,
        document.filename,
        document.title,
        document.slug,
        document.createdAt,
        document.updatedAt,
        document.status,
        document.sourceType,
        document.syncState,
        document.parentDocumentId || null,
        document.originAnnotationId || null,
        document.spaceId || null,
        input.turnId || null
      )
      break // Success
    } catch (err: unknown) {
      const sqlErr = err as { code?: string }
      if (sqlErr.code === 'SQLITE_CONSTRAINT_UNIQUE' && retries > 1) {
        retries--
        document.filename = document.filename.replace(/\.md$/, `-${document.id.slice(-4)}.md`)
      } else {
        throw err
      }
    }
  }

  db.prepare(`
    INSERT INTO document_contents (document_id, schema_version, content_json, markdown_shadow)
    VALUES (?, ?, ?, ?)
  `).run(document.id, 1, JSON.stringify(content), markdown)

  if (document.parentDocumentId) {
    db.prepare(`
      INSERT INTO document_relations (id, from_document_id, to_document_id, type, annotation_id, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(
      generateId('rel'),
      document.parentDocumentId,
      document.id,
      'follow_up',
      document.originAnnotationId || null,
      now
    )
  }

  await writeShadowFile(document, markdown)
  return document
}

/** Find a document by turn_id within a parent (for sync turn-level updates) */
export function findDocumentByTurnId(parentDocumentId: string, turnId: string): { id: string; filename: string } | null {
  const db = getDatabase()
  const row = db.prepare('SELECT id, filename FROM documents WHERE parent_document_id = ? AND turn_id = ?').get(parentDocumentId, turnId) as { id: string; filename: string } | undefined
  return row || null
}

export async function updateDocumentByFilename(
  filename: string,
  input: UpdateDocumentInput
): Promise<DocumentRecord | null> {
  const existing = await getDocumentByFilename(filename)
  if (!existing) return null

  const nextTitle = input.title || existing.title
  const nextUpdatedAt = new Date().toISOString()
  const nextContent = reconcileNodes(input.markdown, existing.content)
  const nextStatus = input.status || (input.markdown ? 'ready' : existing.status)
  const db = getDatabase()

  db.prepare(`
    UPDATE documents
    SET title = ?, slug = ?, updated_at = ?, status = ?, sync_state = ?
    WHERE id = ?
  `).run(
    nextTitle,
    slugifyTitle(nextTitle),
    nextUpdatedAt,
    nextStatus,
    'synced',
    existing.id
  )

  db.prepare(`
    UPDATE document_contents
    SET schema_version = ?, content_json = ?, markdown_shadow = ?
    WHERE document_id = ?
  `).run(1, JSON.stringify(nextContent), input.markdown, existing.id)

  const updated: DocumentRecord = {
    ...existing,
    title: nextTitle,
    slug: slugifyTitle(nextTitle),
    updatedAt: nextUpdatedAt,
    status: nextStatus,
    syncState: 'synced',
    size: Buffer.byteLength(input.markdown),
  }

  await writeShadowFile(updated, input.markdown)
  return updated
}

export async function updateDocumentById(
  documentId: string,
  input: UpdateDocumentInput
): Promise<DocumentRecord | null> {
  const existing = await getDocumentById(documentId)
  if (!existing) return null

  return updateDocumentByFilename(existing.filename, input)
}

export async function appendToDocumentById(
  documentId: string,
  chunk: string,
  opts?: { separator?: string }
): Promise<DocumentRecord | null> {
  const existing = await getDocumentById(documentId)
  if (!existing) return null

  const separator = opts?.separator ?? ''
  return updateDocumentById(documentId, {
    markdown: `${existing.markdown}${separator}${chunk}`,
    title: existing.title,
    status: 'streaming',
  })
}

export async function setDocumentStatusById(
  documentId: string,
  status: DocumentRecord['status']
): Promise<DocumentRecord | null> {
  const existing = await getDocumentById(documentId)
  if (!existing) return null

  return updateDocumentById(documentId, {
    markdown: existing.markdown,
    title: existing.title,
    status,
  })
}

export async function deleteDocumentByFilename(filename: string): Promise<boolean> {
  const existing = await getDocumentByFilename(filename)
  if (!existing) return false

  const db = getDatabase()

  // Clean up sync_state if this is a session parent document
  try {
    db.prepare('DELETE FROM sync_state WHERE parent_document_id = ?').run(existing.id)
    db.prepare('DELETE FROM pi_sync_state WHERE parent_document_id = ?').run(existing.id)
  } catch {
    // Tables may not exist yet
  }

  // Delete child documents (cascade)
  const children = db.prepare('SELECT filename FROM documents WHERE parent_document_id = ?').all(existing.id) as { filename: string }[]
  for (const child of children) {
    db.prepare('DELETE FROM documents WHERE filename = ?').run(child.filename)
    try { await fs.unlink(path.join(NOTES_DIR, child.filename)) } catch { /* */ }
  }

  db.prepare('DELETE FROM documents WHERE id = ?').run(existing.id)

  try {
    await fs.unlink(path.join(NOTES_DIR, filename))
  } catch {
    // Ignore shadow file deletion failures to keep DB as source of truth.
  }

  // Clean up associated assets directory
  try {
    const base = filename.replace(/\.md$/, '')
    const assetsDir = path.join(NOTES_DIR, `${base}.assets`)
    await fs.rm(assetsDir, { recursive: true, force: true })
  } catch {
    // Ignore assets cleanup failures
  }

  return true
}

// ─── Tree operations ──────────────────────────────────────

export function moveDocument(documentId: string, newParentId: string | null, sortOrder?: number): boolean {
  const db = getDatabase()
  // Prevent circular: can't move a doc into its own descendant
  if (newParentId) {
    let cursor: string | null = newParentId
    while (cursor) {
      if (cursor === documentId) return false // circular!
      const parent = db.prepare('SELECT parent_document_id FROM documents WHERE id = ?').get(cursor) as { parent_document_id: string | null } | undefined
      cursor = parent?.parent_document_id ?? null
    }
  }
  const effectiveOrder = sortOrder ?? (db.prepare(
    'SELECT COALESCE(MAX(sort_order), -1) + 1 as next FROM documents WHERE parent_document_id IS ?'
  ).get(newParentId ?? null) as { next: number }).next
  // Don't update updated_at — this is a position change, not a content change
  db.prepare('UPDATE documents SET parent_document_id = ?, sort_order = ? WHERE id = ?')
    .run(newParentId, effectiveOrder, documentId)
  return true
}

export async function duplicateDocument(documentId: string): Promise<DocumentRecord | null> {
  const db = getDatabase()
  const row = db.prepare(`
    SELECT d.*, dc.markdown_shadow FROM documents d
    JOIN document_contents dc ON dc.document_id = d.id
    WHERE d.id = ?
  `).get(documentId) as (DocumentRow & { markdown_shadow: string }) | undefined
  if (!row) return null

  return createDocument({
    title: `${row.title} (copy)`,
    markdown: row.markdown_shadow,
    sourceType: row.source_type as DocumentRecord['sourceType'],
    parentDocumentId: row.parent_document_id || undefined,
  })
}

export function reorderDocument(documentId: string, newSortOrder: number): void {
  const db = getDatabase()
  db.prepare('UPDATE documents SET sort_order = ? WHERE id = ?')
    .run(newSortOrder, documentId)
}

/** Reorder siblings: shift sort_order to make room for an insert at `position` */
export function insertAtPosition(parentId: string | null, position: number): void {
  const db = getDatabase()
  // Shift all items at or after this position down by 1
  db.prepare(
    'UPDATE documents SET sort_order = sort_order + 1 WHERE parent_document_id IS ? AND sort_order >= ?'
  ).run(parentId, position)
}

/** Get the sort_order of a document */
export function getDocumentSortInfo(documentId: string): { parentDocumentId: string | null; sortOrder: number } | null {
  const db = getDatabase()
  const row = db.prepare('SELECT parent_document_id, sort_order FROM documents WHERE id = ?')
    .get(documentId) as { parent_document_id: string | null; sort_order: number } | undefined
  return row ? { parentDocumentId: row.parent_document_id, sortOrder: row.sort_order } : null
}

export function listAnnotationsByDocumentId(documentId: string): Annotation[] {
  const db = getDatabase()
  const rows = db
    .prepare('SELECT * FROM annotations WHERE document_id = ? ORDER BY created_at ASC')
    .all(documentId) as AnnotationRow[]
  return rows.map(rowToAnnotation)
}

export async function createAnnotation(input: CreateAnnotationInput): Promise<Annotation> {
  const document = await getDocumentById(input.documentId)
  if (!document) {
    throw new Error('Document not found')
  }

  const now = new Date().toISOString()
  const annotation: Annotation = {
    id: generateId('ann'),
    documentId: input.documentId,
    kind: input.kind || 'follow_up',
    status: input.status || 'pending',
    anchor:
      input.anchor.nodeId || input.anchor.quote || input.anchor.startOffset !== undefined
        ? input.anchor
        : findAnchorFromSelection(document.content, input.selectedText),
    selectedText: input.selectedText,
    quote: input.anchor.quote || input.selectedText,
    commentText: input.commentText,
    targetDocumentId: input.targetDocumentId,
    createdAt: now,
    updatedAt: now,
  }

  getDatabase()
    .prepare(`
      INSERT INTO annotations (id, document_id, kind, status, anchor_json, selected_text, quote, comment_text, target_document_id, target_task_id, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    .run(
      annotation.id,
      annotation.documentId,
      annotation.kind,
      annotation.status,
      JSON.stringify(annotation.anchor),
      annotation.selectedText,
      annotation.quote || null,
      annotation.commentText || null,
      annotation.targetDocumentId || null,
      annotation.targetTaskId || null,
      annotation.createdAt,
      annotation.updatedAt
    )

  return annotation
}

export function updateAnnotationTarget(annotationId: string, targetDocumentId: string): void {
  getDatabase()
    .prepare(`
      UPDATE annotations
      SET target_document_id = ?, updated_at = ?
      WHERE id = ?
    `)
    .run(targetDocumentId, new Date().toISOString(), annotationId)
}

export function updateAnnotationStatus(annotationId: string, status: string): void {
  getDatabase()
    .prepare(`
      UPDATE annotations
      SET status = ?, updated_at = ?
      WHERE id = ?
    `)
    .run(status, new Date().toISOString(), annotationId)
}

export function listDocumentRelations(documentId: string): DocumentRelation[] {
  const db = getDatabase()
  const rows = db
    .prepare(`
      SELECT *
      FROM document_relations
      WHERE from_document_id = ? OR to_document_id = ?
      ORDER BY created_at ASC
    `)
    .all(documentId, documentId) as RelationRow[]
  return rows.map(rowToRelation)
}
