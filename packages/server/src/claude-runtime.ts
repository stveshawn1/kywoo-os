import { createHash } from 'crypto'
import { mkdirSync } from 'fs'
import { join } from 'path'
import { fileURLToPath } from 'url'

const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url))
const RUNTIME_ROOT = join(REPO_ROOT, '.kywoo', 'runtime')

function normalizeSegment(value: string): string {
  const slug = value
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)

  if (slug) return slug
  return createHash('sha1').update(value).digest('hex').slice(0, 10)
}

export function ensureClaudeRuntimeDir(kind: 'internal' | 'chat', label: string = 'default'): string {
  const dir = join(RUNTIME_ROOT, `claude-${kind}`, normalizeSegment(label))
  mkdirSync(dir, { recursive: true })
  return dir
}

