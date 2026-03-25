import { build } from 'esbuild'
import { resolve, dirname } from 'path'
import { fileURLToPath } from 'url'
import { readFileSync, writeFileSync } from 'fs'

const __dirname = dirname(fileURLToPath(import.meta.url))

const commonConfig = {
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'esm',
  external: ['better-sqlite3'],
  alias: {
    '@kywoo/shared': resolve(__dirname, '../shared/src/index.ts'),
  },
  sourcemap: true,
  minify: false,
  banner: {
    js: `
import { createRequire as __createRequire } from 'module';
const require = __createRequire(import.meta.url);
`,
  },
}

// Build main server bundle
const serverOutfile = resolve(__dirname, 'dist/server-bundle.mjs')
await build({
  ...commonConfig,
  entryPoints: [resolve(__dirname, 'src/index.ts')],
  outfile: serverOutfile,
})

// Post-process: replace ESM import of better-sqlite3 with CJS require().
let code = readFileSync(serverOutfile, 'utf-8')
code = code.replace(
  /^import\s+(\w+)\s+from\s*"better-sqlite3"\s*;?\s*$/m,
  'const $1 = require("better-sqlite3");'
)
writeFileSync(serverOutfile, code)
console.log('✅ Server bundle built: dist/server-bundle.mjs')

// Build MCP server bundle
const mcpOutfile = resolve(__dirname, 'dist/mcp.mjs')
await build({
  ...commonConfig,
  entryPoints: [resolve(__dirname, 'src/mcp.ts')],
  outfile: mcpOutfile,
})

let mcpCode = readFileSync(mcpOutfile, 'utf-8')
mcpCode = mcpCode.replace(
  /^import\s+(\w+)\s+from\s*"better-sqlite3"\s*;?\s*$/m,
  'const $1 = require("better-sqlite3");'
)
writeFileSync(mcpOutfile, mcpCode)
console.log('✅ MCP server bundle built: dist/mcp.mjs')
