import { Command } from 'commander'
import { request, getBaseUrl } from '../client.js'

interface HealthResponse {
  status: string
}

interface FileListResponse {
  files: unknown[]
}

export function registerStatusCommand(program: Command): void {
  program
    .command('status')
    .description('Check Kywoo server status')
    .action(async () => {
      const url = getBaseUrl()
      try {
        await request<HealthResponse>('/health')
        const data = await request<FileListResponse>('/api/files')
        console.log(`Server: ${url}`)
        console.log(`Status: online`)
        console.log(`Documents: ${data.files.length}`)
      } catch {
        console.error(`Server: ${url}`)
        console.error(`Status: offline`)
        process.exit(1)
      }
    })
}
