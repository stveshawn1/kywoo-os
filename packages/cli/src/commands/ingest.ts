import { Command } from 'commander'
import { existsSync, readFileSync } from 'fs'
import { request } from '../client.js'
import { parseClaudeTranscript } from '../adapters/claude.js'
import {
  formatParentDocument,
  formatTurnDocument,
  formatSingleDocument,
  buildParentWithLinks,
  type ChildDocRef,
} from '../adapters/formatter.js'

interface FileInfo {
  filename: string
  id: string
  title: string
}

export function registerIngestCommand(program: Command): void {
  program
    .command('ingest <file>')
    .description('Ingest an agent transcript and create documents')
    .option('--format <format>', 'Transcript format (claude, markdown)', 'claude')
    .option('--split', 'Split into parent + child documents per conversation turn')
    .option('--parent <id>', 'Parent document ID to nest under')
    .option('--dry-run', 'Preview output without creating documents')
    .option('--json', 'Output as JSON')
    .option('-q, --quiet', 'Minimal output')
    .action(async (file: string, opts: {
      format: string
      split?: boolean
      parent?: string
      dryRun?: boolean
      json?: boolean
      quiet?: boolean
    }) => {
      if (!existsSync(file)) {
        console.error(`File not found: ${file}`)
        process.exit(1)
      }

      if (opts.format === 'markdown') {
        // Markdown format: just create a doc with the file content
        const content = readFileSync(file, 'utf-8')
        const title = file.replace(/.*\//, '').replace(/\.md$/, '')
        if (opts.dryRun) {
          console.log(`Would create: ${title}`)
          console.log(content.slice(0, 200) + '...')
          return
        }
        const result = await request<FileInfo>('/api/files', {
          method: 'POST',
          body: { title, content, parent: opts.parent },
        })
        if (!opts.quiet) {
          console.log(`Created: ${result.title} (${result.filename})`)
        }
        return
      }

      if (opts.format !== 'claude') {
        console.error(`Unknown format: ${opts.format}. Supported: claude, markdown`)
        process.exit(1)
      }

      // Parse Claude Code transcript
      const session = parseClaudeTranscript(file)

      if (session.turns.length === 0) {
        console.error('No conversation turns found in transcript.')
        process.exit(1)
      }

      if (opts.dryRun) {
        // Preview mode
        if (opts.split) {
          const parent = formatParentDocument(session)
          console.log('=== PARENT DOCUMENT ===')
          console.log(`Title: ${parent.title}`)
          console.log('')
          console.log(parent.content)
          console.log('')
          for (const turn of session.turns) {
            const child = formatTurnDocument(turn, session.meta)
            console.log(`=== CHILD ${turn.turnNumber}: ${child.title} ===`)
            console.log(child.content)
            console.log('')
          }
        } else {
          const doc = formatSingleDocument(session)
          console.log(`Title: ${doc.title}`)
          console.log('')
          console.log(doc.content)
        }
        return
      }

      // Create documents
      if (opts.split) {
        // Create parent document
        const parentDoc = formatParentDocument(session)
        const parentResult = await request<FileInfo>('/api/files', {
          method: 'POST',
          body: {
            title: parentDoc.title,
            content: parentDoc.content,
            parent: opts.parent,
          },
        })

        if (!opts.quiet) {
          console.log(`Parent: ${parentResult.title} (${parentResult.filename})`)
        }

        // Create child documents
        const childResults: FileInfo[] = []
        const childRefs: ChildDocRef[] = []
        for (const turn of session.turns) {
          const childDoc = formatTurnDocument(turn, session.meta)
          const childResult = await request<FileInfo>('/api/files', {
            method: 'POST',
            body: {
              title: childDoc.title,
              content: childDoc.content,
              parent: parentResult.id,
            },
          })
          childResults.push(childResult)
          childRefs.push({
            turnNumber: turn.turnNumber,
            title: childDoc.title,
            filename: childResult.filename,
          })
          if (!opts.quiet) {
            console.log(`  Turn ${turn.turnNumber}: ${childResult.title} (${childResult.filename})`)
          }
        }

        // Update parent document with links to children
        const updatedParentContent = buildParentWithLinks(session, childRefs)
        await request(`/api/files/${encodeURIComponent(parentResult.filename)}`, {
          method: 'PUT',
          body: { content: updatedParentContent },
        })

        if (opts.json) {
          console.log(JSON.stringify({
            parent: parentResult,
            children: childResults,
          }, null, 2))
        }

        if (!opts.quiet) {
          console.log(`\nIngested: ${session.turns.length} turns into ${childResults.length + 1} documents`)
        }
      } else {
        // Single document
        const doc = formatSingleDocument(session)
        const result = await request<FileInfo>('/api/files', {
          method: 'POST',
          body: {
            title: doc.title,
            content: doc.content,
            parent: opts.parent,
          },
        })

        if (opts.json) {
          console.log(JSON.stringify(result, null, 2))
        } else if (!opts.quiet) {
          console.log(`Created: ${result.title} (${result.filename})`)
          console.log(`Turns: ${session.turns.length}`)
          console.log(`Files changed: ${session.totalFilesChanged.length}`)
        }
      }
    })
}
