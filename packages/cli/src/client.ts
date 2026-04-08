/**
 * HTTP client for Kywoo server API.
 * All CLI commands go through this module.
 */

let _baseUrl = ''

export function setBaseUrl(url: string): void {
  _baseUrl = url.replace(/\/+$/, '')
}

export function getBaseUrl(): string {
  return _baseUrl
}

interface RequestOptions {
  method?: string
  body?: unknown
  headers?: Record<string, string>
}

export async function request<T = unknown>(
  path: string,
  opts: RequestOptions = {}
): Promise<T> {
  const url = `${_baseUrl}${path}`
  const init: RequestInit = {
    method: opts.method || 'GET',
    headers: {
      'Content-Type': 'application/json',
      ...opts.headers,
    },
  }
  if (opts.body !== undefined) {
    init.body = JSON.stringify(opts.body)
  }

  const res = await fetch(url, init)

  if (!res.ok) {
    let errorMsg: string
    try {
      const data = await res.json() as { error?: string }
      errorMsg = data.error || res.statusText
    } catch {
      errorMsg = res.statusText
    }
    throw new Error(`${res.status}: ${errorMsg}`)
  }

  const text = await res.text()
  if (!text) return undefined as T
  return JSON.parse(text) as T
}
