import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'fs'
import { join } from 'path'
import { homedir } from 'os'

export interface KywooConfig {
  server: string
  // TODO: token for auth
}

const CONFIG_DIR = join(homedir(), '.kywoo')
const CONFIG_FILE = join(CONFIG_DIR, 'config.json')

const DEFAULTS: KywooConfig = {
  server: 'http://localhost:3001',
}

function ensureConfigDir(): void {
  if (!existsSync(CONFIG_DIR)) {
    mkdirSync(CONFIG_DIR, { recursive: true })
  }
}

export function loadConfig(): KywooConfig {
  ensureConfigDir()
  if (!existsSync(CONFIG_FILE)) return { ...DEFAULTS }
  try {
    const raw = readFileSync(CONFIG_FILE, 'utf-8')
    return { ...DEFAULTS, ...JSON.parse(raw) }
  } catch {
    return { ...DEFAULTS }
  }
}

export function saveConfig(config: KywooConfig): void {
  ensureConfigDir()
  writeFileSync(CONFIG_FILE, JSON.stringify(config, null, 2) + '\n')
}

export function getConfigDir(): string {
  return CONFIG_DIR
}
