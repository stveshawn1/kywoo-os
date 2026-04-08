import { app, BrowserWindow, globalShortcut, Tray, Menu, nativeImage, ipcMain, screen } from 'electron'
import { join } from 'path'
import { existsSync, mkdirSync } from 'fs'

// ─── Paths ──────────────────────────────────────────────────

// In production (packaged): resources are in app.asar or extraResources
// In development: relative to packages/desktop/dist/main/
function getResourcePath(...segments: string[]): string {
  if (app.isPackaged) {
    return join(process.resourcesPath, ...segments)
  }
  // Dev mode: packages/desktop/dist/main/ → packages/desktop/
  return join(__dirname, '..', '..', ...segments)
}

function getWebDir(): string {
  if (app.isPackaged) {
    return join(process.resourcesPath, 'web')
  }
  // Dev mode: use the static export from packages/web/out/
  return join(__dirname, '..', '..', '..', 'web', 'out')
}

const PREFERRED_PORT = 3001
let actualServerPort = PREFERRED_PORT
const PRELOAD_PATH = join(__dirname, '..', 'preload', 'index.js')

// ─── Data Directory ─────────────────────────────────────────
// All user data goes in Electron's userData directory
function getDataDir(): string {
  const dir = join(app.getPath('userData'), 'data')
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  return dir
}

function getNotesDir(): string {
  const dir = join(app.getPath('userData'), 'notes')
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  return dir
}

// ─── State ───────────────────────────────────────────────────
let mainWindow: BrowserWindow | null = null
let quickInputWindow: BrowserWindow | null = null
let tray: Tray | null = null
;(global as Record<string, unknown>).__kywoo_tray = null
let isQuitting = false
let serverShutdown: (() => Promise<void>) | null = null

// ─── Embedded Server ────────────────────────────────────────
async function startEmbeddedServer(): Promise<void> {
  if (!app.isPackaged) {
    console.log('[desktop] Dev mode — skipping embedded server, expecting external server on port', PREFERRED_PORT)
    actualServerPort = PREFERRED_PORT
    return
  }

  // Packaged mode: start server in-process on PREFERRED_PORT (do NOT kill unrelated user processes).
  // The server bundle (in extraResources) requires 'better-sqlite3' (in asar.unpacked),
  // which in turn requires 'bindings', 'file-uri-to-path' etc (in app.asar).
  // Node's CJS resolver can't cross these boundaries, so we patch it to also search
  // both asar and asar.unpacked node_modules for any failed resolution.
  const Module = require('module') as typeof import('module')
  const asarUnpacked = join(process.resourcesPath, 'app.asar.unpacked', 'node_modules')
  const asarPacked = join(process.resourcesPath, 'app.asar', 'node_modules')
  const origResolveFilename = (Module as any)._resolveFilename
  ;(Module as any)._resolveFilename = function(request: string, parent: any, ...args: any[]) {
    try {
      return origResolveFilename.call(this, request, parent, ...args)
    } catch (e: any) {
      if (e?.code === 'MODULE_NOT_FOUND') {
        return origResolveFilename.call(this, request, { ...parent, paths: [asarUnpacked, asarPacked] }, ...args)
      }
      throw e
    }
  }

  const serverModule = await import(join(process.resourcesPath, 'server', 'server-bundle.mjs'))

  const { shutdown, port } = await serverModule.startServer({
    port: PREFERRED_PORT,
    host: 'localhost',
    dataDir: getDataDir(),
    notesDir: getNotesDir(),
    webDir: getWebDir(),
  })

  actualServerPort = port
  serverShutdown = shutdown
  console.log('[desktop] Embedded server started on port', actualServerPort)
}

// ─── Window ──────────────────────────────────────────────────
function createMainWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 900,
    minHeight: 600,
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 16, y: 18 },
    webPreferences: {
      preload: PRELOAD_PATH,
      contextIsolation: true,
      nodeIntegration: false,
    },
    show: false,
    backgroundColor: '#f5f5f4',
  })

  // Show when ready to avoid flash
  win.once('ready-to-show', () => {
    win.show()
    win.focus()
  })

  // Minimize to tray instead of closing
  win.on('close', (e) => {
    if (!isQuitting) {
      e.preventDefault()
      if (win.isFullScreen()) {
        win.once('leave-full-screen', () => win.hide())
        win.setFullScreen(false)
      } else {
        win.hide()
      }
    }
  })

  win.on('closed', () => {
    mainWindow = null
  })

  return win
}

