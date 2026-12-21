import { config } from 'dotenv'
import { resolve } from 'path'

// Load .env from project root (monorepo) — only when running standalone
config({ path: resolve(process.cwd(), '../../.env') })
config() // Also try cwd for local .env
import express from 'express'
import cors from 'cors'
import { existsSync } from 'fs'
import os from 'os'
import path from 'path'
import {
  getDefaultDataDir,
  getDefaultNotesDir,
  getDefaultImagesDir,
  resolveSafeImagePath,
} from './paths.js'
import { initDatabase } from './storage/sessions.js'
import { setNotesDir, ensureNotesDir } from './storage/documents.js'
import { initProvider, shutdownProviders } from './providers/index.js'
import {
  handleChat,
  handleListSessions,
  handleGetSession,
  handleDeleteSession,
} from './api/chat.js'
import {
  handleListFiles,
  handleCreateFile,
  handleGetFile,
  handleUpdateFile,
  handleDeleteFile,
  handleCreateAnnotation,
  handleUpdateAnnotationStatus,
  handleMoveFile,
  handleCopyFile,
} from './api/files.js'
import {
  handleContextSync,
  handleContextSyncStatus,
  handleContextSyncPause,
  handleContextSyncReset,
  handleContextSyncDelete,
  handleContextSyncScan,
} from './api/context-sync.js'
import { handlePiSync, handlePiSyncStatus, handlePiSyncPause, handlePiSyncReset, handlePiSyncDelete, handlePiSyncScan } from './api/sync-pi.js'
import { handleContextIngest } from './api/context-ingest.js'
import { handlePollerStatus, handlePollerToggle, handlePollerConfig, initPoller, shutdownPoller } from './api/agent-poller.js'
import { handleListSpaces, handleCreateSpace, handleUpdateSpace, handleDeleteSpace } from './api/spaces.js'
import {
  handleUploadAsset,
  handleGetAsset,
  handleListAssets,
} from './api/assets.js'
import {
  handleCreateContract,
  handleListContracts,
  handleGetContract,
  handleUpdateContract,
  handleDeleteContract,
  handleRunContract,
  handleGenerateContract,
  handleListExecutions,
} from './api/stigmergy.js'
import { startStigmergyEngine, stopStigmergyEngine } from './stigmergy/engine.js'
import { apiTraceMiddleware, initApiTraceSchema, startTraceHeartbeat, stopTraceHeartbeat } from './middleware/api-trace.js'
import { initFeedStateSchema } from './feed/state.js'
import { startFeedPipeline, stopFeedPipeline } from './feed/pipeline.js'
import { initDejavuStatsSchema } from './dejavu/stats.js'
import { initDejavuConfigSchema } from './dejavu/config.js'
import { startInsightHeartbeat, stopInsightHeartbeat } from './insight/heartbeat.js'
import { handleDejavuStats, handleGetDejavuConfig, handleUpdateDejavuConfig } from './api/dejavu.js'
import { initDocumentSchema, ensureSystemDoc } from './persona/documents.js'
import { initMemorySchema } from './persona/memory.js'
import { handleAnalyzeOnboarding } from './api/persona-analyze.js'
import {
  handleListPresets,
  handleGetPreset,
  handleInitSoul,
  handleGetDocument,
  handleUpdateDocument,
  handleGetPersonaContext,
  handleListMemory,
  handleCreateMemory,
  handleUpdateMemory,
  handleDeleteMemory,
  handleGetCategoryIndex,
  handleGetMemoryStats,
  handleAddSoulInput,
  handleGetSoulInputs,
  handlePersonaStatus,
} from './api/persona.js'
import { handleFeedState, handleFeedEvents, handleFeedTraces, handleFeedSubscribe, handleFeedReset, handleForcePipelineTick } from './api/feed.js'
import {
  handleCreateAgentTask,
  handleCreateWorkspace,
  handleDiscoverAgents,
  handleGetAgentTask,
  handleStreamAgentTask,
  handleQuickAgentTask,
  handleCancelAgentTask,
} from './api/agents.js'
import {
  handleListAgents,
  handleGetAgent,
  handleCreateAgent,
  handleUpdateAgent,
  handleDeleteAgent,
  handleListSessions as handleListAgentSessions,
  handleGetSession as handleGetAgentSession,
  handleGetSessionEvents,
} from './api/agent-management.js'
import {
  handleListInsights,
  handleGenerateInsights,
  handleInteractCard,
  handleGetConversation,
  handleSendMessage,
} from './api/insights.js'
import {
  handleQuickCapture,
  handleListCaptures,
  handleContextStatus,
} from './api/context-capture.js'

