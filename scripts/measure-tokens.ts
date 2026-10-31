// Measures what this plugin costs Claude in context: the tools/list payload, the server
// instructions, the skills' descriptions and typical tool results (from canned chats in
// test/fixtures.ts, no Telegram account needed). Tokens are estimated as characters / 4.
//
//   node scripts/measure-tokens.ts                  # print the table
//   node scripts/measure-tokens.ts --save a.json    # also save the numbers
//   node scripts/measure-tokens.ts --compare a.json # show the change against saved numbers

import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { z } from 'zod'

import type { Config } from '../src/config.ts'
import { readTools } from '../src/tools/read.ts'
import type { ToolContext, ToolDef } from '../src/tools/registry.ts'
import { fakeClient, makeFixtures } from '../test/fixtures.ts'

const args = process.argv.slice(2)
const flag = (name: string) => {
  const i = args.indexOf(name)
  return i >= 0 ? args[i + 1] : undefined
}

const rows: [string, number][] = []
const add = (label: string, chars: number) => rows.push([label, chars])

// ---- tools/list and instructions, from the server as Claude sees it ----------------------------

const dataDir = mkdtempSync(join(tmpdir(), 'tg-measure-'))
const transport = new StdioClientTransport({
  command: process.execPath,
  args: ['src/server.ts'],
  env: {
    ...process.env,
    TG_ACCESS_LEVEL: 'full',
    TG_ALLOWED_CHATS: '',
    TG_DATA_DIR: dataDir,
    CLAUDE_CODE_HOST_SESSION_ID: '',
    NODE_NO_WARNINGS: '1',
  } as Record<string, string>,
  stderr: 'ignore',
})
const client = new Client({ name: 'measure-tokens', version: '1' })
await client.connect(transport)
const instructions = client.getInstructions() ?? ''
const { tools } = await client.listTools()
await client.close()
rmSync(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })

add('server instructions', instructions.length)
add(`tools/list (${tools.length} tools)`, JSON.stringify(tools).length)
// What the model is given of each tool: titles and annotations stay with the app.
add('  model-facing: names, descriptions, schemas', tools.reduce((n, t) => n + JSON.stringify({ name: t.name, description: t.description, input_schema: t.inputSchema }).length, 0))
add('  descriptions', tools.reduce((n, t) => n + (t.description ?? '').length, 0))
add('  input schemas', tools.reduce((n, t) => n + JSON.stringify(t.inputSchema).length, 0))
add('  titles and annotations', tools.reduce((n, t) => n + JSON.stringify({ title: t.title, annotations: t.annotations }).length, 0))
add('  names only (what a deferred tool costs)', tools.reduce((n, t) => n + t.name.length, 0))
const biggest = [...tools].sort((a, b) => JSON.stringify(b).length - JSON.stringify(a).length).slice(0, 5)
for (const t of biggest) add(`  largest: ${t.name}`, JSON.stringify(t).length)

// ---- skills' frontmatter descriptions (loaded into every session) ----------------------------

let skillsTotal = 0
for (const name of readdirSync('skills')) {
  const text = readFileSync(join('skills', name, 'SKILL.md'), 'utf8')
  const description = /^description:\s*(.*)$/m.exec(text)?.[1] ?? ''
  skillsTotal += description.length
  add(`skill ${name}: description`, description.length)
  add(`skill ${name}: SKILL.md (when used)`, text.length)
}
add('skill descriptions, all', skillsTotal)

// ---- typical results ---------------------------------------------------------------------------

const fixtures = makeFixtures()
const fake = fakeClient(fixtures)
const config = { maxTextLength: 2000, downloadDir: dataDir } as Config
const ctx = { tg: { authorized: async () => fake, me: async () => fixtures.self }, config } as unknown as ToolContext

async function result(name: string, input: Record<string, unknown>): Promise<number> {
  const def = readTools.find((t) => t.name === name) as ToolDef<z.ZodRawShape> | undefined
  if (!def) throw new Error(`No tool ${name}`)
  const out = await def.run(ctx, z.object(def.input).parse(input))
  return JSON.stringify(out).length
}

const GROUP = fixtures.group.id
const CHANNEL = fixtures.channel.id
add('list_dialogs, limit 50', await result('list_dialogs', { limit: 50 }))
add('list_dialogs, unread_only', await result('list_dialogs', { unread_only: true, limit: 50 }))
add('get_history group, default limit', await result('get_history', { chat: String(GROUP) }))
add('get_history group, limit 30', await result('get_history', { chat: String(GROUP), limit: 30 }))
add('get_history group, limit 100', await result('get_history', { chat: String(GROUP), limit: 100 }))
add('get_history channel, limit 30', await result('get_history', { chat: String(CHANNEL), limit: 30 }))
add('get_history private, limit 30', await result('get_history', { chat: '101', limit: 30 }))
add('search_messages, global, limit 20', await result('search_messages', { query: 'invoice', limit: 20 }))
add('search_messages, in group, limit 20', await result('search_messages', { query: 'spec', chat: String(GROUP), limit: 20 }))
add('get_chat group', await result('get_chat', { chat: String(GROUP) }))
add('get_chat user', await result('get_chat', { chat: '@anna_p' }))

// ---- report --------------------------------------------------------------------------------------

const before = flag('--compare') ? (JSON.parse(readFileSync(flag('--compare')!, 'utf8')) as Record<string, number>) : null
const tokens = (chars: number) => Math.round(chars / 4)
const width = Math.max(...rows.map(([l]) => l.length))
console.log(`${'what'.padEnd(width)}  ${'chars'.padStart(7)}  ${'~tokens'.padStart(7)}${before ? '   before  change' : ''}`)
for (const [label, chars] of rows) {
  const was = before?.[label]
  const change = was ? `${(((chars - was) / was) * 100).toFixed(0).padStart(5)}%` : ''
  console.log(`${label.padEnd(width)}  ${String(chars).padStart(7)}  ${String(tokens(chars)).padStart(7)}${before ? `  ${String(was === undefined ? '-' : tokens(was)).padStart(7)}  ${change}` : ''}`)
}
const save = flag('--save')
if (save) writeFileSync(save, JSON.stringify(Object.fromEntries(rows), null, 2) + '\n')
