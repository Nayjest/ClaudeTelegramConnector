// The dashboard's composer (telegram/compose.ts): the person's own sends over the pane channel, held to
// exactly what send_message is held to.

import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, it } from 'node:test'

import { MAX_FILE_BYTES, typedPath } from '../src/telegram/compose.ts'
import { paneRequest } from '../src/tools/auth.ts'
import { writeTools } from '../src/tools/write.ts'
import type { ToolContext } from '../src/tools/registry.ts'

function fake(opts: { level?: string; allowed?: string[]; limit?: number; dataDir?: string; reactionAnswer?: 'message' | 'none' } = {}) {
  const sent: { chat: unknown; text: string; params: unknown }[] = []
  const files: { chat: unknown; media: { file?: unknown }; params: unknown }[] = []
  const reactions: { chatId: unknown; message: number; emoji: unknown }[] = []
  const read: unknown[] = []
  let sends = 0
  const reacted = (emoji: unknown) => ({ reactions: { reactions: emoji ? [{ emoji, count: 3, order: 1 }] : [{ emoji: '👍', count: 2, order: null }] } })
  const client = {
    sendReaction: async (p: { chatId: unknown; message: number; emoji: unknown }) => {
      reactions.push(p)
      return opts.reactionAnswer === 'none' ? null : reacted(p.emoji)
    },
    getMessages: async (chat: unknown, ids: number[]) => (read.push([chat, ids]), [reacted('❤️')]),
    sendMedia: async (chat: unknown, media: { file?: unknown }, params: unknown) => {
      files.push({ chat, media, params })
      return { id: 300, chat: { id: typeof chat === 'number' ? chat : 5, type: 'user' }, date: new Date(), isOutgoing: true, sender: { displayName: 'Me', type: 'user', id: 5 }, text: '', media: { type: 'document', fileName: 'notes.txt' }, action: null }
    },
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
  const config = { accessLevel: opts.level ?? 'read-write', allowedChats: opts.allowed ?? [], dataDir: opts.dataDir ?? join(tmpdir(), 'no-such-data-dir') }
  return { ctx: { tg, config } as unknown as ToolContext, sent, files, reactions, read }
}

const dir = mkdtempSync(join(tmpdir(), 'tg-pane-file-'))
after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }))
const notes = join(dir, 'notes.txt')
writeFileSync(notes, 'hello')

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

