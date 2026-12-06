// The dashboard's Chats tab data (telegram/browse.ts, telegram/shrink.ts), as the pane channel serves it:
// pages of chats with a filter, a chat's messages, search, and small pictures.

import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { Long, Photo, tl } from '@mtcute/core'
import jpeg from 'jpeg-js'

import { chatBrowser, dayLabel, mediaLabel } from '../src/telegram/browse.ts'
import { shrinkJpeg } from '../src/telegram/shrink.ts'
import { paneRequest } from '../src/tools/auth.ts'
import type { ToolContext } from '../src/tools/registry.ts'

// Today at 18:30: the server dates messages against the real today.
const NOW = new Date(new Date().setHours(18, 30, 0, 0))
const YESTERDAY_9 = new Date(new Date(NOW).setDate(NOW.getDate() - 1))
YESTERDAY_9.setHours(9, 0, 0, 0)

/** A JPEG of the given size, one colour. */
function jpegOf(width: number, height: number): Uint8Array {
  const data = new Uint8Array(width * height * 4).fill(200)
  return jpeg.encode({ data, width, height }, 90).data
}

type Kind = 'user' | 'bot' | 'group' | 'channel'

function peer(id: number, title: string, kind: Kind, opts: { username?: string; photo?: boolean } = {}) {
  const base = { id, displayName: title, username: opts.username ?? null, inputPeer: { _: 'inputPeerEmpty' }, photo: opts.photo ? { small: { obj: { photoId: Long.fromNumber(id) } }, raw: {} } : null }
  return kind === 'user' || kind === 'bot' ? { ...base, type: 'user', isBot: kind === 'bot' } : { ...base, type: 'chat', chatType: kind === 'channel' ? 'channel' : 'supergroup' }
}

function dialog(p: ReturnType<typeof peer>, unread = 0, opts: { muted?: boolean } = {}) {
  return {
    peer: p,
    unreadCount: unread,
    unreadMentionsCount: 0,
    isMuted: opts.muted ?? false,
    isManuallyUnread: false,
    isPinned: false,
    lastMessage: { id: 1, text: 'hello', media: null, action: null, isOutgoing: false, sender: { displayName: 'Bob' }, date: NOW },
  }
}

/** A message as getHistory yields it, as far as the pane reads it. */
function message(
  id: number,
  chat: ReturnType<typeof peer>,
  opts: { text?: string; from?: string; outgoing?: boolean; date?: Date; media?: unknown; action?: string; reactions?: { emoji: unknown; count: number; order: number | null }[] } = {},
) {
  return {
    id,
    chat,
    date: opts.date ?? NOW,
    isOutgoing: opts.outgoing ?? false,
    sender: { displayName: opts.from ?? 'Alice' },
    text: opts.text ?? '',
    media: opts.media ?? null,
    action: opts.action ? { type: opts.action } : null,
    reactions: opts.reactions ? { reactions: opts.reactions } : null,
  }
}

/** A real mtcute Photo with one 320 px size, so the browser finds its thumbnail. */
function photo(): Photo {
  return new Photo({
    _: 'photo',
    id: Long.fromNumber(77),
    accessHash: Long.fromNumber(1),
    fileReference: new Uint8Array(1),
    date: 0,
    dcId: 2,
    sizes: [{ _: 'photoSize', type: 'm', w: 320, h: 240, size: 20_000 }],
  } as tl.RawPhoto)
}

