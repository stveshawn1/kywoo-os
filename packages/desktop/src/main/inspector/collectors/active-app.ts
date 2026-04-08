import { execFile } from 'child_process'
import { inspectorBus } from '../event-bus.js'
import type { ActiveAppSignal } from '../types.js'

const SCRIPT = `
tell application "System Events"
  set fp to first application process whose frontmost is true
  set appName to name of fp
  set bundleId to bundle identifier of fp
  try
    set winTitle to name of front window of fp
  on error
    set winTitle to ""
  end try
  return appName & "|||" & bundleId & "|||" & winTitle
end tell
`

let timer: ReturnType<typeof setInterval> | null = null
let lastKey = ''

export function startActiveAppCollector(intervalMs = 5000): void {
  const poll = () => {
    execFile('osascript', ['-e', SCRIPT], { timeout: 3000 }, (err, stdout) => {
      if (err) return
      const parts = stdout.trim().split('|||')
      if (parts.length < 3) return

      const signal: ActiveAppSignal = {
        appName: parts[0],
        bundleId: parts[1],
        windowTitle: parts[2],
        timestamp: Date.now(),
      }

      // Only emit on change
      const key = `${signal.bundleId}:${signal.windowTitle}`
      if (key !== lastKey) {
        lastKey = key
        inspectorBus.emit('signal:activeApp', signal)
      }
    })
  }

  poll()
  timer = setInterval(poll, intervalMs)
}

export function stopActiveAppCollector(): void {
  if (timer) { clearInterval(timer); timer = null }
}
