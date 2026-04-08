import { ipcMain } from 'electron'
import { inspectorBus } from './event-bus.js'
import { startActiveAppCollector, stopActiveAppCollector } from './collectors/active-app.js'
import { startClipboardCollector, stopClipboardCollector } from './collectors/clipboard.js'
import type { ActiveAppSignal, ClipboardSignal, UserSnapshot } from './types.js'

let latestSnapshot: UserSnapshot = { activeApp: null, clipboard: null, timestamp: 0 }

export function startInspector(): void {
  console.log('[inspector] Starting collectors...')

  inspectorBus.on('signal:activeApp', (signal: ActiveAppSignal) => {
    latestSnapshot = { ...latestSnapshot, activeApp: signal, timestamp: Date.now() }
  })

  inspectorBus.on('signal:clipboard', (signal: ClipboardSignal) => {
    latestSnapshot = { ...latestSnapshot, clipboard: signal, timestamp: Date.now() }
  })

  startActiveAppCollector(5000)
  startClipboardCollector(2000)

  console.log('[inspector] Collectors started')
}

export function stopInspector(): void {
  stopActiveAppCollector()
  stopClipboardCollector()
  console.log('[inspector] Stopped')
}

export function getLatestSnapshot(): UserSnapshot {
  return latestSnapshot
}

export function setupInspectorIPC(): void {
  ipcMain.handle('inspector:get-snapshot', () => latestSnapshot)
}

export { inspectorBus }