function fakeTelegram(dialogs: ReturnType<typeof dialog>[], history: ReturnType<typeof message>[] = []) {
  const calls = { iterDialogs: [] as Record<string, any>[], getHistory: [] as unknown[], resolve: [] as unknown[], downloads: 0, search: [] as unknown[], folders: 0 }
  let failDownload: Error | null = null
  let downloadGate: Promise<void> = Promise.resolve()
  const client = {
    iterDialogs: async function* (params: Record<string, any>) {
      calls.iterDialogs.push(params)
      yield* dialogs
    },
    resolvePeer: async (ref: unknown) => (calls.resolve.push(ref), { _: 'inputPeerUser', userId: 5, accessHash: Long.ZERO }),
    getPeer: async () => peer(5, 'Test User', 'user'),
    getHistory: async (input: unknown, params: { offset?: { id: number } }) => {
      calls.getHistory.push(params)
      const before = params.offset?.id ?? Infinity
      const page = history.filter((m) => m.id < before).sort((a, b) => b.id - a.id).slice(0, 30)
      return Object.assign(page, { next: page.length === 30 ? { id: page.at(-1)!.id } : undefined })
    },
    call: async (req: { q: string }) => {
      calls.search.push(req.q)
      return {
        _: 'contacts.found',
        myResults: [{ _: 'peerUser', userId: 1 }],
        results: [{ _: 'peerChannel', channelId: 2 }],
        users: [{ _: 'user', id: 1, firstName: 'Alice', username: 'alice', accessHash: Long.ZERO }],
        chats: [{ _: 'channel', id: 2, title: 'Invoices', broadcast: true, accessHash: Long.ZERO, date: 0, photo: { _: 'chatPhotoEmpty' } }],
      }
    },
    searchGlobal: async () => [message(9, peer(-1002, 'News', 'channel', { username: 'news' }), { text: 'the invoice is attached' })],
    getFolders: async () => {
      calls.folders++
      return {
        filters: [
          { _: 'dialogFilterDefault' },
          { _: 'dialogFilter', id: 2, title: { text: 'Work' }, emoticon: '💼', includePeers: [], pinnedPeers: [], excludePeers: [] },
          { _: 'dialogFilterChatlist', id: 3, title: { text: 'Friends' }, includePeers: [], pinnedPeers: [] },
        ],
      }
    },
    downloadAsIterable: async function* () {
      await downloadGate
      calls.downloads++
      if (failDownload) throw failDownload
      yield jpegOf(160, 160)
    },
  }
  const tg = { hasSession: () => true, self: async () => ({ userId: 1 }), authorized: async () => client }
  return {
    ctx: { tg } as unknown as ToolContext,
    calls,
    failWith: (e: Error | null) => (failDownload = e),
    gate: (p: Promise<void>) => (downloadGate = p),
  }
}

const json = async (ctx: ToolContext, path: string, body: Record<string, unknown>) => {
  const res = await paneRequest(ctx, path, body)
  assert.equal(res?.isError, false, res?.text)
  return JSON.parse(res!.text) as Record<string, any>
}

