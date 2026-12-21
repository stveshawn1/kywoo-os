import type { Request, Response } from 'express'
import { createHash } from 'crypto'
import { join, extname } from 'path'
import { mkdir, writeFile, readdir } from 'fs/promises'
import { existsSync } from 'fs'
import { getNotesDir } from '../storage/documents.js'

/**
 * Get the assets directory for a document filename.
 * Convention: notes/{filename}.assets/
 */
function getAssetsDir(filename: string): string {
  const base = filename.replace(/\.md$/, '')
  return join(getNotesDir(), `${base}.assets`)
}

/**
 * POST /api/files/:filename/assets
 * Upload an image for a document.
 * Body: { data: "base64...", mediaType: "image/png" }
 * Returns: { path: "./filename.assets/1711234567-a3f2b7.png", url: "/api/assets/..." }
 */
export async function handleUploadAsset(req: Request, res: Response): Promise<void> {
  const { filename } = req.params
  const { data, mediaType } = req.body as {
    data: string  // base64 encoded
    mediaType?: string
  }

  if (!data) {
    res.status(400).json({ error: 'data (base64) is required' })
    return
  }

  try {
    const buf = Buffer.from(data, 'base64')

    // Determine extension from media type
    const extMap: Record<string, string> = {
      'image/png': '.png',
      'image/jpeg': '.jpg',
      'image/gif': '.gif',
      'image/webp': '.webp',
    }
    const ext = extMap[mediaType || 'image/png'] || '.png'

    // Generate filename: timestamp-hash6chars.ext
    const hash = createHash('sha256').update(buf).digest('hex').slice(0, 8)
    const timestamp = Date.now()
    const assetFilename = `${timestamp}-${hash}${ext}`

    // Ensure assets directory exists
    const assetsDir = getAssetsDir(filename)
    await mkdir(assetsDir, { recursive: true })

    // Write file
    const assetPath = join(assetsDir, assetFilename)
    await writeFile(assetPath, buf)

    // Return the relative path for markdown reference
    const base = filename.replace(/\.md$/, '')
    const relativePath = `./${base}.assets/${assetFilename}`

    res.json({
      filename: assetFilename,
      relativePath,
      // URL for serving the image via API
      url: `/api/files/${encodeURIComponent(filename)}/assets/${assetFilename}`,
      size: buf.length,
    })
  } catch (error) {
    res.status(500).json({
      error: error instanceof Error ? error.message : 'Failed to upload asset',
    })
  }
}

/**
 * GET /api/files/:filename/assets/:assetFilename
 * Serve an asset file.
 */
export async function handleGetAsset(req: Request, res: Response): Promise<void> {
  const { filename, assetFilename } = req.params
  const assetsDir = getAssetsDir(filename)
  const assetPath = join(assetsDir, assetFilename)

  if (!existsSync(assetPath)) {
    res.status(404).json({ error: 'Asset not found' })
    return
  }

  // Determine content type
  const ext = extname(assetFilename).toLowerCase()
  const contentTypes: Record<string, string> = {
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.gif': 'image/gif',
    '.webp': 'image/webp',
  }

  res.setHeader('Content-Type', contentTypes[ext] || 'application/octet-stream')
  res.setHeader('Cache-Control', 'public, max-age=31536000, immutable')  // Content-addressed = immutable
  res.sendFile(assetPath)
}

/**
 * GET /api/files/:filename/assets
 * List all assets for a document.
 */
export async function handleListAssets(req: Request, res: Response): Promise<void> {
  const { filename } = req.params
  const assetsDir = getAssetsDir(filename)

  if (!existsSync(assetsDir)) {
    res.json({ assets: [] })
    return
  }

  try {
    const files = await readdir(assetsDir)
    const assets = files
      .filter(f => /\.(png|jpg|jpeg|gif|webp)$/i.test(f))
      .map(f => ({
        filename: f,
        url: `/api/files/${encodeURIComponent(filename)}/assets/${f}`,
      }))
    res.json({ assets })
  } catch {
    res.json({ assets: [] })
  }
}
