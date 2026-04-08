import { Command } from 'commander'
import { request } from '../client.js'
import { readFileSync } from 'fs'

interface FileInfo {
  filename: string
  id: string
  title: string
}

function readStdin(): Promise<string> {
  return new Promise((resolve, reject) => {
    let data = ''
    process.stdin.setEncoding('utf-8')
    process.stdin.on('data', (chunk) => { data += chunk })
    process.stdin.on('end', () => resolve(data))
    process.stdin.on('error', reject)
    if (process.stdin.isTTY) resolve('')
  })
}

export function registerPushCommand(program: Command): void {
  program
    .command('push')
    .description('Create a document from stdin or file (shortcut for doc create)')
    .requiredOption('--title <title>', 'Document title')
    .option('--file <path>', 'Read content from file')
    .option('--parent <id>', 'Parent document ID')
    .option('-q, --quiet', 'Only output the filename')
    .option('--json', 'Output as JSON')
    .action(async (opts: {
      title: string; file?: string; parent?: string; quiet?: boolean; json?: boolean
    }) => {
      let content: string
      if (opts.file) {
        content = readFileSync(opts.file, 'utf-8')
      } else {
        content = await readStdin()
        if (!content) {
          console.error('No content provided. Pipe content via stdin or use --file.')
          process.exit(1)
        }
      }

      const result = await request<FileInfo>('/api/files', {
        method: 'POST',
        body: {
          title: opts.title,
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
}
