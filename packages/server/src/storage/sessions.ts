import Database from 'better-sqlite3'
import type { Message, Session } from '@kywoo/shared'
import path from 'path'
import fs from 'fs'

let db: Database.Database | null = null
let sessionStore: SessionStore | null = null

export interface SessionStore {
  create(session: Session): void
  get(id: string): Session | undefined
  list(): Session[]
  update(id: string, data: Partial<Session>): void
  delete(id: string): void
}

export interface MessageStore {
  add(message: Message): void
  get(id: string): Message | undefined
  getBySession(sessionId: string): Message[]
  update(id: string, data: Partial<Message>): void
  delete(id: string): void
}

export function initDatabase(dataDir: string = './data'): Database.Database {
  if (db) return db

  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true })
  }

  const dbPath = path.join(dataDir, 'kywoo.db')
  db = new Database(dbPath)

  db.exec(`
    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      provider TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      title TEXT
    );

    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      parent_id TEXT,
      role TEXT NOT NULL,
      content TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'completed',
      source TEXT,
      depth INTEGER NOT NULL DEFAULT 0,
      children_ids TEXT DEFAULT '[]',
      FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS documents (
      id TEXT PRIMARY KEY,
      filename TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL,
      slug TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      status TEXT NOT NULL,
      source_type TEXT NOT NULL,
      sync_state TEXT NOT NULL,
      parent_document_id TEXT,
      origin_annotation_id TEXT
    );

    CREATE TABLE IF NOT EXISTS document_contents (
      document_id TEXT PRIMARY KEY,
      schema_version INTEGER NOT NULL,
      content_json TEXT NOT NULL,
      markdown_shadow TEXT NOT NULL,
      FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS annotations (
      id TEXT PRIMARY KEY,
      document_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      status TEXT NOT NULL,
      anchor_json TEXT NOT NULL,
      selected_text TEXT NOT NULL,
      quote TEXT,
      target_document_id TEXT,
      target_task_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS document_relations (
      id TEXT PRIMARY KEY,
      from_document_id TEXT NOT NULL,
      to_document_id TEXT NOT NULL,
      type TEXT NOT NULL,
      annotation_id TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS knowledge_spaces (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      slug TEXT NOT NULL UNIQUE,
      icon TEXT,
      is_default INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_messages_session ON messages(session_id);
    CREATE INDEX IF NOT EXISTS idx_documents_parent ON documents(parent_document_id);
    CREATE INDEX IF NOT EXISTS idx_annotations_document ON annotations(document_id);
    CREATE INDEX IF NOT EXISTS idx_document_relations_from ON document_relations(from_document_id);
    CREATE INDEX IF NOT EXISTS idx_document_relations_to ON document_relations(to_document_id);
  `)

  // Migrations
  try {
    db.prepare('SELECT comment_text FROM annotations LIMIT 0').get()
  } catch {
    db.exec('ALTER TABLE annotations ADD COLUMN comment_text TEXT')
  }

  try {
    db.prepare('SELECT sort_order FROM documents LIMIT 0').get()
  } catch {
    db.exec('ALTER TABLE documents ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0')
  }

  // Add space_id column to documents
  try {
    db.prepare('SELECT space_id FROM documents LIMIT 0').get()
  } catch {
    db.exec('ALTER TABLE documents ADD COLUMN space_id TEXT')
  }

  // Add sort_order column to knowledge_spaces
  try {
    db.prepare('SELECT sort_order FROM knowledge_spaces LIMIT 0').get()
  } catch {
    db.exec('ALTER TABLE knowledge_spaces ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0')
  }

  // Seed default Knowledge Spaces
  const now = new Date().toISOString()
  const spaceCount = (db.prepare('SELECT COUNT(*) as c FROM knowledge_spaces').get() as { c: number }).c
  if (spaceCount === 0) {
    db.prepare('INSERT INTO knowledge_spaces (id, name, slug, icon, is_default, sort_order, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run('space_notes', 'Notes', 'notes', '📝', 1, 1, now)
    db.prepare('INSERT INTO knowledge_spaces (id, name, slug, icon, is_default, sort_order, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run('space_claude_code', 'Agents', 'agents', '🤖', 1, 2, now)
    db.prepare('INSERT INTO knowledge_spaces (id, name, slug, icon, is_default, sort_order, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run('space_content', 'Content', 'content', '✍️', 1, 3, now)
  }

  // Ensure Content space exists (for existing DBs) + fix sort_order for all spaces
  const contentExists = db.prepare("SELECT id FROM knowledge_spaces WHERE slug = 'content'").get()
  if (!contentExists) {
    db.prepare('INSERT INTO knowledge_spaces (id, name, slug, icon, is_default, sort_order, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run('space_content', 'Content', 'content', '✍️', 1, 3, now)
  }
  // Always enforce correct sort_order (fixes existing DBs where Content got sort_order=0)
  db.exec("UPDATE knowledge_spaces SET sort_order = 1 WHERE slug = 'notes'")
  db.exec("UPDATE knowledge_spaces SET sort_order = 2 WHERE slug = 'agents'")
  db.exec("UPDATE knowledge_spaces SET sort_order = 3 WHERE slug = 'content'")

  // Add turn_id column — stable link between JSONL user message and document
  try {
    db.prepare('SELECT turn_id FROM documents LIMIT 0').get()
  } catch {
    db.exec('ALTER TABLE documents ADD COLUMN turn_id TEXT')
  }

  // Assign existing documents to spaces based on source_type
  const unassigned = (db.prepare('SELECT COUNT(*) as c FROM documents WHERE space_id IS NULL').get() as { c: number }).c
  if (unassigned > 0) {
    db.exec("UPDATE documents SET space_id = 'space_claude_code' WHERE space_id IS NULL AND (source_type = 'ai_root' OR source_type = 'ai_followup')")
    db.exec("UPDATE documents SET space_id = 'space_notes' WHERE space_id IS NULL")
  }

  // ── Agent definitions (reusable executor configs) ─────────
  db.exec(`
    CREATE TABLE IF NOT EXISTS agents (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      kind TEXT NOT NULL,
      model TEXT,
      system_prompt TEXT,
      tools_json TEXT,
      mcp_servers_json TEXT,
      max_turns INTEGER DEFAULT 50,
      permission_mode TEXT DEFAULT 'default',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `)

  // ── Agent sessions (persistent execution records) ─────────
  db.exec(`
    CREATE TABLE IF NOT EXISTS agent_sessions (
      id TEXT PRIMARY KEY,
      agent_id TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'idle',
      prompt TEXT NOT NULL,
      root_path TEXT,
      triggered_by TEXT NOT NULL DEFAULT 'user',
      sdk_session_id TEXT,
      cost_usd REAL,
      num_turns INTEGER,
      error_message TEXT,
      created_at TEXT NOT NULL,
      completed_at TEXT,
      FOREIGN KEY (agent_id) REFERENCES agents(id)
    );
    CREATE INDEX IF NOT EXISTS idx_agent_sessions_agent ON agent_sessions(agent_id);
    CREATE INDEX IF NOT EXISTS idx_agent_sessions_status ON agent_sessions(status)
  `)

  db.exec(`
    CREATE TABLE IF NOT EXISTS session_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id TEXT NOT NULL,
      event_type TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (session_id) REFERENCES agent_sessions(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_session_events_session ON session_events(session_id)
  `)

  // ── Context Captures (v2 redesign) ─────────
  db.exec(`
    CREATE TABLE IF NOT EXISTS context_captures (
      id TEXT PRIMARY KEY,
      agent_kind TEXT NOT NULL,
      session_id TEXT,
      capture_type TEXT NOT NULL,
      content TEXT NOT NULL,
      weight REAL DEFAULT 1.0,
      timestamp TEXT NOT NULL,
      metadata_json TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_cc_timestamp ON context_captures(timestamp);
    CREATE INDEX IF NOT EXISTS idx_cc_type ON context_captures(capture_type);
    CREATE INDEX IF NOT EXISTS idx_cc_agent ON context_captures(agent_kind);

    CREATE TABLE IF NOT EXISTS insight_cards (
      id TEXT PRIMARY KEY,
      card_type TEXT NOT NULL,
      title TEXT,
      content TEXT NOT NULL,
      source_context TEXT,
      batch_id TEXT,
      status TEXT DEFAULT 'active',
      created_at TEXT NOT NULL,
      interacted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_ic_status ON insight_cards(status);
    CREATE INDEX IF NOT EXISTS idx_ic_created ON insight_cards(created_at);

    CREATE TABLE IF NOT EXISTS card_interactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      card_id TEXT NOT NULL,
      action TEXT NOT NULL,
      dwell_ms INTEGER,
      created_at TEXT NOT NULL,
      FOREIGN KEY (card_id) REFERENCES insight_cards(id)
    );

    CREATE TABLE IF NOT EXISTS card_conversations (
      id TEXT PRIMARY KEY,
      card_id TEXT NOT NULL,
      messages_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (card_id) REFERENCES insight_cards(id)
    )
  `)

  // Seed default agents
  const agentCount = (db.prepare('SELECT COUNT(*) as c FROM agents').get() as { c: number }).c
  if (agentCount === 0) {
    const agentNow = new Date().toISOString()
    const seedAgents = db.prepare(`
      INSERT INTO agents (id, name, kind, model, system_prompt, tools_json, max_turns, permission_mode, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    seedAgents.run(
      'agent_internal', 'Internal Analyzer', 'internal',
      'claude-haiku-4-5-20251001',
      'You are a concise analytical assistant for internal system operations. Always respond with valid JSON when asked.',
      '[]', 1, 'plan', agentNow, agentNow
    )
    seedAgents.run(
      'agent_code', 'Code Assistant', 'claude-code',
      'claude-sonnet-4-6', null,
      null, 50, 'default', agentNow, agentNow
    )
    seedAgents.run(
      'agent_researcher', 'Researcher', 'claude-code',
      'claude-sonnet-4-6',
      'You are a thorough researcher. Search broadly, verify facts, and synthesize findings clearly.',
      '["Read","Grep","Glob","WebSearch","WebFetch"]', 30, 'default', agentNow, agentNow
    )
  }

  return db
}

export function getDatabase(): Database.Database {
  return db || initDatabase()
}

export function getSessionStore(): SessionStore {
  if (sessionStore) return sessionStore

  const database = getDatabase()

  sessionStore = {
    create(session: Session): void {
      const stmt = database.prepare(`
        INSERT INTO sessions (id, provider, created_at, updated_at, title)
        VALUES (?, ?, ?, ?, ?)
      `)
      stmt.run(
        session.id,
        session.provider,
        session.createdAt,
        session.updatedAt,
        session.title || null
      )
    },

    get(id: string): Session | undefined {
      const stmt = database.prepare('SELECT * FROM sessions WHERE id = ?')
      const row = stmt.get(id) as SessionRow | undefined
      return row ? rowToSession(row) : undefined
    },

    list(): Session[] {
      const stmt = database.prepare('SELECT * FROM sessions ORDER BY updated_at DESC')
      const rows = stmt.all() as SessionRow[]
      return rows.map(rowToSession)
    },

    update(id: string, data: Partial<Session>): void {
      const fields: string[] = []
      const values: unknown[] = []

      if (data.title !== undefined) {
        fields.push('title = ?')
        values.push(data.title)
      }
      if (data.updatedAt !== undefined) {
        fields.push('updated_at = ?')
        values.push(data.updatedAt)
      }

      if (fields.length === 0) return

      values.push(id)
      const stmt = database.prepare(`UPDATE sessions SET ${fields.join(', ')} WHERE id = ?`)
      stmt.run(...values)
    },

    delete(id: string): void {
      database.prepare('DELETE FROM sessions WHERE id = ?').run(id)
    },
  }

  return sessionStore
}

export function getMessageStore(): MessageStore {
  const database = getDatabase()

  return {
    add(message: Message): void {
      database.prepare(`
        INSERT INTO messages (id, session_id, parent_id, role, content, created_at, status, source, depth, children_ids)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        message.id,
        message.sessionId,
        message.parentId,
        message.role,
        typeof message.content === 'string' ? message.content : JSON.stringify(message.content),
        message.createdAt,
        message.status,
        message.source ? JSON.stringify(message.source) : null,
        message.depth,
        JSON.stringify(message.childrenIds)
      )
    },

    get(id: string): Message | undefined {
      const row = database.prepare('SELECT * FROM messages WHERE id = ?').get(id) as MessageRow | undefined
      return row ? rowToMessage(row) : undefined
    },

    getBySession(sessionId: string): Message[] {
      const rows = database
        .prepare('SELECT * FROM messages WHERE session_id = ? ORDER BY created_at')
        .all(sessionId) as MessageRow[]
      return rows.map(rowToMessage)
    },

    update(id: string, data: Partial<Message>): void {
      const fields: string[] = []
      const values: unknown[] = []

      if (data.content !== undefined) {
        fields.push('content = ?')
        values.push(typeof data.content === 'string' ? data.content : JSON.stringify(data.content))
      }
      if (data.status !== undefined) {
        fields.push('status = ?')
        values.push(data.status)
      }
      if (data.childrenIds !== undefined) {
        fields.push('children_ids = ?')
        values.push(JSON.stringify(data.childrenIds))
      }

      if (fields.length === 0) return

      values.push(id)
      database.prepare(`UPDATE messages SET ${fields.join(', ')} WHERE id = ?`).run(...values)
    },

    delete(id: string): void {
      database.prepare('DELETE FROM messages WHERE id = ?').run(id)
    },
  }
}

interface SessionRow {
  id: string
  provider: string
  created_at: number
  updated_at: number
  title: string | null
}

interface MessageRow {
  id: string
  session_id: string
  parent_id: string | null
  role: string
  content: string
  created_at: number
  status: string
  source: string | null
  depth: number
  children_ids: string
}

function rowToSession(row: SessionRow): Session {
  return {
    id: row.id,
    provider: row.provider as Session['provider'],
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    title: row.title || undefined,
  }
}

function rowToMessage(row: MessageRow): Message {
  let content: Message['content']
  try {
    content = JSON.parse(row.content)
  } catch {
    content = row.content
  }

  return {
    id: row.id,
    sessionId: row.session_id,
    parentId: row.parent_id,
    role: row.role as Message['role'],
    content,
    createdAt: row.created_at,
    status: row.status as Message['status'],
    source: row.source ? JSON.parse(row.source) : undefined,
    depth: row.depth,
    childrenIds: JSON.parse(row.children_ids),
  }
}