export interface ServerConfig {
  port?: number
  host?: string
  dataDir?: string
  notesDir?: string
  webDir?: string  // Path to static web files (Next.js export). If provided, serves them on /
}

export async function startServer(cfg: ServerConfig = {}): Promise<{ shutdown: () => Promise<void>; port: number }> {
  const PORT = cfg.port || Number(process.env.PORT) || 3001
  const HOST = cfg.host || process.env.HOST || 'localhost'

  // Set data directories — cross-platform shared location so dev and desktop share the same DB
  const defaultDataDir = cfg.dataDir || getDefaultDataDir()
  initDatabase(defaultDataDir)

  const defaultNotesDir = cfg.notesDir || getDefaultNotesDir()
  setNotesDir(defaultNotesDir)
  await ensureNotesDir()

  console.log('✅ Database initialized')

  // Initialize Claude provider
  initProvider('claude')
  console.log('✅ Claude provider initialized')

  // Create Express app
  const app = express()

  // Middleware — restrict CORS to local origins (localhost, 127.0.0.1, Electron file://, or KYWOO_CORS_ORIGIN)
  const extraCorsOrigins = (process.env.KYWOO_CORS_ORIGIN || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
  app.use(cors({
    origin(origin, callback) {
      if (!origin || origin === 'null') {
        callback(null, true)
        return
      }
      if (
        /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin) ||
        origin.startsWith('file://') ||
        extraCorsOrigins.includes(origin)
      ) {
        callback(null, true)
        return
      }
      callback(new Error(`CORS origin not allowed: ${origin}`))
    },
  }))
  app.use(express.json({ limit: '50mb' }))

  // API Trace — records every API call for Feed Pipeline consumption
  initApiTraceSchema()
  initFeedStateSchema()
  initDejavuStatsSchema()
  initDejavuConfigSchema()
  initDocumentSchema()
  initMemorySchema()
  ensureSystemDoc()
  app.use(apiTraceMiddleware)

  // Health check
  app.get('/health', (_req, res) => {
    res.json({ status: 'ok', timestamp: Date.now() })
  })

  // Image proxy — safely serves local images from allowlisted directories (prevents path traversal)
  app.get('/api/image', (req, res) => {
    const filePath = req.query.path as string
    if (!filePath || !path.isAbsolute(filePath)) {
      res.status(400).json({ error: 'absolute path required' })
      return
    }
    const safePath = resolveSafeImagePath(filePath)
    if (!safePath) {
      res.status(403).json({ error: 'path not allowed' })
      return
    }
    if (!existsSync(safePath)) {
      res.status(404).json({ error: 'file not found' })
      return
    }
    res.sendFile(safePath)
  })

  // Simpler Claude Code image route — server resolves the path.
  // Tries Kywoo's extracted cache first, then Claude Code's native cache.
  app.get('/api/cc-image/:sessionId/:num', (req, res) => {
    const { sessionId, num } = req.params
    const home = os.homedir()
    if (!/^[a-f0-9-]{8,}$/i.test(sessionId) || !/^\d+$/.test(num)) {
      res.status(400).json({ error: 'invalid params' })
      return
    }
    const candidates = [
      path.join(getDefaultImagesDir(), sessionId, `${num}.png`),
      ...(home ? [path.join(home, '.claude', 'image-cache', sessionId, `${num}.png`)] : []),
    ]
    for (const p of candidates) {
      if (existsSync(p)) {
        res.sendFile(p)
        return
      }
    }
    res.status(404).json({ error: 'image not found' })
  })

  // API routes
  app.post('/api/chat', handleChat)
  app.get('/api/sessions', handleListSessions)
  app.get('/api/sessions/:id', handleGetSession)
  app.delete('/api/sessions/:id', handleDeleteSession)

  // File system routes
  app.get('/api/files', handleListFiles)
  app.post('/api/files', handleCreateFile)
  app.get('/api/files/:filename', handleGetFile)
  app.put('/api/files/:filename', handleUpdateFile)
  app.delete('/api/files/:filename', handleDeleteFile)
  app.post('/api/files/:filename/move', handleMoveFile)
  app.post('/api/files/:filename/copy', handleCopyFile)
  app.post('/api/documents/:id/annotations', handleCreateAnnotation)
  app.patch('/api/annotations/:annotationId/status', handleUpdateAnnotationStatus)

  // Asset routes
  app.post('/api/files/:filename/assets', handleUploadAsset)
  app.get('/api/files/:filename/assets', handleListAssets)
  app.get('/api/files/:filename/assets/:assetFilename', handleGetAsset)

  // Agent runtime routes
  app.get('/api/agents/discover', handleDiscoverAgents)
  app.post('/api/workspaces', handleCreateWorkspace)
  app.post('/api/agent-tasks', handleCreateAgentTask)
  app.post('/api/agent-tasks/quick', handleQuickAgentTask)
  app.get('/api/agent-tasks/:id', handleGetAgentTask)
  app.get('/api/agent-tasks/:id/stream', handleStreamAgentTask)
  app.post('/api/agent-tasks/:id/cancel', handleCancelAgentTask)

  // Agent definition + session management routes
  app.get('/api/agent-defs', handleListAgents)
  app.get('/api/agent-defs/:id', handleGetAgent)
  app.post('/api/agent-defs', handleCreateAgent)
  app.patch('/api/agent-defs/:id', handleUpdateAgent)
  app.delete('/api/agent-defs/:id', handleDeleteAgent)
  app.get('/api/agent-sessions', handleListAgentSessions)
  app.get('/api/agent-sessions/:id', handleGetAgentSession)
  app.get('/api/agent-sessions/:id/events', handleGetSessionEvents)

  // Knowledge Space routes
  app.get('/api/spaces', handleListSpaces)
  app.post('/api/spaces', handleCreateSpace)
  app.patch('/api/spaces/:id', handleUpdateSpace)
  app.delete('/api/spaces/:id', handleDeleteSpace)

  // Context Sync routes (Claude Code — user query extraction + summary)
  app.post('/api/ingest/context-sync', handleContextSync)
  app.get('/api/ingest/context-sync/status', handleContextSyncStatus)
  app.patch('/api/ingest/context-sync/:sessionId/pause', handleContextSyncPause)
  app.post('/api/ingest/context-sync/:sessionId/reset', handleContextSyncReset)
  app.delete('/api/ingest/context-sync/:sessionId', handleContextSyncDelete)
  app.get('/api/ingest/context-sync/scan', handleContextSyncScan)

  // Auto-Context ingestion
  app.post('/api/ingest/context', handleContextIngest)

  // Sync routes (Pi coding agent)
  app.post('/api/ingest/pi-sync', handlePiSync)
  app.get('/api/ingest/pi-sync/status', handlePiSyncStatus)
  app.patch('/api/ingest/pi-sync/:sessionId/pause', handlePiSyncPause)
  app.post('/api/ingest/pi-sync/:sessionId/reset', handlePiSyncReset)
  app.delete('/api/ingest/pi-sync/:sessionId', handlePiSyncDelete)
  app.get('/api/ingest/pi-sync/scan', handlePiSyncScan)

  // Agent session poller
  app.get('/api/poller/status', handlePollerStatus)
  app.patch('/api/poller/:kind/toggle', handlePollerToggle)
  app.patch('/api/poller/config', handlePollerConfig)

  // Feed routes (Context Feed)
  app.get('/api/feed/state', handleFeedState)
  app.get('/api/feed/events', handleFeedEvents)
  app.get('/api/feed/traces', handleFeedTraces)
  app.get('/api/feed/subscribe', handleFeedSubscribe)
  app.post('/api/feed/reset', handleFeedReset)
  app.post('/api/feed/pipeline/tick', handleForcePipelineTick)

  // Insight routes (v2 redesign)
  app.get('/api/insights', handleListInsights)
  app.post('/api/insights/generate', handleGenerateInsights)
  app.post('/api/insights/:id/interact', handleInteractCard)
  app.get('/api/insights/:id/conversation', handleGetConversation)
  app.post('/api/insights/:id/conversation', handleSendMessage)

  // Context capture routes (v2 redesign)
  app.post('/api/context/capture', handleQuickCapture)
  app.get('/api/context/captures', handleListCaptures)
  app.get('/api/context/status', handleContextStatus)

  // Dejavu pipeline stats and config
  app.get('/api/dejavu/stats', handleDejavuStats)
  app.get('/api/dejavu/config', handleGetDejavuConfig)
  app.patch('/api/dejavu/config', handleUpdateDejavuConfig)

  // Persona system (soul, user profile, memory)
  app.post('/api/persona/analyze-onboarding', handleAnalyzeOnboarding)
  app.get('/api/persona/presets', handleListPresets)
  app.get('/api/persona/presets/:id', handleGetPreset)
  app.post('/api/persona/soul/init', handleInitSoul)
  app.get('/api/persona/documents/:type', handleGetDocument)
  app.put('/api/persona/documents/:type', handleUpdateDocument)
  app.get('/api/persona/context', handleGetPersonaContext)
  app.get('/api/persona/memory', handleListMemory)
  app.post('/api/persona/memory', handleCreateMemory)
  app.patch('/api/persona/memory/:id', handleUpdateMemory)
  app.delete('/api/persona/memory/:id', handleDeleteMemory)
  app.get('/api/persona/memory/index/:cat', handleGetCategoryIndex)
  app.get('/api/persona/memory/stats', handleGetMemoryStats)
  app.post('/api/persona/soul-input', handleAddSoulInput)
  app.get('/api/persona/soul-inputs', handleGetSoulInputs)
  app.get('/api/persona/status', handlePersonaStatus)

  // Contract routes (Stigmergy Engine)
  app.post('/api/stigmergy/contracts/generate', handleGenerateContract)
  app.post('/api/stigmergy/contracts', handleCreateContract)
  app.get('/api/stigmergy/contracts', handleListContracts)
  app.get('/api/stigmergy/contracts/:id', handleGetContract)
  app.patch('/api/stigmergy/contracts/:id', handleUpdateContract)
  app.delete('/api/stigmergy/contracts/:id', handleDeleteContract)
  app.post('/api/stigmergy/contracts/:id/run', handleRunContract)
  app.get('/api/stigmergy/executions', handleListExecutions)

  // Serve static web files (Electron desktop mode)
  if (cfg.webDir) {
    const { existsSync: fsExists } = await import('fs')
    if (fsExists(cfg.webDir)) {
      console.log(`✅ Serving static web from: ${cfg.webDir}`)
      app.use(express.static(cfg.webDir))
      // SPA fallback: serve index.html for non-API routes
      app.get('*', (_req, res) => {
        res.sendFile('index.html', { root: cfg.webDir! })
      })
    }
  }

  // Start server — only allow port fallback in embedded/packaged mode (cfg.webDir set)
  const allowPortFallback = !!cfg.webDir
  const actualPort = await new Promise<number>((resolve, reject) => {
    const tryPort = (port: number, attempts: number) => {
      if (attempts <= 0) {
        reject(new Error(`Could not find an available port (tried ${PORT}-${port - 1})`))
        return
      }
      const server = app.listen(port, HOST)
      server.once('listening', () => {
        console.log(`✅ KyWoo server running at http://${HOST}:${port}`)
        ;(app as any).__server = server
        const serverUrl = `http://${HOST}:${port}`
        initPoller(serverUrl)
        startStigmergyEngine()
        startTraceHeartbeat()
        startFeedPipeline()
        startInsightHeartbeat()
        resolve(port)
      })
      server.once('error', (err: NodeJS.ErrnoException) => {
        if (err.code === 'EADDRINUSE') {
          if (!allowPortFallback) {
            console.error(`❌ Port ${port} already in use. Kill the old server: pkill -f "tsx.*src/index.ts"`)
            process.exit(1)
          }
          console.warn(`⚠️ Port ${port} in use, trying ${port + 1}...`)
          tryPort(port + 1, attempts - 1)
        } else {
          reject(err)
        }
      })
    }
    tryPort(PORT, allowPortFallback ? 10 : 1)
  })

  const server = (app as any).__server as import('http').Server
  delete (app as any).__server

  const shutdown = async () => {
    console.log('Shutting down KyWoo server...')
    stopInsightHeartbeat()
    stopFeedPipeline()
    stopStigmergyEngine()
    stopTraceHeartbeat()
    shutdownPoller()
    server.close()
    await shutdownProviders()
  }

  return { shutdown, port: actualPort }
}

// Auto-start when run directly (not imported by Electron)
const isDirectRun = process.argv[1]?.endsWith('index.js') || process.argv[1]?.endsWith('index.ts')
if (isDirectRun) {
  startServer().then(({ shutdown }) => {
    const graceful = async () => {
      await shutdown()
      process.exit(0)
    }
    process.on('SIGTERM', graceful)
    process.on('SIGINT', graceful)
  }).catch(console.error)
}
