/**
 * In-process MCP server for Agent SDK sessions.
 *
 * When Kywoo spawns an agent via Agent SDK, it attaches this MCP server
 * so the agent can query Kywoo's knowledge base directly (no stdio).
 *
 * This exposes the same tools as mcp.ts but via createSdkMcpServer()
 * instead of stdio transport.
 */

import { createSdkMcpServer, tool } from '@anthropic-ai/claude-agent-sdk'
import { z } from 'zod'
import {
  searchDocuments,
  getRecentDocuments,
  getDocumentContent,
  getFeedEventsMcp,
  getRecentTracesMcp,
  listContractsMcp,
} from '../storage/mcp-queries.js'

type FeedEvent = Record<string, unknown>
type TraceEvent = Record<string, unknown>

export function createKywooMcpServer() {
  return createSdkMcpServer({
    name: 'kywoo',
    tools: [
      tool(
        'kywoo_search',
        'Search Kywoo knowledge base by keyword. Returns matching documents with title, source type, and content snippet.',
        { query: z.string().describe('Search query'), limit: z.number().optional().describe('Max results (default 10)') },
        async (args) => {
          const results = searchDocuments(args.query, args.limit ?? 10)
          if (results.length === 0) {
            return { content: [{ type: 'text' as const, text: `No documents found for "${args.query}".` }] }
          }
          const formatted = results.map((r, i) =>
            `${i + 1}. **${r.title}** (${r.sourceType}, ${r.updatedAt.slice(0, 10)})\n   File: ${r.filename}\n   ${r.snippet.slice(0, 200).replace(/\n/g, ' ')}...`
          ).join('\n\n')
          return { content: [{ type: 'text' as const, text: `Found ${results.length} documents:\n\n${formatted}` }] }
        }
      ),

      tool(
        'kywoo_recent',
        'Get the most recent documents from Kywoo. Optionally filter by source type.',
        { n: z.number().optional().describe('Number of docs (default 10)'), source_type: z.string().optional() },
        async (args) => {
          const results = getRecentDocuments(args.n ?? 10, args.source_type)
          if (results.length === 0) {
            return { content: [{ type: 'text' as const, text: 'No recent documents found.' }] }
          }
          const formatted = results.map((r, i) =>
            `${i + 1}. **${r.title}** (${r.sourceType}, ${r.updatedAt.slice(0, 10)})\n   File: ${r.filename}`
          ).join('\n')
          return { content: [{ type: 'text' as const, text: `Recent ${results.length} documents:\n\n${formatted}` }] }
        }
      ),

      tool(
        'kywoo_document',
        'Read the full markdown content of a specific Kywoo document by filename.',
        { filename: z.string().describe('Document filename') },
        async (args) => {
          const doc = getDocumentContent(args.filename)
          if (!doc) {
            return { content: [{ type: 'text' as const, text: `Document "${args.filename}" not found.` }] }
          }
          return { content: [{ type: 'text' as const, text: `# ${doc.title}\n\n_Source: ${doc.sourceType} | Created: ${doc.createdAt}_\n\n${doc.markdown}` }] }
        }
      ),

      tool(
        'kywoo_state',
        "Get the user's current cognitive context — objective observations about what they're doing across all tools. Returns feed events tagged and scored by significance.",
        { tags: z.string().optional().describe('Comma-separated tags'), min_significance: z.number().optional(), limit: z.number().optional() },
        async (args) => {
          try {
            const tags = args.tags ? args.tags.split(',').map(t => t.trim()) : undefined
            const events = getFeedEventsMcp(args.limit ?? 20, tags, args.min_significance) as FeedEvent[]
            if (events.length === 0) {
              return { content: [{ type: 'text' as const, text: 'No feed events yet.' }] }
            }
            const formatted = events.map((e, i) => {
              const eventTags = JSON.parse(e.tags as string) as string[]
              return `${i + 1}. [${(e.significance as number).toFixed(1)}] ${e.content}\n   Tags: ${eventTags.join(', ')} | ${(e.timestamp as string).slice(0, 19)}`
            }).join('\n\n')
            return { content: [{ type: 'text' as const, text: `${events.length} recent observations:\n\n${formatted}` }] }
          } catch (err) {
            return { content: [{ type: 'text' as const, text: `Failed: ${err}` }], isError: true }
          }
        }
      ),

      tool(
        'kywoo_events',
        'Get recent raw API trace events — the low-level activity log showing every API call.',
        { since: z.string().optional().describe('ISO timestamp'), limit: z.number().optional() },
        async (args) => {
          try {
            const events = getRecentTracesMcp(args.limit ?? 20, args.since) as TraceEvent[]
            if (events.length === 0) {
              return { content: [{ type: 'text' as const, text: 'No recent events.' }] }
            }
            const formatted = events.map((e, i) =>
              `${i + 1}. [${(e.timestamp as string).slice(11, 19)}] ${e.method} ${e.path} → ${e.response_status} (${e.duration_ms}ms)`
            ).join('\n')
            return { content: [{ type: 'text' as const, text: `Recent ${events.length} events:\n\n${formatted}` }] }
          } catch (err) {
            return { content: [{ type: 'text' as const, text: `Failed: ${err}` }], isError: true }
          }
        }
      ),

      tool(
        'kywoo_list_contracts',
        'List all context contracts — automated actions triggered by conditions (cron, events, state changes).',
        {},
        async () => {
          try {
            const contracts = listContractsMcp()
            if (contracts.length === 0) {
              return { content: [{ type: 'text' as const, text: 'No contracts registered.' }] }
            }
            const formatted = contracts.map((c, i) =>
              `${i + 1}. **${c.name}** (${c.triggerType}, ${c.enabled ? 'active' : 'paused'})\n   ${c.description}\n   Executions: ${c.executionCount}`
            ).join('\n\n')
            return { content: [{ type: 'text' as const, text: `${contracts.length} contracts:\n\n${formatted}` }] }
          } catch (err) {
            return { content: [{ type: 'text' as const, text: `Failed: ${err}` }], isError: true }
          }
        }
      ),
    ],
  })
}