describe('reactions from the pane', () => {
  it("sets and removes the person's reaction and answers the message's reactions", async () => {
    const { ctx, reactions } = fake()
    const set = await paneRequest(ctx, '/react', { chat: -10, message: 7, emoji: '🔥' })
    assert.equal(set?.isError, false, set?.text)
    assert.deepEqual(JSON.parse(set!.text), { reactions: [{ emoji: '🔥', count: 3, mine: true }] })
    const removed = await paneRequest(ctx, '/react', { chat: 'me', message: 7, emoji: null })
    assert.deepEqual(JSON.parse(removed!.text), { reactions: [{ emoji: '👍', count: 2 }] })
    assert.deepEqual(reactions, [
      { chatId: -10, message: 7, emoji: '🔥' },
      { chatId: 'me', message: 7, emoji: null },
    ])
  })

  it('reads the message back when Telegram answers with none', async () => {
    const { ctx, read } = fake({ reactionAnswer: 'none' })
    const res = await paneRequest(ctx, '/react', { chat: 1, message: 4, emoji: '❤️' })
    assert.deepEqual(JSON.parse(res!.text), { reactions: [{ emoji: '❤️', count: 3, mine: true }] })
    assert.deepEqual(read, [[1, [4]]])
  })

  it('refuses below read-write, outside allowed_chats, and anything that is not a reaction', async () => {
    const readOnly = fake({ level: 'read-only' })
    assert.match((await paneRequest(readOnly.ctx, '/react', { chat: 1, message: 1, emoji: '👍' }))!.text, /Reacting needs the read-write/)
    const limited = fake({ allowed: ['@friends'] })
    assert.match((await paneRequest(limited.ctx, '/react', { chat: 42, message: 1, emoji: '👍' }))!.text, /isn't in allowed_chats/)
    const odd = fake()
    assert.match((await paneRequest(odd.ctx, '/react', { chat: 1, message: 1, emoji: 'x'.repeat(17) }))!.text, /emoji must be/)
    assert.match((await paneRequest(odd.ctx, '/react', { chat: 1, message: 0, emoji: '👍' }))!.text, /message must be a message id/)
    assert.equal(readOnly.reactions.length + limited.reactions.length + odd.reactions.length, 0)
  })
})

describe('files from the pane', () => {
  it('checks a typed path, quotes and ~ allowed, and names the file, its size and kind', async () => {
    const { ctx, files } = fake()
    const res = await paneRequest(ctx, '/file', { path: `"${notes}"` })
    assert.equal(res?.isError, false, res?.text)
    assert.deepEqual(JSON.parse(res!.text), { path: notes, name: 'notes.txt', size: 5, kind: 'file' })
    assert.equal(files.length, 0, 'checking sends nothing')
    assert.equal(typedPath('~/x.jpg'), join(homedir(), 'x.jpg'))
    assert.throws(() => typedPath('docs/x.jpg'), /whole path/)
  })

  it('sends the confirmed file with a caption, as a reply', async () => {
    const { ctx, files } = fake()
    const res = await paneRequest(ctx, '/send_file', { chat: -10, path: notes, size: 5, caption: ' minutes ', reply_to: 3 })
    assert.equal(res?.isError, false, res?.text)
    assert.equal(files.length, 1)
    assert.equal(files[0]!.chat, -10)
    assert.equal(files[0]!.media.file, `file:${notes}`, 'mtcute reads a bare string as a file id')
    assert.deepEqual(files[0]!.params, { caption: 'minutes', replyTo: 3 })
    assert.equal(JSON.parse(res!.text).message.media, 'File: notes.txt')
  })

  it("hands mtcute a local file as file:<path>, for Claude's send_file too", async () => {
    const { ctx, files } = fake()
    const sendFile = writeTools.find((t) => t.name === 'send_file')!
    for (const send_as of ['auto', 'document', 'photo'] as const) await sendFile.run(ctx, { chat: '-10', path: notes, send_as } as never)
    assert.deepEqual(
      files.map((f) => f.media.file),
      [`file:${notes}`, `file:${notes}`, `file:${notes}`],
    )
  })

  it('refuses a file that changed, is missing, a folder, too big, in the data folder, or outside the rules', async () => {
    const f = fake({ dataDir: dir })
    const send = (body: Record<string, unknown>, ctx = f.ctx) => paneRequest(ctx, '/send_file', { chat: 1, ...body })
    const other = mkdtempSync(join(tmpdir(), 'tg-pane-other-'))
    after(() => rmSync(other, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }))
    const outside = join(other, 'a.txt')
    writeFileSync(outside, 'abc')
    const big = join(other, 'big.bin')
    writeFileSync(big, '')
    const { truncateSync } = await import('node:fs')
    truncateSync(big, MAX_FILE_BYTES + 1)
    mkdirSync(join(other, 'sub'))

    assert.match((await send({ path: outside, size: 4 }))!.text, /changed since you chose it/)
    assert.match((await send({ path: join(other, 'none.txt'), size: 1 }))!.text, /No file at/)
    assert.match((await send({ path: join(other, 'sub'), size: 0 }))!.text, /is a folder/)
    assert.match((await send({ path: big, size: MAX_FILE_BYTES + 1 }))!.text, /up to 50 MB/)
    assert.match((await send({ path: notes, size: 5 }))!.text, /data folder/)
    assert.match((await send({ path: outside, size: 3, caption: 'x'.repeat(1025) }))!.text, /at most 1024/)
    assert.match((await send({ path: outside, size: 3 }, fake({ level: 'read-only' }).ctx))!.text, /Sending needs the read-write/)
    const limited = fake({ allowed: ['@friends'] })
    assert.match((await paneRequest(limited.ctx, '/send_file', { chat: 42, path: outside, size: 3 }))!.text, /isn't in allowed_chats/)
    const busy = fake({ limit: 0 })
    assert.match((await paneRequest(busy.ctx, '/send_file', { chat: 1, path: outside, size: 3 }))!.text, /Send limit reached/)
    assert.equal(f.files.length + limited.files.length + busy.files.length, 0)
  })
})