describe('chats tab', () => {
  it('lists chats with a filter, muted ones marked, and pages with a cursor', async () => {
    const dialogs = [
      dialog(peer(1, 'Alice', 'user', { photo: true }), 2),
      dialog(peer(-10, 'Team', 'group'), 0, { muted: true }),
      dialog(peer(-20, 'News', 'channel')),
      dialog(peer(3, 'Helper', 'bot')),
    ]
    const { ctx } = fakeTelegram(dialogs)
    const all = await json(ctx, '/chats', {})
    assert.deepEqual(
      all.chats.map((c: { id: number; type: string; muted?: true; photo?: true }) => [c.id, c.type, c.muted, c.photo]),
      [
        [1, 'user', undefined, true],
        [-10, 'group', true, undefined],
        [-20, 'channel', undefined, undefined],
        [3, 'bot', undefined, undefined],
      ],
    )
    assert.equal(all.next_cursor, undefined, 'the list ended')

    const pick = async (filter: string) => (await json(ctx, '/chats', { filter })).chats.map((c: { id: number }) => c.id)
    assert.deepEqual(await pick('personal'), [1])
    assert.deepEqual(await pick('groups'), [-10])
    assert.deepEqual(await pick('channels'), [-20])
    assert.deepEqual(await pick('unread'), [1])
  })

  it("lists the person's folders, a folder's chats and the archive, and says when a folder is gone", async () => {
    const { ctx, calls } = fakeTelegram([dialog(peer(1, 'Alice', 'user'))])
    assert.deepEqual((await json(ctx, '/folders', {})).folders, [
      { id: 2, title: 'Work', emoji: '💼' },
      { id: 3, title: 'Friends' },
    ])
    await json(ctx, '/chats', { filter: 'folder:2' })
    assert.equal(calls.iterDialogs.at(-1)!.folder.id, 2, 'the folder object itself: no second folder request')
    await json(ctx, '/chats', { filter: 'archive' })
    assert.equal(calls.iterDialogs.at(-1)!.archived, 'only')
    assert.equal(calls.iterDialogs.at(-1)!.folder, undefined)
    assert.equal(calls.folders, 1, 'folders are kept a minute')
    const gone = await paneRequest(ctx, '/chats', { filter: 'folder:9' })
    assert.match(gone!.text, /That folder is gone/)
    assert.equal((await json(ctx, '/chats', { filter: 'folder:x' })).chats.length, 1, 'anything else is All')
    assert.equal(calls.iterDialogs.at(-1)!.archived, 'exclude')
  })

  it("shows a message's reactions with counts, the person's own marked, a custom emoji as ✦", async () => {
    const chat = peer(-10, 'Team', 'group')
    const reactions = [
      { emoji: '👍', count: 2, order: 1 },
      { emoji: Long.fromNumber(5), count: 1, order: null },
      { emoji: '🔥', count: 0, order: null },
    ]
    const { ctx } = fakeTelegram([], [message(1, chat, { text: 'ship it', reactions }), message(2, chat, { text: 'no reactions' })])
    const page = await json(ctx, '/history', { chat: -10 })
    assert.deepEqual(page.messages[0].reactions, [
      { emoji: '👍', count: 2, mine: true },
      { emoji: '✦', count: 1 },
    ])
    assert.equal(page.messages[1].reactions, undefined)
  })

  it('gives a cursor when a page is full, and scans at most 300 chats for a rare filter', async () => {
    const many = Array.from({ length: 400 }, (_, i) => dialog(peer(1000 + i, `Chat ${i}`, 'user')))
    const { ctx } = fakeTelegram(many)
    const page = await json(ctx, '/chats', { filter: 'all' })
    assert.equal(page.chats.length, 20)
    assert.equal(typeof page.next_cursor, 'string')
    const rare = await json(ctx, '/chats', { filter: 'channels' })
    assert.deepEqual(rare.chats, [])
    assert.equal(typeof rare.next_cursor, 'string', 'more may follow beyond the scan')
  })

  it("reads a chat's messages oldest first, with days, senders and what they hold, and pages back", async () => {
    const chat = peer(-10, 'Team', 'group', { photo: true })
    const history = [
      message(1, chat, { text: 'yesterday', date: YESTERDAY_9 }),
      message(2, chat, { text: 'hi', outgoing: true }),
      message(3, chat, { media: photo(), text: 'look' }),
      message(4, chat, { action: 'user_joined' }),
      ...Array.from({ length: 40 }, (_, i) => message(100 + i, chat, { text: `m${i}` })),
    ]
    const { ctx, calls } = fakeTelegram([], history)
    const page = await json(ctx, '/history', { chat: -10 })
    assert.deepEqual(page.chat, { id: -10, title: 'Team', type: 'group', photo: true })
    assert.equal(page.messages.length, 30)
    assert.equal(page.messages.at(-1).id, 139, 'newest last')
    assert.equal(page.older, 110)

    const older = await json(ctx, '/history', { chat: -10, before: page.older })
    assert.deepEqual(calls.getHistory.at(-1), { limit: 30, offset: { id: 110, date: 0 } })
    const byId = Object.fromEntries(older.messages.map((m: { id: number }) => [m.id, m]))
    assert.deepEqual(byId[1], { id: 1, time: '09:00', day: 'Yesterday', from: 'Alice', text: 'yesterday' })
    assert.deepEqual(byId[2], { id: 2, time: '18:30', day: 'Today', outgoing: true, from: 'You', text: 'hi' })
    assert.deepEqual(byId[3], { id: 3, time: '18:30', day: 'Today', from: 'Alice', text: 'look', media: 'Photo', photo: true })
    assert.equal(byId[4].service, 'User joined')
  })

  it('opens Saved Messages as "me", a chat Claude named by @username, and refuses anything else', async () => {
    const { ctx, calls } = fakeTelegram([], [])
    const page = await json(ctx, '/history', { chat: 'me' })
    assert.deepEqual(calls.resolve, ['me'])
    assert.equal(page.chat.id, 5)
    await json(ctx, '/history', { chat: '@alice' })
    assert.deepEqual(calls.resolve, ['me', 'alice'])
    assert.equal((await paneRequest(ctx, '/history', { chat: { id: 1 } }))?.isError, true)
    assert.equal((await paneRequest(ctx, '/history', { chat: 1, before: -3 }))?.isError, true)
  })

  it('searches chats by name, the joined ones first and public ones marked, and messages across chats', async () => {
    const { ctx, calls } = fakeTelegram([])
    const found = await json(ctx, '/search', { query: ' invoice ' })
    assert.deepEqual(calls.search, ['invoice'])
    assert.deepEqual(
      found.chats.map((c: { title: string; type: string; public?: true }) => [c.title, c.type, c.public]),
      [
        ['Alice', 'user', undefined],
        ['Invoices', 'channel', true],
      ],
    )
    assert.equal(found.messages[0].text, 'the invoice is attached')
    assert.equal(found.messages[0].chat.username, 'news')
    assert.equal((await paneRequest(ctx, '/search', { query: '  ' }))?.isError, true)
  })

  it('fetches a listed chat photo once, small, at most two at a time, and none for a chat without one', async () => {
    const { ctx, calls, gate } = fakeTelegram([dialog(peer(1, 'Alice', 'user', { photo: true })), dialog(peer(2, 'Bob', 'user', { photo: true })), dialog(peer(4, 'Carol', 'user', { photo: true })), dialog(peer(3, 'Dan', 'user'))])
    await json(ctx, '/chats', {})
    let open!: () => void
    gate(new Promise<void>((r) => (open = r)))
    const three = [1, 2, 4].map((chat) => paneRequest(ctx, '/picture', { chat }))
    await new Promise((r) => setTimeout(r, 10))
    open()
    const pictures = (await Promise.all(three)).map((r) => JSON.parse(r!.text) as { mime: string; data: string })
    assert.equal(calls.downloads, 3)
    const img = jpeg.decode(Buffer.from(pictures[0]!.data, 'base64'), { useTArray: true })
    assert.deepEqual([img.width, img.height], [64, 64])

    await json(ctx, '/picture', { chat: 1 })
    assert.equal(calls.downloads, 3, 'cached')
    assert.deepEqual(await json(ctx, '/picture', { chat: 3 }), { none: true })
    assert.deepEqual(await json(ctx, '/picture', { chat: 99 }), { none: true })
  })

  it("forgets one account's message photos after a new login, whose message ids are its own", async () => {
    const chat = peer(-10, 'Team', 'group')
    const { ctx, calls } = fakeTelegram([], [message(3, chat, { media: photo(), text: 'look' })])
    await json(ctx, '/history', { chat: -10 })
    assert.ok((await json(ctx, '/picture', { chat: -10, message: 3 })).data)
    assert.equal(calls.downloads, 1)

    // A login opens a new client: message 3 there is another message, not listed yet.
    const tg = ctx.tg as unknown as { authorized: () => Promise<object> }
    const client = await tg.authorized()
    tg.authorized = async () => ({ ...client })
    assert.deepEqual(await json(ctx, '/picture', { chat: -10, message: 3 }), { none: true })
    assert.equal(calls.downloads, 1)
  })

  it('stops fetching pictures while Telegram asks to wait', async () => {
    const { ctx, calls, failWith } = fakeTelegram([dialog(peer(1, 'Alice', 'user', { photo: true })), dialog(peer(2, 'Bob', 'user', { photo: true }))])
    await json(ctx, '/chats', {})
    failWith(tl.RpcError.fromTl({ _: 'rpc_error', errorCode: 420, errorMessage: 'FLOOD_WAIT_30' }))
    assert.equal((await paneRequest(ctx, '/picture', { chat: 1 }))?.isError, true)
    failWith(null)
    const res = await paneRequest(ctx, '/picture', { chat: 2 })
    assert.match(res!.text, /wait 30 s/)
    assert.equal(calls.downloads, 1)
  })

  it('names what a message holds, and the day it was sent', () => {
    assert.equal(mediaLabel({ type: 'document', fileName: 'report.pdf' } as never), 'File: report.pdf')
    assert.equal(mediaLabel({ type: 'video', isRound: true } as never), 'Video message')
    assert.equal(mediaLabel({ type: 'voice' } as never), 'Voice message')
    assert.equal(mediaLabel({ type: 'sticker', emoji: '👍' } as never), 'Sticker 👍')
    const at = new Date(2026, 9, 31, 18, 30)
    assert.equal(dayLabel(new Date(2026, 9, 31, 1), at), 'Today')
    assert.equal(dayLabel(new Date(2026, 9, 27), at), 'Tue 27 Oct')
    assert.equal(dayLabel(new Date(2025, 0, 3), at), 'Fri 3 Jan 2025')
  })

  it('shrinks a photo to fit a box, cropping a chat photo square', () => {
    const square = jpeg.decode(shrinkJpeg(jpegOf(160, 120), 64, true), { useTArray: true })
    assert.deepEqual([square.width, square.height], [64, 64])
    const fit = jpeg.decode(shrinkJpeg(jpegOf(1280, 720), 240), { useTArray: true })
    assert.deepEqual([fit.width, fit.height], [240, 135])
    assert.ok(shrinkJpeg(jpegOf(160, 160), 64, true).length < 4000)
  })

  it('keeps one browser per Telegram service', () => {
    const tg = {}
    assert.equal(chatBrowser(tg), chatBrowser(tg))
  })
})
