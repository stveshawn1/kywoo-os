import { Command } from 'commander'
import { request } from '../client.js'
import { readFileSync } from 'fs'

// ── Types ──────────────────────────────────────────────────

interface FileInfo {
  filename: string
  id: string
  title: string
  createdAt: string
  updatedAt: string
  size: number
  parentDocumentId?: string
  sortOrder?: number
}

interface FileDetail extends FileInfo {
  content: string
  meta: Record<string, string>
}

interface FileListResponse {
  files: FileInfo[]
}

// ── Helpers ────────────────────────────────────────────────

function readStdin(): Promise<string> {
  return new Promise((resolve, reject) => {
    let data = ''
    process.stdin.setEncoding('utf-8')
    process.stdin.on('data', (chunk) => { data += chunk })
    process.stdin.on('end', () => resolve(data))
    process.stdin.on('error', reject)
    // If stdin is a TTY (no pipe), resolve immediately
    if (process.stdin.isTTY) resolve('')
  })
}

interface TreeNode extends FileInfo {
  children: TreeNode[]
}

function buildTree(files: FileInfo[]): TreeNode[] {
  const map = new Map<string, TreeNode>()
  for (const f of files) {
    map.set(f.id, { ...f, children: [] })
  }
  const roots: TreeNode[] = []
  for (const node of map.values()) {
    if (node.parentDocumentId && map.has(node.parentDocumentId)) {
      map.get(node.parentDocumentId)!.children.push(node)
    } else {
      roots.push(node)
    }
  }
  // Sort children by sortOrder
  const sortChildren = (nodes: TreeNode[]): void => {
    nodes.sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))
    for (const n of nodes) sortChildren(n.children)
  }
  sortChildren(roots)
  return roots
}

function printTree(nodes: TreeNode[], depth = 0): void {
  for (const node of nodes) {
    const prefix = depth > 0 ? '  '.repeat(depth) + '└─ ' : ''
    const age = formatAge(node.updatedAt)
    console.log(`${prefix}${node.title}  (${node.filename})  ${age}`)
    printTree(node.children, depth + 1)
  }
}

