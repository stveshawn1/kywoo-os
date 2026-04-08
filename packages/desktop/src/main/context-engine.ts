import { app, ipcMain } from 'electron'
import { spawn, type ChildProcess } from 'child_process'
import { join } from 'path'
import { existsSync } from 'fs'
import { createInterface, type Interface } from 'readline'
import { inspectorBus } from './inspector/index.js'
import { getAutoContextConfig } from './config.js'
import type { ActiveAppSignal } from './inspector/types.js'

// ─── State ──────────────────────────────────────────────────

let daemon: ChildProcess | null = null
let readline: Interface | null = null
let pendingCallbacks: Array<(data: unknown) => void> = []
let isReady = false
let idleTimer: ReturnType<typeof setInterval> | null = null

// Cooldown tracking: "app:title" → last capture timestamp
const cooldownMap = new Map<string, number>()

// ─── Daemon Lifecycle ───────────────────────────────────────

function getBinPath(): string {
  if (app.isPackaged) {
    return join(process.resourcesPath, 'bin', 'kywoo-context')
  }
  return join(__dirname, '..', '..', 'resources', 'bin', 'kywoo-context')
}

export function startContextEngine(): void {
  const config = getAutoContextConfig()
  if (!config.enabled) {
    console.log('[context-engine] Disabled by config')
    return
  }

  const binPath = getBinPath()
  if (!existsSync(binPath)) {
    console.warn('[context-engine] Binary not found:', binPath)
    return
  }

  console.log('[context-engine] Starting daemon...')
  daemon = spawn(binPath, ['daemon'], {
    stdio: ['pipe', 'pipe', 'pipe'],
  })

  daemon.stderr?.on('data', (data: Buffer) => {
    const msg = data.toString().trim()
    if (msg) console.log(`[context-daemon:err] ${msg}`)
  })

  readline = createInterface({ input: daemon.stdout! })
  readline.on('line', (line: string) => {
    try {
      const data = JSON.parse(line)
      console.log(`[context-engine] daemon→ event=${data.event || 'response'} ok=${data.ok} pendingCbs=${pendingCallbacks.length}`)
      if (data.event === 'ready') {
        isReady = true
        console.log('[context-engine] Daemon ready')
        sendConfigure()
        return
      }

      // Resolve pending callback
      if (pendingCallbacks.length > 0) {
        const cb = pendingCallbacks.shift()!
        cb(data)
      } else {
        console.warn('[context-engine] daemon response with no pending callback, discarding')
      }
    } catch {
      console.warn(`[context-engine] Non-JSON daemon output: ${line.slice(0, 100)}`)
    }
  })

  daemon.on('close', (code) => {
    console.log(`[context-engine] Daemon exited with code ${code}`)
    daemon = null
    readline = null
    isReady = false
  })

  daemon.on('error', (err) => {
    console.error('[context-engine] Daemon error:', err)
  })

  // Listen for app switches from inspector
  inspectorBus.on('signal:activeApp', handleAppSwitch)

  // Idle poll: capture every N seconds as fallback
  idleTimer = setInterval(() => {
    console.log(`[context-engine] idle tick: isReady=${isReady}, daemon=${!!daemon}, stdinWritable=${daemon?.stdin?.writable}, pendingCbs=${pendingCallbacks.length}`)
    if (isReady) captureAndForward('idle-poll', '')
  }, config.idlePollMs)

  console.log('[context-engine] Started')
}

export function stopContextEngine(): void {
  if (idleTimer) { clearInterval(idleTimer); idleTimer = null }
  inspectorBus.off('signal:activeApp', handleAppSwitch)

  if (daemon && isReady) {
    sendCommand({ cmd: 'quit' })
    setTimeout(() => {
      daemon?.kill('SIGTERM')
      daemon = null
    }, 1000)
  }
  isReady = false
  console.log('[context-engine] Stopped')
}

// ─── Forward to Kywoo Server ────────────────────────────────

let serverPort = 3001

export function setServerPort(port: number): void {
  serverPort = port
}

function forwardToServer(data: Record<string, unknown>): void {
  const endpoint = `http://localhost:${serverPort}/api/ingest/context`
  const content = typeof data.content === 'string' ? data.content.slice(0, 8000) : undefined
  fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      appName: data.appName || data.app || 'unknown',
      windowTitle: data.windowTitle || data.title || '',
      content,
      contentLength: content?.length || data.contentLength || 0,
      url: data.url || undefined,
      capturedAt: new Date().toISOString(),
    }),
  }).catch(() => {
    // Server may not be ready yet, silently ignore
  })
}

// ─── Inspector → Daemon Bridge ──────────────────────────────

