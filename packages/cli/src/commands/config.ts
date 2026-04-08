import { Command } from 'commander'
import { loadConfig, saveConfig, type KywooConfig } from '../config.js'

const VALID_KEYS: (keyof KywooConfig)[] = ['server']

export function registerConfigCommand(program: Command): void {
  const cmd = program.command('config').description('Manage CLI configuration')

  cmd
    .command('set <key> <value>')
    .description('Set a config value')
    .action((key: string, value: string) => {
      if (!VALID_KEYS.includes(key as keyof KywooConfig)) {
        console.error(`Unknown config key: ${key}`)
        console.error(`Valid keys: ${VALID_KEYS.join(', ')}`)
        process.exit(1)
      }
      const config = loadConfig()
      ;(config as unknown as Record<string, string>)[key] = value
      saveConfig(config)
      console.log(`${key} = ${value}`)
    })

  cmd
    .command('get <key>')
    .description('Get a config value')
    .action((key: string) => {
      const config = loadConfig()
      const val = (config as unknown as Record<string, string>)[key]
      if (val === undefined) {
        console.error(`Unknown key: ${key}`)
        process.exit(1)
      }
      console.log(val)
    })

  cmd
    .command('list')
    .description('List all config values')
    .action(() => {
      const config = loadConfig()
      for (const [k, v] of Object.entries(config)) {
        console.log(`${k} = ${v}`)
      }
    })
}