function loadMainContent(win: BrowserWindow): void {
  if (!app.isPackaged) {
    // Dev mode: load from Next.js dev server (started via `pnpm dev:web`)
    // API calls go to :3001 (external server started via `pnpm dev:server`)
    const devUrl = 'http://localhost:3000'
    console.log('[desktop] Dev mode — loading web from', devUrl)
    win.loadURL(devUrl)
  } else {
    // Packaged mode: embedded server serves both API and static web files
    console.log('[desktop] Loading web from embedded server at localhost:' + actualServerPort)
    win.loadURL(`http://localhost:${actualServerPort}`)
  }
}

function showMainWindow() {
  if (!mainWindow) {
    mainWindow = createMainWindow()
    loadMainContent(mainWindow)
  } else if (!mainWindow.isVisible()) {
    mainWindow.show()
  }
  mainWindow.focus()
}

let lastToggle = 0
function toggleMainWindow() {
  const now = Date.now()
  if (now - lastToggle < 300) return
  lastToggle = now

  if (mainWindow?.isVisible()) {
    if (mainWindow.isFullScreen()) {
      mainWindow.once('leave-full-screen', () => mainWindow?.hide())
      mainWindow.setFullScreen(false)
    } else {
      mainWindow.hide()
    }
  } else {
    showMainWindow()
  }
}

// ─── Tray ────────────────────────────────────────────────────
function createTray() {
  // Destroy existing tray to prevent ghost icons during HMR/reload
  if (tray) {
    tray.destroy()
    tray = null
  }

  try {
    const iconPath = getResourcePath('resources', 'tray-icon.png')
    console.log('[desktop] Tray icon path:', iconPath, 'exists:', existsSync(iconPath))
    const icon = nativeImage.createFromPath(iconPath)
    icon.setTemplateImage(true)
    tray = new Tray(icon)
    tray.setToolTip('Kywoo')
    ;(global as Record<string, unknown>).__kywoo_tray = tray
    console.log('[desktop] Tray created successfully')
  } catch (err) {
    console.error('[desktop] Tray creation failed:', err)
    return
  }

  tray.on('click', () => toggleQuickInput())

  tray.on('right-click', () => {
    const contextMenu = Menu.buildFromTemplate([
      {
        label: 'Quick Ask',
        accelerator: 'CmdOrCtrl+Shift+K',
        click: () => toggleQuickInput(),
      },
      {
        label: 'Open Kywoo',
        click: () => showMainWindow(),
      },
      { type: 'separator' },
      {
        label: 'Quit',
        accelerator: 'CmdOrCtrl+Q',
        click: () => {
          isQuitting = true
          app.quit()
        },
      },
    ])
    tray!.popUpContextMenu(contextMenu)
  })
}

// ─── Quick Input Window ──────────────────────────────────────
function createQuickInputWindow(): BrowserWindow {
  const cursorPoint = screen.getCursorScreenPoint()
  const display = screen.getDisplayNearestPoint(cursorPoint)
  const { x, y, width, height } = display.workArea

  const winWidth = 560
  const winHeight = 130

  const win = new BrowserWindow({
    width: winWidth,
    height: winHeight,
    x: x + Math.round((width - winWidth) / 2),
    y: y + Math.round(height * 0.28),
    frame: false,
    transparent: true,
    resizable: false,
    movable: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    hasShadow: true,
    show: false,
    webPreferences: {
      preload: PRELOAD_PATH,
      contextIsolation: true,
      nodeIntegration: false,
    },
  })

  win.loadFile(join(__dirname, '..', 'renderer', 'quick-input.html'))

  win.on('blur', () => {
    win.hide()
  })

  win.on('closed', () => {
    quickInputWindow = null
  })

  return win
}

function showQuickInput() {
  if (!quickInputWindow) {
    quickInputWindow = createQuickInputWindow()
    ;(global as Record<string, unknown>).__kywoo_quickInput = quickInputWindow
  }

  const cursorPoint = screen.getCursorScreenPoint()
  const display = screen.getDisplayNearestPoint(cursorPoint)
  const { x, y, width, height } = display.workArea
  const [winWidth] = quickInputWindow.getSize()
  quickInputWindow.setPosition(
    x + Math.round((width - winWidth) / 2),
    y + Math.round(height * 0.28),
  )

  quickInputWindow.show()
  quickInputWindow.focus()
}

function toggleQuickInput() {
  if (quickInputWindow?.isVisible()) {
    quickInputWindow.hide()
    return
  }
  showQuickInput()
}

ipcMain.on('quick-input:hide', () => {
  quickInputWindow?.hide()
})

ipcMain.on('quick-input:resize', (_event, height: number) => {
  if (quickInputWindow) {
    const [w] = quickInputWindow.getSize()
    quickInputWindow.setSize(w, Math.max(72, Math.min(height, 300)))
  }
})

// ─── Screenshot ──────────────────────────────────────────────
import { tmpdir } from 'os'
import { execFile } from 'child_process'
import { readFile, unlink } from 'fs/promises'

let pendingScreenshot: string | null = null