function handleAppSwitch(signal: ActiveAppSignal): void {
  if (!isReady) return
  const config = getAutoContextConfig()

  // Check blacklist
  if (config.appBlacklist.includes(signal.appName)) return

  // Check cooldown
  const key = `${signal.appName}:${signal.windowTitle}`
  const lastCapture = cooldownMap.get(key) || 0
  if (Date.now() - lastCapture < config.captureCooldownMs) return

  cooldownMap.set(key, Date.now())
  captureAndForward(signal.appName, signal.windowTitle)
}

async function captureAndForward(appName: string, windowTitle: string): Promise<void> {
  console.log(`[context-engine] captureAndForward: app=${appName}, pendingCbs=${pendingCallbacks.length}`)
  try {
    // Step 1: capture (query consumes the response properly, avoiding callback misalignment)
    const captureResult = await query<Record<string, unknown>>({ cmd: 'capture' })
    console.log(`[context-engine] capture: ok=${captureResult?.ok}, result=${captureResult?.result}, app=${captureResult?.app}`)

    // Step 2: query recent to get full content (capture response doesn't include content body)
    const recent = await query<Array<Record<string, unknown>>>({ cmd: 'recent', count: 1 })
    if (Array.isArray(recent) && recent.length > 0) {
      const latest = recent[0]
      console.log(`[context-engine] forward: app=${latest.app}, title=${(latest.title as string || '').slice(0, 40)}, contentLen=${typeof latest.content === 'string' ? (latest.content as string).length : 0}`)
      forwardToServer({
        appName: (latest.app as string) || appName,
        windowTitle: (latest.title as string) || windowTitle,
        content: latest.content as string | undefined,
        contentLength: typeof latest.content === 'string' ? (latest.content as string).length : 0,
        url: latest.url as string | undefined,
      })
    }
  } catch (err) {
    console.warn(`[context-engine] captureAndForward failed:`, err)
    forwardToServer({ appName, windowTitle })
  }
}

// ─── Daemon Communication ───────────────────────────────────

function sendCommand(cmd: Record<string, unknown>): void {
  if (!daemon?.stdin?.writable) return
  daemon.stdin.write(JSON.stringify(cmd) + '\n')
}

function sendConfigure(): void {
  const config = getAutoContextConfig()
  sendCommand({
    cmd: 'configure',
    maxNodes: config.maxAxNodes,
    maxContentLength: config.maxContentChars,
    retentionDays: config.retentionDays,
    maxDiskMB: config.maxDiskMB,
    appBlacklist: config.appBlacklist,
    titleOnlyApps: config.titleOnlyApps,
  })
}

function query<T = unknown>(cmd: Record<string, unknown>): Promise<T> {
  return new Promise((resolve, reject) => {
    if (!isReady || !daemon?.stdin?.writable) {
      reject(new Error('Context engine not ready'))
      return
    }
    const timeout = setTimeout(() => {
      // Remove this callback from pending
      const idx = pendingCallbacks.indexOf(cb)
      if (idx >= 0) pendingCallbacks.splice(idx, 1)
      reject(new Error('Context engine query timeout'))
    }, 5000)

    const cb = (data: unknown) => {
      clearTimeout(timeout)
      resolve(data as T)
    }
    pendingCallbacks.push(cb)
    sendCommand(cmd)
  })
}

// ─── Public Query API ───────────────────────────────────────

export async function queryRecent(count: number = 5): Promise<unknown[]> {
  return query({ cmd: 'recent', count })
}

export async function querySearch(queryStr: string, limit: number = 10): Promise<unknown[]> {
  return query({ cmd: 'search', query: queryStr, limit })
}

export async function queryStatus(): Promise<Record<string, unknown>> {
  return query({ cmd: 'status' })
}

export async function clearHistory(): Promise<void> {
  await query({ cmd: 'clear' })
}

export function isContextEngineReady(): boolean {
  return isReady
}

// ─── Reconfigure (when config changes) ──────────────────────

export function reconfigureEngine(): void {
  if (isReady) sendConfigure()
}

// ─── IPC Handlers ───────────────────────────────────────────

export function setupContextIPC(): void {
  ipcMain.handle('auto-context:recent', async (_event, count: number) => {
    try { return await queryRecent(count) } catch { return [] }
  })
  ipcMain.handle('auto-context:search', async (_event, queryStr: string, limit?: number) => {
    try { return await querySearch(queryStr, limit) } catch { return [] }
  })
  ipcMain.handle('auto-context:status', async () => {
    try { return await queryStatus() } catch { return {} }
  })
  ipcMain.handle('auto-context:clear', async () => {
    try { await clearHistory() } catch { /* ignore */ }
  })
  ipcMain.handle('auto-context:is-ready', () => isReady)
}