function formatAge(dateStr: string): string {
  const diff = Date.now() - new Date(dateStr).getTime()
  const mins = Math.floor(diff / 60000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins}m ago`
  const hours = Math.floor(mins / 60)
  if (hours < 24) return `${hours}h ago`
  const days = Math.floor(hours / 24)
  return `${days}d ago`
}

// ── Command ────────────────────────────────────────────────

export function registerDocCommand(program: Command): void {
  const cmd = program.command('doc').description('Document operations')

  // list
  cmd
    .command('list')
    .description('List all documents')
    .option('--flat', 'Flat list without tree structure')
    .option('--json', 'Output as JSON')
    .action(async (opts: { flat?: boolean; json?: boolean }) => {
      const data = await request<FileListResponse>('/api/files')
      if (opts.json) {
        console.log(JSON.stringify(data.files, null, 2))
        return
      }
      if (data.files.length === 0) {
        console.log('No documents.')
        return
      }
      if (opts.flat) {
        for (const f of data.files) {
          console.log(`${f.title}  (${f.filename})  ${formatAge(f.updatedAt)}`)
        }
      } else {
        printTree(buildTree(data.files))
      }
    })

  // create
  cmd
    .command('create <title>')
    .description('Create a new document')
    .option('--content <text>', 'Document content')
    .option('--parent <id>', 'Parent document ID')
    .option('--stdin', 'Read content from stdin')
    .option('--json', 'Output as JSON')
    .option('-q, --quiet', 'Only output the filename')
    .action(async (title: string, opts: {
      content?: string; parent?: string; stdin?: boolean; json?: boolean; quiet?: boolean
    }) => {
      let content = opts.content || ''
      if (opts.stdin) {
        content = await readStdin()
      }
      const result = await request<FileInfo>('/api/files', {
        method: 'POST',
        body: {
          title,
          content,
          parent: opts.parent,
        },
      })
      if (opts.quiet) {
        console.log(result.filename)
      } else if (opts.json) {
        console.log(JSON.stringify(result, null, 2))
      } else {
        console.log(`Created: ${result.title} (${result.filename})`)
      }
    })

  // get
  cmd
    .command('get <filename>')
    .description('Get document content')
    .option('--meta', 'Include metadata')
    .option('--json', 'Output as JSON')
    .action(async (filename: string, opts: { meta?: boolean; json?: boolean }) => {
      const data = await request<FileDetail>(`/api/files/${encodeURIComponent(filename)}`)
      if (opts.json) {
        console.log(JSON.stringify(data, null, 2))
        return
      }
      if (opts.meta) {
        console.log(`Title: ${data.title}`)
        console.log(`Filename: ${data.filename}`)
        console.log(`ID: ${data.id}`)
        console.log(`Created: ${data.createdAt}`)
        console.log(`Updated: ${data.updatedAt}`)
        if (data.meta) {
          for (const [k, v] of Object.entries(data.meta)) {
            if (v) console.log(`${k}: ${v}`)
          }
        }
        console.log('---')
      }
      console.log(data.content)
    })

  // update
  cmd
    .command('update <filename>')
    .description('Update a document')
    .option('--content <text>', 'New content')
    .option('--title <title>', 'New title')
    .option('--stdin', 'Read content from stdin')
    .option('-q, --quiet', 'Suppress output')
    .action(async (filename: string, opts: {
      content?: string; title?: string; stdin?: boolean; quiet?: boolean
    }) => {
      let content = opts.content
      if (opts.stdin) {
        content = await readStdin()
      }
      if (content === undefined && !opts.title) {
        console.error('Provide --content, --title, or --stdin')
        process.exit(1)
      }
      // If only title, need to get current content first
      if (content === undefined) {
        const current = await request<FileDetail>(`/api/files/${encodeURIComponent(filename)}`)
        content = current.content
      }
      const result = await request<{ filename: string; updatedAt: string }>(
        `/api/files/${encodeURIComponent(filename)}`,
        { method: 'PUT', body: { content, title: opts.title } }
      )
      if (!opts.quiet) {
        console.log(`Updated: ${result.filename}`)
      }
    })

  // append
  cmd
    .command('append <filename>')
    .description('Append content to a document')
    .option('--content <text>', 'Content to append')
    .option('--stdin', 'Read content from stdin')
    .option('-q, --quiet', 'Suppress output')
    .action(async (filename: string, opts: {
      content?: string; stdin?: boolean; quiet?: boolean
    }) => {
      let appendContent = opts.content || ''
      if (opts.stdin) {
        appendContent = await readStdin()
      }
      if (!appendContent) {
        console.error('Provide --content or --stdin')
        process.exit(1)
      }
      // Get current content, append, then update
      const current = await request<FileDetail>(`/api/files/${encodeURIComponent(filename)}`)
      const newContent = current.content + '\n' + appendContent
      await request(`/api/files/${encodeURIComponent(filename)}`, {
        method: 'PUT',
        body: { content: newContent },
      })
      if (!opts.quiet) {
        console.log(`Appended to: ${filename}`)
      }
    })

  // delete
  cmd
    .command('delete <filename>')
    .description('Delete a document')
    .option('--force', 'Skip confirmation')
    .action(async (filename: string, opts: { force?: boolean }) => {
      if (!opts.force) {
        // Simple confirmation via stdin
        process.stdout.write(`Delete ${filename}? [y/N] `)
        const answer = await new Promise<string>((resolve) => {
          if (process.stdin.isTTY) {
            process.stdin.setEncoding('utf-8')
            process.stdin.once('data', (chunk) => resolve(chunk.toString().trim()))
          } else {
            resolve('n')
          }
        })
        if (answer.toLowerCase() !== 'y') {
          console.log('Cancelled.')
          return
        }
      }
      await request(`/api/files/${encodeURIComponent(filename)}`, { method: 'DELETE' })
      console.log(`Deleted: ${filename}`)
    })

  // move
  cmd
    .command('move <filename>')
    .description('Move a document')
    .option('--parent <id>', 'Target parent document ID (use "root" for top level)')
    .option('--after <id>', 'Place after this sibling')
    .option('--before <id>', 'Place before this sibling')
    .action(async (filename: string, opts: { parent?: string; after?: string; before?: string }) => {
      const body: Record<string, unknown> = {}
      if (opts.parent !== undefined) {
        body.parentId = opts.parent === 'root' ? null : opts.parent
      }
      if (opts.after) body.afterId = opts.after
      if (opts.before) body.beforeId = opts.before
      await request(`/api/files/${encodeURIComponent(filename)}/move`, {
        method: 'POST',
        body,
      })
      console.log(`Moved: ${filename}`)
    })

  // copy
  cmd
    .command('copy <filename>')
    .description('Copy a document')
    .option('--json', 'Output as JSON')
    .option('-q, --quiet', 'Only output the new filename')
    .action(async (filename: string, opts: { json?: boolean; quiet?: boolean }) => {
      const result = await request<FileInfo>(
        `/api/files/${encodeURIComponent(filename)}/copy`,
        { method: 'POST' }
      )
      if (opts.quiet) {
        console.log(result.filename)
      } else if (opts.json) {
        console.log(JSON.stringify(result, null, 2))
      } else {
        console.log(`Copied to: ${result.title} (${result.filename})`)
      }
    })
}
