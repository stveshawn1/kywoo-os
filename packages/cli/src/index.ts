#!/usr/bin/env node

import { Command } from 'commander'
import { loadConfig } from './config.js'
import { setBaseUrl } from './client.js'
import { registerConfigCommand } from './commands/config.js'
import { registerDocCommand } from './commands/doc.js'
import { registerPushCommand } from './commands/push.js'
import { registerStatusCommand } from './commands/status.js'
import { registerIngestCommand } from './commands/ingest.js'

const program = new Command()

program
  .name('kywoo')
  .description('Kywoo CLI — document management from the command line')
  .version('0.1.0')
  .option('-s, --server <url>', 'Kywoo server URL')

// Initialize base URL before any command runs
program.hook('preAction', (thisCommand) => {
  const opts = thisCommand.opts() as { server?: string }
  const config = loadConfig()
  const serverUrl = opts.server || config.server || 'http://localhost:3001'
  setBaseUrl(serverUrl)
})

// Register commands
registerConfigCommand(program)
registerDocCommand(program)
registerPushCommand(program)
registerStatusCommand(program)
registerIngestCommand(program)

program.parse()
