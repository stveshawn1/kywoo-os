import { ipcMain, systemPreferences, shell } from 'electron'
import { execFile } from 'child_process'

// ─── Permission Status ──────────────────────────────────────

export interface PermissionStatus {
  accessibility: boolean
  automation: boolean
  screenRecording: 'granted' | 'denied' | 'not-determined' | 'restricted' | 'unknown'
}

export function checkAccessibility(): boolean {
  return systemPreferences.isTrustedAccessibilityClient(false)
}

export function checkScreenRecording(): PermissionStatus['screenRecording'] {
  return systemPreferences.getMediaAccessStatus('screen')
}

export function checkAutomation(): Promise<boolean> {
  return new Promise((resolve) => {
    execFile('osascript', ['-e', 'tell application "System Events" to return name of first process'], { timeout: 3000 }, (err) => {
      resolve(!err)
    })
  })
}

export async function checkAllPermissions(): Promise<PermissionStatus> {
  const [automation] = await Promise.all([checkAutomation()])
  return {
    accessibility: checkAccessibility(),
    automation,
    screenRecording: checkScreenRecording(),
  }
}

// ─── Request / Open Settings ────────────────────────────────

const SETTINGS_URLS: Record<string, string> = {
  accessibility: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility',
  'screen-recording': 'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture',
  automation: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Automation',
}

export function requestAccessibility(): boolean {
  // Calling with true prompts the user
  return systemPreferences.isTrustedAccessibilityClient(true)
}

export function openPermissionSettings(permissionId: string): void {
  const url = SETTINGS_URLS[permissionId]
  if (url) {
    shell.openExternal(url)
  }
}

// ─── IPC ────────────────────────────────────────────────────

export function setupPermissionsIPC(): void {
  ipcMain.handle('permissions:check-all', async () => checkAllPermissions())
  ipcMain.handle('permissions:request', (_event, id: string) => {
    if (id === 'accessibility') return requestAccessibility()
    openPermissionSettings(id)
    return true
  })
  ipcMain.handle('permissions:open-settings', (_event, id: string) => {
    openPermissionSettings(id)
  })
}
