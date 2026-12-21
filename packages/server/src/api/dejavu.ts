/**
 * Dejavu API — pipeline metrics and configuration.
 */

import type { Request, Response } from 'express'
import { getAllStats } from '../dejavu/stats.js'
import { getConfig, setConfig, type DejavuConfig } from '../dejavu/config.js'

export function handleDejavuStats(_req: Request, res: Response): void {
  try {
    const stats = getAllStats()
    res.json(stats)
  } catch (err) {
    console.error('[dejavu] stats error:', err)
    res.status(500).json({ error: 'Failed to get dejavu stats' })
  }
}

export function handleGetDejavuConfig(_req: Request, res: Response): void {
  try {
    res.json(getConfig())
  } catch (err) {
    console.error('[dejavu] get config error:', err)
    res.status(500).json({ error: 'Failed to get dejavu config' })
  }
}

export function handleUpdateDejavuConfig(req: Request, res: Response): void {
  try {
    const body = req.body as Partial<DejavuConfig>
    const updated = setConfig(body)
    res.json(updated)
  } catch (err) {
    console.error('[dejavu] update config error:', err)
    res.status(500).json({ error: 'Failed to update dejavu config' })
  }
}
