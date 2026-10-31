// Saves the server's tools/list response as evals/mocks/telegram/_tools.json, so the
// eval suite's mocked tools carry the real descriptions and input schemas.
// Run after changing tools, and after `npm run build`:
//
//   node scripts/save-tools-list.ts

import { writeFileSync } from 'node:fs'

import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

const OUT = 'evals/mocks/telegram/_tools.json'

const transport = new StdioClientTransport({
  command: process.execPath,
  args: ['dist/server.mjs'],
  // Every tool, whatever the local settings.json says.
  env: { ...process.env, TG_ACCESS_LEVEL: 'full', TG_ALLOWED_CHATS: '', NODE_NO_WARNINGS: '1' } as Record<string, string>,
})
const client = new Client({ name: 'save-tools-list', version: '1' })
await client.connect(transport)
const result = await client.listTools()
await client.close()

writeFileSync(OUT, JSON.stringify(result, null, 2) + '\n')
console.log(`Saved ${result.tools.length} tools to ${OUT}.`)