async function captureScreenRegion(): Promise<string | null> {
  const tmpPath = join(tmpdir(), `kywoo-screenshot-${Date.now()}.png`)

  return new Promise((resolve) => {
    execFile('screencapture', ['-i', '-s', tmpPath], async (err) => {
      if (err) {
        console.log('[desktop] Screenshot cancelled or failed')
        resolve(null)
        return
      }
      try {
        const buf = await readFile(tmpPath)
        await unlink(tmpPath).catch(() => {})

        const MAX_BYTES = 4 * 1024 * 1024
        let finalBuf = buf
        let mediaType = 'image/png'

        if (buf.length > MAX_BYTES) {
          console.log(`[desktop] Screenshot too large (${(buf.length / 1024 / 1024).toFixed(1)}MB), compressing...`)
          try {
            const sharp = require('sharp')
            finalBuf = await sharp(buf)
              .resize(1920, null, { withoutEnlargement: true })
              .jpeg({ quality: 85 })
              .toBuffer()
            mediaType = 'image/jpeg'

            if (finalBuf.length > MAX_BYTES) {
              finalBuf = await sharp(buf)
                .resize(1280, null, { withoutEnlargement: true })
                .jpeg({ quality: 60 })
                .toBuffer()
            }
          } catch {
            console.warn('[desktop] sharp not available, sending original')
          }
        }

        const dataUrl = `data:${mediaType};base64,${finalBuf.toString('base64')}`
        resolve(dataUrl)
      } catch {
        resolve(null)
      }
    })
  })
}

async function startScreenshotAsk() {
  console.log('[desktop] Starting screenshot capture...')
  const dataUrl = await captureScreenRegion()
  if (!dataUrl) return

  pendingScreenshot = dataUrl
  console.log('[desktop] Screenshot captured, showing input...')

  showQuickInput()
  setTimeout(() => {
    quickInputWindow?.webContents.send('quick-input:screenshot', dataUrl)
  }, 200)
}

ipcMain.on('quick-input:expand', (_event, text: string, imageDataUrls?: string[]) => {
  console.log('[desktop] Quick input expand:', text, 'images:', (imageDataUrls || []).length)
  quickInputWindow?.hide()
  showMainWindow()
  setTimeout(() => {
    mainWindow?.webContents.send('main-window:expanded-content', text, imageDataUrls)
  }, 300)
  pendingScreenshot = null
})

ipcMain.on('main-window:collapse', () => {
  console.log('[desktop] Main window collapse to quick input')
  mainWindow?.hide()
  showQuickInput()
})

ipcMain.on('quick-input:submit', (_event, text: string, imageDataUrls?: string[]) => {
  const allImages = imageDataUrls || (pendingScreenshot ? [pendingScreenshot] : [])
  console.log('[desktop] Quick input:', text, 'images:', allImages.length)
  quickInputWindow?.hide()

  showMainWindow()
  if (mainWindow) {
    const payload = JSON.stringify({
      text,
      screenshot: allImages[0] || undefined,
      images: allImages.length > 0 ? allImages : undefined,
    })
    mainWindow.webContents.executeJavaScript(
      `window.dispatchEvent(new CustomEvent('kywoo:quick-query', { detail: ${payload} }))`
    )
  }
  pendingScreenshot = null
})

// ─── Global Shortcut ─────────────────────────────────────────
function registerShortcuts() {
  globalShortcut.register('CommandOrControl+Shift+K', () => {
    toggleQuickInput()
  })
  console.log('[desktop] Cmd+Shift+K registered (quick input)')

  globalShortcut.register('CommandOrControl+Shift+S', () => {
    startScreenshotAsk()
  })
  console.log('[desktop] Cmd+Shift+S registered (screenshot ask)')

  globalShortcut.register('CommandOrControl+Shift+R', async () => {
    const baseUrl = `http://localhost:${actualServerPort}`
    if (getIsRecording()) {
      stopRecording()
      await new Promise(r => setTimeout(r, 500))
      const result = await processRecording(baseUrl)
      if (result) {
        await saveRecordingAsDocument(baseUrl, result.title, result.description)
      }
    } else {
      startRecording()
    }
  })
  console.log('[desktop] Cmd+Shift+R registered (screen recording)')
}

// ─── Auto-Context System ────────────────────────────────────
import { initConfig, setupConfigIPC } from './config.js'
import { setupClaudeCodeIPC } from './claude-code-integration.js'
import { setupPermissionsIPC } from './permissions.js'
import { startInspector, stopInspector, setupInspectorIPC } from './inspector/index.js'
import { startContextEngine, stopContextEngine, setupContextIPC, reconfigureEngine } from './context-engine.js'
import { setOnEnabledChange } from './config.js'
import { setupRecorderIPC, getIsRecording, startRecording, stopRecording, processRecording, saveRecordingAsDocument } from './screen-recorder.js'

