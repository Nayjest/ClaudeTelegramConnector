// Result shapes and request counts of the read tools, on canned chats (test/fixtures.ts),
// and the tools/list the server answers.

import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { tl } from '@mtcute/core'
import { z } from 'zod'

import type { Config } from '../src/config.ts'
import { decodeCursor } from '../src/cursor.ts'
import { TelegramService } from '../src/telegram/client.ts'
import { authTools } from '../src/tools/auth.ts'
import { fullTools } from '../src/tools/full.ts'
import { readTools } from '../src/tools/read.ts'
import { applyAccessLevel, explainError, peerId, registerTools } from '../src/tools/registry.ts'
import type { ToolContext, ToolDef } from '../src/tools/registry.ts'
import { writeTools } from '../src/tools/write.ts'
import { fakeClient, makeFixtures, SELF_ID } from './fixtures.ts'

type Json = Record<string, any>

function setup(maxTextLength = 2000) {
  const fixtures = makeFixtures()
  const client = fakeClient(fixtures)
  const ctx = { tg: { authorized: async () => client }, config: { maxTextLength } as Config } as unknown as ToolContext
  const run = async (name: string, input: Record<string, unknown>): Promise<Json> => {
    const def = readTools.find((t) => t.name === name) as ToolDef<z.ZodRawShape>
    return JSON.parse(JSON.stringify(await def.run(ctx, z.object(def.input).parse(input))))
  }
  return { fixtures, client, run }
}

describe('get_history', () => {
  it('names each sender once in peers, and makes one request for a chat seen before', async () => {
    const { fixtures, client, run } = setup()
    const res = await run('get_history', { chat: String(fixtures.group.id), limit: 30 })
    assert.equal(res.messages.length, 30)
    assert.deepEqual(client.calls, { getHistory: 1 })
    assert.equal(res.chat.name, 'Project X')
    for (const m of res.messages) {
      assert.equal(typeof m.from, 'number')
      assert.ok(res.peers[m.from]?.name, `peers names ${m.from}`)
      assert.match(m.date, /^\d{4}-\d\d-\d\dT\d\d:\d\dZ$/)
    }
    // Each sender appears once however many messages it sent.
    assert.ok(Object.keys(res.peers).length <= 12)
  })

  it('leaves out what is empty or a default, and media details Claude has no use for', async () => {
    const { fixtures, run } = setup()
    const res = await run('get_history', { chat: String(fixtures.group.id), limit: 100 })
    const text = JSON.stringify(res)
    assert.doesNotMatch(text, /null|false|"width"|\.000Z/)
    const photo = res.messages.find((m: Json) => m.media === 'photo')
    assert.ok(photo, 'a photo is just its kind')
    const doc = res.messages.find((m: Json) => m.media?.type === 'document')
    assert.ok(doc.media.file_name && doc.media.file_size && !doc.media.mime_type)
    const reacted = res.messages.find((m: Json) => m.reactions)
    assert.equal(typeof Object.values(reacted.reactions)[0], 'number')
  })

  it('reads the messages before max_id, also far back in the chat', async () => {
    const { fixtures, run } = setup()
    const all = await run('get_history', { chat: String(fixtures.group.id), limit: 100 })
    const old = all.messages[60].id
    const res = await run('get_history', { chat: String(fixtures.group.id), max_id: old + 1, limit: 3 })
    assert.deepEqual(
      res.messages.map((m: Json) => m.id),
      all.messages.slice(60, 63).map((m: Json) => m.id),
    )
  })

  it("gives a channel's posts no sender: they come from the channel", async () => {
    const { fixtures, run } = setup()
    const res = await run('get_history', { chat: String(fixtures.channel.id), limit: 10 })
    assert.ok(res.messages.every((m: Json) => m.from === undefined && m.views > 0))
    assert.equal(res.peers, undefined)
  })

  it('cuts long texts at max_text_length and says so; get_messages returns them whole', async () => {
    const { fixtures, run } = setup(100)
    const res = await run('get_history', { chat: String(fixtures.group.id), limit: 100 })
    const cut = res.messages.find((m: Json) => m.truncated)
    assert.ok(cut.text.length <= 101 && cut.text.endsWith('…'))
    const whole = await run('get_messages', { chat: String(fixtures.group.id), message_ids: [cut.id] })
    assert.ok(whole.messages[0].text.length > 100)
    assert.equal(whole.messages[0].truncated, undefined)
  })
})

describe('search_messages across chats', () => {
  it('names each chat once in peers too', async () => {
    const { run } = setup()
    const res = await run('search_messages', { query: 'invoice', limit: 20 })
    assert.equal(res.total, 57)
    for (const m of res.messages) assert.ok(res.peers[m.chat]?.name, `peers names chat ${m.chat}`)
  })
})

describe('list_dialogs', () => {
  it("names the last message's sender only where it isn't the chat itself or the user", async () => {
    const { fixtures, run } = setup()
    const res = await run('list_dialogs', { limit: 50 })
    const anna = res.chats.find((c: Json) => c.id === 101)
    assert.equal(anna.last_message.from, undefined)
    const channel = res.chats.find((c: Json) => c.id === fixtures.channel.id)
    assert.equal(channel.last_message.from, undefined)
    const group = res.chats.find((c: Json) => c.id === fixtures.group.id)
    assert.ok(group.last_message.from || group.last_message.outgoing)
    assert.ok(res.chats.every((c: Json) => !c.last_message || c.last_message.text.length <= 101))
  })

  it('pages with a short cursor of date, message id and chat id', async () => {
    const { run } = setup()
    const res = await run('list_dialogs', { limit: 10 })
    assert.equal(res.chats.length, 10)
    assert.ok(res.next_cursor.length < 60, res.next_cursor)
    const [date, id, chat] = decodeCursor<[number, number, number]>(res.next_cursor)!
    assert.ok(date > 1e9 && id > 0 && chat !== 0)
  })
})

