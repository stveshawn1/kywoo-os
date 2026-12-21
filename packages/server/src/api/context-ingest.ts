/**
 * Auto-Context ingestion endpoint.
 * Receives screen context captures from the Desktop app's context-engine daemon.
 * Data flows through API trace middleware → Feed Pipeline automatically.
 */
import type { Request, Response } from 'express'

export function handleContextIngest(req: Request, res: Response): void {
  try {
    const { appName, windowTitle, content, contentLength, capturedAt } = req.body

    if (!appName) {
      res.status(400).json({ error: 'appName is required' })
      return
    }

    // We don't need to store this separately — the API trace middleware
    // already captures this request with body_summary, and the Feed Pipeline
    // will process it. Just acknowledge receipt.
    res.json({
      ok: true,
      received: {
        app: appName,
        window: windowTitle,
        contentLength: contentLength || content?.length || 0,
        capturedAt: capturedAt || new Date().toISOString(),
      },
    })
  } catch (err) {
    res.status(500).json({ error: `Failed to ingest context: ${err}` })
  }
}