async function launchMainApp() {
  // Start embedded server
  try {
    await startEmbeddedServer()
  } catch (err) {
    console.error('[desktop] Failed to start embedded server:', err)
  }

  // Create main window and load static web app
  mainWindow = createMainWindow()
  loadMainContent(mainWindow)

  // Start auto-context system
  startInspector()
  startContextEngine()

  // Wire config toggle to actually start/stop the daemon
  setOnEnabledChange((enabled) => {
    if (enabled) {
      startContextEngine()
    } else {
      stopContextEngine()
    }
  })
}

// Suppress EPIPE errors (e.g. screencapture cancelled while console.log is writing)
process.on('uncaughtException', (err) => {
  if ((err as NodeJS.ErrnoException).code === 'EPIPE') return
  console.error('[desktop] Uncaught exception:', err)
})

// ─── App Lifecycle ───────────────────────────────────────────
app.whenReady().then(async () => {
  console.log('[desktop] Kywoo Desktop starting...')
  console.log('[desktop] userData:', app.getPath('userData'))
  console.log('[desktop] isPackaged:', app.isPackaged)

  // Load .env from common locations (packaged mode has no shell env inheritance)
  try {
    const { readFileSync } = await import('fs')
    const { join } = await import('path')
    const home = process.env.HOME || ''
    const envPaths = [
      join(home, '.kywoo', '.env'),           // user-level config
      join(home, '.env'),                      // home dir fallback
    ]
    // Also try the monorepo .env in dev mode
    if (!app.isPackaged) {
      envPaths.push(join(__dirname, '..', '..', '..', '..', '.env'))
    }
    for (const envPath of envPaths) {
      try {
        const content = readFileSync(envPath, 'utf-8')
        for (const line of content.split('\n')) {
          const trimmed = line.trim()
          if (!trimmed || trimmed.startsWith('#')) continue
          const eqIdx = trimmed.indexOf('=')
          if (eqIdx < 0) continue
          const key = trimmed.slice(0, eqIdx).trim()
          const val = trimmed.slice(eqIdx + 1).trim()
          // Only set if not already in env (don't override explicit env vars)
          if (!process.env[key]) {
            process.env[key] = val
          }
        }
        console.log(`[desktop] Loaded env from: ${envPath}`)
        break // use first found
      } catch { /* file not found, try next */ }
    }
  } catch { /* ignore */ }

  // Inherit full system PATH so agent discovery (claude, codex) works in packaged app.
  // Read macOS path config files directly — instant, no shell spawn.
  try {
    const { readFileSync, readdirSync } = await import('fs')
    const paths: string[] = []
    // /etc/paths — base system paths
    try {
      paths.push(...readFileSync('/etc/paths', 'utf-8').trim().split('\n'))
    } catch { /* ignore */ }
    // /etc/paths.d/* — Homebrew, developer tools, etc.
    try {
      for (const f of readdirSync('/etc/paths.d')) {
        try {
          paths.push(...readFileSync(`/etc/paths.d/${f}`, 'utf-8').trim().split('\n'))
        } catch { /* ignore */ }
      }
    } catch { /* ignore */ }
    // Common user-level paths where CLI tools live
    const home = process.env.HOME || ''
    if (home) {
      paths.push(
        `${home}/.local/bin`,
        `${home}/.npm-global/bin`,
        `${home}/.nvm/current/bin`,
        `${home}/.cargo/bin`,
        `${home}/.bun/bin`,
      )
    }
    const current = process.env.PATH || ''
    const merged = [...new Set([...paths.filter(Boolean), ...current.split(':')])]
    process.env.PATH = merged.join(':')
    console.log('[desktop] PATH expanded with', paths.length, 'entries')
  } catch (err) {
    console.warn('[desktop] PATH expansion failed:', err)
  }

  // Initialize config and IPC handlers
  initConfig()
  setupConfigIPC()
  setupPermissionsIPC()
  setupInspectorIPC()
  setupContextIPC()
  setupClaudeCodeIPC()
  setupRecorderIPC(() => `http://localhost:${actualServerPort}`)

  // Create tray first (visible immediately)
  createTray()

  // Register global shortcuts
  registerShortcuts()

  // Launch main app (LLM calls use Claude subscription via Agent SDK — no API key needed)
  await launchMainApp()

  // macOS: re-create window when dock icon is clicked
  app.on('activate', () => {
    showMainWindow()
  })
})

app.on('will-quit', async () => {
  globalShortcut.unregisterAll()
  if (tray) { tray.destroy(); tray = null }
  stopInspector()
  stopContextEngine()
  if (serverShutdown) {
    await serverShutdown()
  }
})

app.on('before-quit', () => {
  isQuitting = true
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})
