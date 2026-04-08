/**
 * Claude Code integration — registers/unregisters the Kywoo sync hook
 * in ~/.claude/settings.json.
 */

import { readFileSync, writeFileSync, existsSync } from 'fs'
import { join } from 'path'
import { ipcMain, app } from 'electron'

const CLAUDE_SETTINGS_PATH = join(process.env.HOME || '', '.claude', 'settings.json')
const HOOK_MARKER = '#:kywoo_sync:'

function getHookScriptPath(): string {
  if (app.isPackaged) {
    return join(process.resourcesPath, 'kywoo-sync.sh')
  }
  // Dev mode: point to source
  return join(__dirname, '..', '..', 'resources', 'kywoo-sync.sh')
}

function readClaudeSettings(): Record<string, unknown> {
  if (!existsSync(CLAUDE_SETTINGS_PATH)) {
    return {}
  }
  try {
    return JSON.parse(readFileSync(CLAUDE_SETTINGS_PATH, 'utf-8'))
  } catch {
    return {}
  }
}

function writeClaudeSettings(settings: Record<string, unknown>): void {
  writeFileSync(CLAUDE_SETTINGS_PATH, JSON.stringify(settings, null, 2), 'utf-8')
}

export function isClaudeCodeInstalled(): boolean {
  return existsSync(join(process.env.HOME || '', '.claude'))
}

export function isHookRegistered(): boolean {
  const settings = readClaudeSettings()
  const hooks = settings.hooks as Record<string, unknown[]> | undefined
  if (!hooks?.Stop) return false
  return JSON.stringify(hooks.Stop).includes(HOOK_MARKER)
}

export function registerHook(): { success: boolean; error?: string } {
  if (!isClaudeCodeInstalled()) {
    return { success: false, error: 'Claude Code is not installed (~/.claude not found)' }
  }

  const scriptPath = getHookScriptPath()
  if (!existsSync(scriptPath)) {
    return { success: false, error: `Hook script not found at ${scriptPath}` }
  }

  const settings = readClaudeSettings()

  // Ensure hooks.Stop array exists
  if (!settings.hooks) settings.hooks = {}
  const hooks = settings.hooks as Record<string, unknown[]>
  if (!Array.isArray(hooks.Stop)) hooks.Stop = []

  // Check if already registered
  if (JSON.stringify(hooks.Stop).includes(HOOK_MARKER)) {
    return { success: true }
  }

  // Add our hook entry
  hooks.Stop.push({
    hooks: [
      {
        type: 'command',
        command: `bash ${scriptPath} ${HOOK_MARKER}`,
      },
    ],
  })

  writeClaudeSettings(settings)
  return { success: true }
}

export function unregisterHook(): { success: boolean } {
  const settings = readClaudeSettings()
  const hooks = settings.hooks as Record<string, unknown[]> | undefined
  if (!hooks?.Stop) return { success: true }

  // Filter out our hook entries
  hooks.Stop = hooks.Stop.filter(
    (entry) => !JSON.stringify(entry).includes(HOOK_MARKER)
  )

  // Clean up empty arrays
  if (hooks.Stop.length === 0) delete hooks.Stop
  if (Object.keys(hooks).length === 0) delete settings.hooks

  writeClaudeSettings(settings)
  return { success: true }
}

// ── IPC handlers ───────────────────────────────────────────

export function setupClaudeCodeIPC(): void {
  ipcMain.handle('claude-code:status', () => {
    return {
      installed: isClaudeCodeInstalled(),
      hookRegistered: isHookRegistered(),
    }
  })

  ipcMain.handle('claude-code:connect', () => {
    return registerHook()
  })

  ipcMain.handle('claude-code:disconnect', () => {
    return unregisterHook()
  })
}