describe('get_chat', () => {
  it('asks Telegram once: the full info, without a getPeer first', async () => {
    const { fixtures, client, run } = setup()
    const group = await run('get_chat', { chat: String(fixtures.group.id) })
    assert.equal(group.members, 12)
    const user = await run('get_chat', { chat: '@anna_p' })
    assert.equal(user.bio, 'Product designer. Coffee first.')
    assert.deepEqual(client.calls, { getFullChat: 1, getFullUser: 1 })
  })
})

describe('chats by reference', () => {
  it('resolves "me" (Saved Messages) without a request, also for an empty history', async () => {
    const { client, run } = setup()
    assert.equal(await peerId(client as never, 'me'), SELF_ID)
    const res = await run('get_history', { chat: 'me' })
    assert.equal(res.chat.id, SELF_ID)
    assert.deepEqual(res.messages, [])
    assert.deepEqual(client.calls, { getHistory: 1 })
  })

  it('checks allowed_chats from the cache, "me" included', async () => {
    const fixtures = makeFixtures()
    const client = fakeClient(fixtures)
    const server = new McpServer({ name: 't', version: '1' })
    const ctx = { tg: { authorized: async () => client }, config: { accessLevel: 'full', allowedChats: ['me', '@anna_p'] }, server } as unknown as ToolContext
    registerTools(ctx, writeTools)
    const [a, b] = InMemoryTransport.createLinkedPair()
    await server.connect(a)
    const mcp = new Client({ name: 't', version: '1' })
    await mcp.connect(b)
    const draft = async (chat: string) => mcp.callTool({ name: 'set_draft', arguments: { chat, text: 'hi' } })
    assert.equal((await draft('me')).isError, undefined)
    assert.equal((await draft('@anna_p')).isError, undefined)
    const refused = await draft('@alexkim')
    assert.equal(refused.isError, true)
    assert.match(JSON.stringify(refused.content), /Alex Kim.*isn.t in allowed_chats/)
    assert.equal(client.calls.saveDraft, 2)
    assert.equal(client.calls.getPeer, undefined)
    await mcp.close()
  })
})

describe('errors', () => {
  it('words a long flood wait as a wait, not a failure to retry', () => {
    const msg = explainError(tl.RpcError.fromTl({ _: 'rpc_error', errorCode: 420, errorMessage: 'FLOOD_WAIT_1800' }))
    assert.match(msg, /wait 30 min/)
    assert.match(msg, /Don't retry/)
    assert.match(explainError(tl.RpcError.fromTl({ _: 'rpc_error', errorCode: 420, errorMessage: 'SLOWMODE_WAIT_45' })), /slow mode.*45 s/)
  })

  it('says when Telegram Premium is needed (a reaction in Saved Messages)', () => {
    const msg = explainError(tl.RpcError.fromTl({ _: 'rpc_error', errorCode: 400, errorMessage: 'PREMIUM_ACCOUNT_REQUIRED' }))
    assert.match(msg, /needs Telegram Premium/)
  })
})

describe('the account (status, the pane)', () => {
  it('is asked of Telegram once, then reused', async () => {
    const fixtures = makeFixtures()
    const client = fakeClient(fixtures)
    const tg = new (class extends TelegramService {
      override async authorized() {
        return client as never
      }
    })({} as Config)
    assert.equal((await tg.me()).id, SELF_ID)
    await tg.me()
    assert.equal(client.calls.getMe, 1)
  })
})

describe('tools/list', () => {
  async function listed(level: 'read-only' | 'full') {
    const server = new McpServer({ name: 't', version: '1' })
    const ctx = { tg: {}, config: { accessLevel: level, allowedChats: [] }, server } as unknown as ToolContext
    registerTools(ctx, [...authTools, ...readTools, ...writeTools, ...fullTools])
    const [a, b] = InMemoryTransport.createLinkedPair()
    await server.connect(a)
    const client = new Client({ name: 't', version: '1' })
    await client.connect(b)
    return { ctx, client, list: async () => (await client.listTools()).tools }
  }

  it('carries no schema URL, safe-integer bounds, repeated title or execution field', async () => {
    const { client, list } = await listed('full')
    const tools = await list()
    assert.equal(tools.length, authTools.length + readTools.length + writeTools.length + fullTools.length)
    const text = JSON.stringify(tools)
    assert.doesNotMatch(text, /\$schema|9007199254740991|"execution"/)
    for (const t of tools) assert.equal((t.annotations as Json).title, undefined, t.name)
    const send = tools.find((t) => t.name === 'send_message')!
    assert.deepEqual(send.inputSchema.required, ['chat', 'text'])
    await client.close()
  })

  it('follows the access level when it changes', async () => {
    const { ctx, client, list } = await listed('read-only')
    assert.ok(!(await list()).some((t) => t.name === 'send_message'))
    ctx.config.accessLevel = 'full'
    applyAccessLevel(ctx)
    assert.ok((await list()).some((t) => t.name === 'send_message'))
    await client.close()
  })
})
