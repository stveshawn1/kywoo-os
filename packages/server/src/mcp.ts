#!/usr/bin/env node
/**
 * Kywoo MCP Server — exposes context search and document retrieval via stdio transport.
 * Usage: node packages/server/dist/mcp.js
 *
 * Configure in Claude Code (~/.claude/settings.json):
 *   { "mcpServers": { "kywoo": { "command": "node", "args": ["/path/to/mcp.js"] } } }
 */
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js'
import { searchDocuments, getRecentDocuments, getDocumentContent, listContractsMcp, getFeedEventsMcp, getRecentTracesMcp, initMcpDatabase } from './storage/mcp-queries.js'

const server = new Server(
  { name: 'kywoo', version: '0.1.0' },
  { capabilities: { tools: {} } }
)

// --- Tool definitions ---

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    {
      name: 'kywoo_search',
      description: 'Search Kywoo knowledge base by keyword. Returns matching documents with title, source type, and content snippet. Use this to find past conversations, decisions, discoveries, and notes.',
      inputSchema: {
        type: 'object' as const,
        properties: {
          query: { type: 'string', description: 'Search query (keyword or phrase)' },
          limit: { type: 'number', description: 'Max results (default 10)' },
        },
        required: ['query'],
      },
    },
    {
      name: 'kywoo_recent',
      description: 'Get the most recent documents from Kywoo. Optionally filter by source type: ai_root (agent session overviews), ai_followup (individual turns), human (user notes), content_proposal (auto-generated content), screen_capture (screen recordings).',
      inputSchema: {
        type: 'object' as const,
        properties: {
          n: { type: 'number', description: 'Number of documents to return (default 10)' },
          source_type: { type: 'string', description: 'Filter by source type' },
        },
      },
    },
    {
      name: 'kywoo_document',
      description: 'Read the full markdown content of a specific Kywoo document by filename.',
      inputSchema: {
        type: 'object' as const,
        properties: {
          filename: { type: 'string', description: 'Document filename (e.g. "2026-04-01-session-abc123.md")' },
        },
        required: ['filename'],
      },
    },
    {
      name: 'kywoo_state',
      description: 'Get the user\'s current cognitive context — objective observations about what they\'re doing, extracted from their activity across all tools. Returns recent feed events (tagged, scored by significance) that describe user behavior. This is the primary way to understand the user\'s current context without asking them.',
      inputSchema: {
        type: 'object' as const,
        properties: {
          tags: { type: 'string', description: 'Comma-separated tags to filter by (e.g. "kywoo,debugging")' },
          min_significance: { type: 'number', description: 'Minimum significance score 0-1 (default: return all)' },
          limit: { type: 'number', description: 'Max events to return (default 20)' },
        },
      },
    },
    {
      name: 'kywoo_events',
      description: 'Get recent raw API trace events from Kywoo — the low-level activity log showing every API call (syncs, document edits, agent tasks, etc.).',
      inputSchema: {
        type: 'object' as const,
        properties: {
          since: { type: 'string', description: 'ISO timestamp — only return events after this time' },
          limit: { type: 'number', description: 'Max events to return (default 20)' },
        },
      },
    },
    {
      name: 'kywoo_list_contracts',
      description: 'List all context contracts registered in Kywoo. Contracts define automated actions triggered by conditions (cron schedules, events, or cognitive state changes).',
      inputSchema: {
        type: 'object' as const,
        properties: {},
      },
    },
    {
      name: 'kywoo_create_contract',
      description: 'Create a new context contract in Kywoo. A contract defines: when a condition is met (cron, event, state change), execute an agent task. The contract is persisted and evaluated by the Stigmergy Engine.',
      inputSchema: {
        type: 'object' as const,
        properties: {
          name: { type: 'string', description: 'Contract name' },
          description: { type: 'string', description: 'What this contract does' },
          trigger_type: { type: 'string', enum: ['cron', 'event', 'state', 'composite'], description: 'Trigger type: cron (time-based), event (API event), state (Feed state change), composite (combination)' },
          trigger_config: { type: 'object', description: 'Trigger configuration. For cron: {cron_expression: "0 20 * * *"}. For event: {event_name: "session_synced"}. For state: {condition_text: "...", watch_fields: [...]}' },
          action_prompt: { type: 'string', description: 'The prompt template for the agent task to execute when triggered' },
          cooldown: { type: 'number', description: 'Minimum seconds between triggers (default 0)' },
        },
        required: ['name', 'trigger_type', 'trigger_config', 'action_prompt'],
      },
    },
  ],
}))

