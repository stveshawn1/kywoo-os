import { ipcMain, app } from 'electron'
import { join } from 'path'
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'fs'

// ─── Types ──────────────────────────────────────────────────

export interface AutoContextConfig {
  enabled: boolean
  appBlacklist: string[]
  titleOnlyApps: string[]
  maxAxNodes: number
  maxDiskMB: number
  retentionDays: number
  captureCooldownMs: number
  maxContentChars: number
  activeAppPollMs: number
  clipboardPollMs: number
  idlePollMs: number
}

const DEFAULTS: AutoContextConfig = {
  enabled: false,
  appBlacklist: ['1Password', 'Keychain Access', 'Terminal', 'iTerm2', 'Bitwarden', 'LastPass'],
  titleOnlyApps: [],
  maxAxNodes: 2000,
  maxDiskMB: 500,
  retentionDays: 30,
  captureCooldownMs: 5000,
  maxContentChars: 8000,
  activeAppPollMs: 5000,
  clipboardPollMs: 2000,
  idlePollMs: 30000,
}

// ─── File-based config store ────────────────────────────────

let config: AutoContextConfig = { ...DEFAULTS }
let configPath = ''

function getConfigPath(): string {
  if (configPath) return configPath
  const dir = join(app.getPath('userData'), 'config')
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  configPath = join(dir, 'auto-context.json')
  return configPath
}

function loadConfig(): AutoContextConfig {
  try {
    const path = getConfigPath()
    if (existsSync(path)) {
      const data = JSON.parse(readFileSync(path, 'utf-8'))
      config = { ...DEFAULTS, ...data }
    }
  } catch (err) {
    console.error('[config] Failed to load:', err)
    config = { ...DEFAULTS }
  }
  return config
}

function saveConfig(): void {
  try {
    writeFileSync(getConfigPath(), JSON.stringify(config, null, 2))
  } catch (err) {
    console.error('[config] Failed to save:', err)
  }
}

// ─── Public API ─────────────────────────────────────────────

export function getAutoContextConfig(): AutoContextConfig {
  return { ...config }
}

export function setAutoContextConfig(partial: Partial<AutoContextConfig>): AutoContextConfig {
  config = { ...config, ...partial }
  saveConfig()
  return { ...config }
}

export function resetAutoContextConfig(): AutoContextConfig {
  config = { ...DEFAULTS }
  saveConfig()
  return { ...config }
}

export function initConfig(): void {
  loadConfig()
  console.log('[config] Auto-context config loaded, enabled:', config.enabled)
}

// ─── IPC ────────────────────────────────────────────────────

// Callback for when enabled state changes — set by index.ts to start/stop engine
let onEnabledChange: ((enabled: boolean) => void) | null = null

export function setOnEnabledChange(cb: (enabled: boolean) => void): void {
  onEnabledChange = cb
}

export function setupConfigIPC(): void {
  ipcMain.handle('auto-context:get-config', () => getAutoContextConfig())
  ipcMain.handle('auto-context:set-config', (_event, partial: Partial<AutoContextConfig>) => {
    const wasBefore = config.enabled
    const updated = setAutoContextConfig(partial)
    // Start/stop engine if enabled state changed
    if (partial.enabled !== undefined && partial.enabled !== wasBefore) {
      onEnabledChange?.(partial.enabled)
    }
    return updated
  })
  ipcMain.handle('auto-context:reset-config', () => resetAutoContextConfig())
}
