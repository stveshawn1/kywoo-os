import { clipboard } from 'electron'
import { createHash } from 'crypto'
import { inspectorBus } from '../event-bus.js'
import type { ClipboardSignal } from '../types.js'

let timer: ReturnType<typeof setInterval> | null = null
let lastHash = ''

export function startClipboardCollector(intervalMs = 2000): void {
  const poll = () => {
    const text = clipboard.readText()
    const hash = createHash('md5').update(text).digest('hex')
    if (hash === lastHash) return
    lastHash = hash

    const signal: ClipboardSignal = {
      hasText: text.length > 0,
      textLength: text.length,
      looksLikeUrl: /^https?:\/\//i.test(text.trim()),
      looksLikeCode: /[{}\[\]();]/.test(text) || /\b(function|const|let|var|import|class|def|async)\b/.test(text),
      timestamp: Date.now(),
    }

    inspectorBus.emit('signal:clipboard', signal)
  }

  poll()
  timer = setInterval(poll, intervalMs)
}

export function stopClipboardCollector(): void {
  if (timer) { clearInterval(timer); timer = null }
}
