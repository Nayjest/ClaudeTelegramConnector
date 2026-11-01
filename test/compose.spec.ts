// The dashboard's composer (telegram/compose.ts): the person's own sends over the pane channel, held to
// exactly what send_message is held to.

import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { paneRequest } from '../src/tools/auth.ts'
import type { ToolContext } from '../src/tools/registry.ts'

function fake(opts: { level?: string; allowed?: string[]; limit?: number } = {}) {
  const sent: { chat: unknown; text: string; params: unknown }[] = []
  let sends = 0
  const client = {
    // Input peers as mtcute resolves them: a basic group -10, users by id.
    resolvePeer: async (ref: unknown) =>
      ref === 'friends' || ref === -10 ? { _: 'inputPeerChat', chatId: 10 } : { _: 'inputPeerUser', userId: typeof ref === 'number' ? ref : 5, accessHash: 0 },
    storage: { peers: { getCompleteById: async () => null }, self: { fetch: async () => ({ userId: 5 }) } },
    getPeer: async (input: { chatId?: number; userId?: number }) => ({ id: input.chatId ? -input.chatId : (input.userId ?? 5), displayName: 'X' }),
    sendText: async (chat: unknown, text: string, params: unknown) => {
      sent.push({ chat, text, params })
      return {
        id: 100 + sent.length,
        chat: { id: typeof chat === 'number' ? chat : 5, type: 'user' },
        date: new Date(),
        isOutgoing: true,
        sender: { displayName: 'Me', type: 'user', id: 5 },
        text,
        media: null,
        action: null,
      }
    },
  }
  const tg = {
    hasSession: () => true,
    self: async () => ({ userId: 5 }),
    authorized: async () => client,
    checkSendRate: () => {
      if (++sends > (opts.limit ?? 20)) throw new Error('Send limit reached (1 a minute, sends_per_minute). Try again in 60 s.')
    },
  }
  const config = { accessLevel: opts.level ?? 'read-write', allowedChats: opts.allowed ?? [] }
  return { ctx: { tg, config } as unknown as ToolContext, sent }
}

const send = (ctx: ToolContext, body: Record<string, unknown>) => paneRequest(ctx, '/send', body)

describe('composer', () => {
  it('sends the text as typed, as a reply where asked, and returns it for the chat view', async () => {
    const { ctx, sent } = fake()
    const res = await send(ctx, { chat: -10, text: '  On my way *now*  ', reply_to: 7 })
    assert.equal(res?.isError, false, res?.text)
    assert.deepEqual(sent, [{ chat: -10, text: 'On my way *now*', params: { replyTo: 7 } }])
    const answer = JSON.parse(res!.text) as { sent: boolean; message: { text: string; outgoing: true; from: string } }
    assert.equal(answer.message.text, 'On my way *now*')
    assert.equal(answer.message.from, 'You')

    await send(ctx, { chat: 'me', text: 'note' })
    assert.equal(sent[1]!.chat, 'me')
  })

  it('refuses below read-write, outside allowed_chats, past the send limit, and past 4096 characters', async () => {
    const readOnly = fake({ level: 'read-only' })
    assert.match((await send(readOnly.ctx, { chat: 1, text: 'hi' }))!.text, /needs the read-write or full access level/)
    assert.equal(readOnly.sent.length, 0)

    const limited = fake({ allowed: ['@friends'] })
    assert.equal((await send(limited.ctx, { chat: -10, text: 'hi' }))?.isError, false)
    assert.match((await send(limited.ctx, { chat: 42, text: 'hi' }))!.text, /isn't in allowed_chats/)

    const busy = fake({ limit: 1 })
    await send(busy.ctx, { chat: 1, text: 'one' })
    assert.match((await send(busy.ctx, { chat: 1, text: 'two' }))!.text, /Send limit reached/)
    assert.equal(busy.sent.length, 1)

    const long = fake()
    assert.match((await send(long.ctx, { chat: 1, text: 'x'.repeat(4097) }))!.text, /at most 4096 characters/)
    assert.match((await send(long.ctx, { chat: 1, text: '   ' }))!.text, /Type a message first/)
    assert.match((await send(long.ctx, { chat: '@alice', text: 'hi' }))!.text, /numeric chat id/)
    assert.equal(long.sent.length, 0)
  })
})