// --- Tool handlers ---

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params

  switch (name) {
    case 'kywoo_search': {
      const query = args?.query as string
      const limit = (args?.limit as number) || 10
      const results = searchDocuments(query, limit)

      if (results.length === 0) {
        return { content: [{ type: 'text', text: `No documents found for "${query}".` }] }
      }

      const formatted = results.map((r, i) =>
        `${i + 1}. **${r.title}** (${r.sourceType}, ${r.updatedAt.slice(0, 10)})\n   File: ${r.filename}\n   ${r.snippet.slice(0, 200).replace(/\n/g, ' ')}...`
      ).join('\n\n')

      return { content: [{ type: 'text', text: `Found ${results.length} documents:\n\n${formatted}` }] }
    }

    case 'kywoo_recent': {
      const n = (args?.n as number) || 10
      const sourceType = args?.source_type as string | undefined
      const results = getRecentDocuments(n, sourceType)

      if (results.length === 0) {
        return { content: [{ type: 'text', text: 'No recent documents found.' }] }
      }

      const formatted = results.map((r, i) =>
        `${i + 1}. **${r.title}** (${r.sourceType}, ${r.updatedAt.slice(0, 10)})\n   File: ${r.filename}`
      ).join('\n')

      return { content: [{ type: 'text', text: `Recent ${results.length} documents:\n\n${formatted}` }] }
    }

    case 'kywoo_document': {
      const filename = args?.filename as string
      const doc = getDocumentContent(filename)

      if (!doc) {
        return { content: [{ type: 'text', text: `Document "${filename}" not found.` }] }
      }

      return { content: [{ type: 'text', text: `# ${doc.title}\n\n_Source: ${doc.sourceType} | Created: ${doc.createdAt}_\n\n${doc.markdown}` }] }
    }

    case 'kywoo_state': {
      try {
        const limit = (args?.limit as number) || 20
        const tagsParam = args?.tags as string | undefined
        const tags = tagsParam ? tagsParam.split(',').map((t: string) => t.trim()) : undefined
        const minSig = args?.min_significance as number | undefined

        const events = getFeedEventsMcp(limit, tags, minSig) as Array<Record<string, unknown>>

        if (events.length === 0) {
          return { content: [{ type: 'text', text: 'No feed events yet. The pipeline produces observations from user activity over time.' }] }
        }

        const formatted = events.map((e, i) => {
          const eventTags = JSON.parse(e.tags as string) as string[]
          return `${i + 1}. [${(e.significance as number).toFixed(1)}] ${e.content}\n   Tags: ${eventTags.join(', ')} | ${(e.timestamp as string).slice(0, 19)}`
        }).join('\n\n')

        return { content: [{ type: 'text', text: `${events.length} recent observations:\n\n${formatted}` }] }
      } catch (err) {
        return { content: [{ type: 'text', text: `Failed to get feed state: ${err}` }], isError: true }
      }
    }

    case 'kywoo_events': {
      try {
        const since = args?.since as string | undefined
        const limit = (args?.limit as number) || 20
        const events = getRecentTracesMcp(limit, since)

        if (events.length === 0) {
          return { content: [{ type: 'text', text: 'No recent events found.' }] }
        }

        const formatted = (events as Array<Record<string, unknown>>).map((e, i) =>
          `${i + 1}. [${(e.timestamp as string).slice(11, 19)}] ${e.method} ${e.path} → ${e.response_status} (${e.duration_ms}ms)`
        ).join('\n')

        return { content: [{ type: 'text', text: `Recent ${events.length} events:\n\n${formatted}` }] }
      } catch (err) {
        return { content: [{ type: 'text', text: `Failed to get events: ${err}` }], isError: true }
      }
    }

    case 'kywoo_list_contracts': {
      try {
        const contracts = listContractsMcp()
        if (contracts.length === 0) {
          return { content: [{ type: 'text', text: 'No contracts registered.' }] }
        }
        const formatted = contracts.map((c, i) =>
          `${i + 1}. **${c.name}** (${c.triggerType}, ${c.enabled ? 'active' : 'paused'})\n   ${c.description}\n   Executions: ${c.executionCount} | Cooldown: ${c.cooldown}s`
        ).join('\n\n')
        return { content: [{ type: 'text', text: `${contracts.length} contracts:\n\n${formatted}` }] }
      } catch (err) {
        return { content: [{ type: 'text', text: `Failed to list contracts: ${err}` }], isError: true }
      }
    }

    case 'kywoo_create_contract': {
      const port = process.env.KYWOO_PORT || '3001'
      const host = process.env.KYWOO_HOST || 'localhost'
      try {
        const resp = await fetch(`http://${host}:${port}/api/stigmergy/contracts`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: args?.name,
            description: args?.description || '',
            triggerType: args?.trigger_type,
            triggerConfig: args?.trigger_config,
            actionPrompt: args?.action_prompt,
            cooldown: args?.cooldown || 0,
          }),
        })
        const data = await resp.json() as { id?: string; error?: string }
        if (!resp.ok) {
          return { content: [{ type: 'text', text: `Failed to create contract: ${data.error}` }], isError: true }
        }
        return { content: [{ type: 'text', text: `Contract created with id: ${data.id}` }] }
      } catch (err) {
        return { content: [{ type: 'text', text: `Failed to create contract (is Kywoo server running?): ${err}` }], isError: true }
      }
    }

    default:
      return { content: [{ type: 'text', text: `Unknown tool: ${name}` }], isError: true }
  }
})

// --- Start ---

async function main() {
  try {
    initMcpDatabase()
    console.error('[kywoo-mcp] Database connected')
  } catch (err) {
    console.error(`[kywoo-mcp] Database error: ${err}`)
    process.exit(1)
  }

  const transport = new StdioServerTransport()
  await server.connect(transport)
  console.error('[kywoo-mcp] Server started on stdio')
}

main().catch((err) => {
  console.error('[kywoo-mcp] Fatal error:', err)
  process.exit(1)
})
