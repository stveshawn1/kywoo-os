import { nanoid } from 'nanoid'

export function generateId(prefix?: string): string {
  const id = nanoid(12)
  return prefix ? `${prefix}_${id}` : id
}

export function estimateTokens(text: string): number {
  // Rough estimation: Chinese ~2 tokens/char, English ~0.4 tokens/word
  const chineseChars = (text.match(/[\u4e00-\u9fff]/g) || []).length
  const otherChars = text.length - chineseChars
  return Math.ceil(chineseChars * 2 + otherChars * 0.4)
}

export function truncateHistory(
  messages: { role: string; content: string }[],
  maxTokens: number = 8000
): { role: string; content: string }[] {
  if (messages.length === 0) return []

  let totalTokens = 0
  const result: { role: string; content: string }[] = []

  // Always keep first message
  const first = messages[0]
  totalTokens += estimateTokens(first.content)
  result.push(first)

  // Add from end until we hit limit
  const rest: { role: string; content: string }[] = []
  for (let i = messages.length - 1; i > 0; i--) {
    const msg = messages[i]
    const tokens = estimateTokens(msg.content)
    if (totalTokens + tokens > maxTokens) break
    totalTokens += tokens
    rest.unshift(msg)
  }

  // If we truncated, add marker
  if (rest.length < messages.length - 1) {
    result.push({ role: 'system', content: '...(previous context omitted)' })
  }

  return [...result, ...rest]
}

export function formatTimestamp(ts: number): string {
  return new Date(ts).toISOString()
}

export function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}
