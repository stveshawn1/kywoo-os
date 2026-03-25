/**
 * Cross-platform data directory & safe path helpers for Kywoo Server.
 */
import fs from 'fs'
import os from 'os'
import path from 'path'

const ALLOWED_IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif'])

/**
 * Resolve the base Kywoo application data directory.
 * Precedence:
 *   1. KYWOO_APP_DIR env var
 *   2. macOS legacy `~/Library/Application Support/@kywoo/desktop` if it already exists
 *   3. Platform standard:
 *      - macOS: ~/Library/Application Support/kywoo
 *      - Windows: %APPDATA%/kywoo
 *      - Linux / other: $XDG_DATA_HOME/kywoo or ~/.local/share/kywoo
 */
export function getKywooAppDir(): string {
  if (process.env.KYWOO_APP_DIR) {
    return path.resolve(process.env.KYWOO_APP_DIR)
  }
  const home = os.homedir()
  if (!home) {
    return path.resolve('./.kywoo-data')
  }
  if (process.platform === 'darwin') {
    const legacyDir = path.join(home, 'Library', 'Application Support', '@kywoo', 'desktop')
    if (fs.existsSync(legacyDir)) {
      return legacyDir
    }
    return path.join(home, 'Library', 'Application Support', 'kywoo')
  }
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA || path.join(home, 'AppData', 'Roaming')
    return path.join(appData, 'kywoo')
  }
  const xdg = process.env.XDG_DATA_HOME || path.join(home, '.local', 'share')
  return path.join(xdg, 'kywoo')
}

export function getDefaultDataDir(): string {
  if (process.env.KYWOO_DATA_DIR) {
    return path.resolve(process.env.KYWOO_DATA_DIR)
  }
  return path.join(getKywooAppDir(), 'data')
}

export function getDefaultNotesDir(): string {
  if (process.env.KYWOO_NOTES_DIR) {
    return path.resolve(process.env.KYWOO_NOTES_DIR)
  }
  return path.join(getKywooAppDir(), 'notes')
}

export function getDefaultImagesDir(): string {
  if (process.env.KYWOO_IMAGES_DIR) {
    return path.resolve(process.env.KYWOO_IMAGES_DIR)
  }
  return path.join(getKywooAppDir(), 'images')
}

export function getAllowedImageRoots(): string[] {
  const roots = [getDefaultImagesDir(), getKywooAppDir()]
  const home = os.homedir()
  if (home) {
    roots.push(path.join(home, '.claude', 'image-cache'))
  }
  return roots.map((r) => path.resolve(r))
}

/**
 * Safely verify that `candidatePath` resolves inside one of `allowedRoots`
 * and has an allowed image extension. Prevents `../` path traversal.
 */
export function resolveSafeImagePath(candidatePath: string, allowedRoots: string[] = getAllowedImageRoots()): string | null {
  if (!candidatePath || !path.isAbsolute(candidatePath)) {
    return null
  }
  const resolved = path.resolve(candidatePath)
  const ext = path.extname(resolved).toLowerCase()
  if (!ALLOWED_IMAGE_EXTENSIONS.has(ext)) {
    return null
  }
  const allowed = allowedRoots.some((root) => {
    const normRoot = path.resolve(root)
    return resolved.startsWith(normRoot + path.sep)
  })
  return allowed ? resolved : null
}
