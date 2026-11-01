// The /telegram-dashboard pane's data (telegram/dashboard.ts and the unread chats summary.ts keeps), as
// the pane channel serves them.

import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { chatPreview, DASHBOARD_CHATS, markChatRead, whenLabel } from '../src/telegram/dashboard.ts'
import { unreadSummary, UnreadSummary } from '../src/telegram/summary.ts'
import { paneRequest } from '../src/tools/auth.ts'
import type { ToolContext } from '../src/tools/registry.ts'

const NOW = new Date(2026, 9, 31, 18, 30)

type Opts = {
  id?: number
  title?: string
  username?: string
  kind?: 'user' | 'bot' | 'group' | 'channel'
  mentions?: number
  muted?: boolean
  marked?: boolean
  pinned?: boolean
  last?: { text?: string; media?: string; outgoing?: boolean; from?: string; date?: Date }
}

/** A dialog as mtcute's iterDialogs yields it, as far as the dashboard reads it. */
function dialog(unreadCount: number, o: Opts = {}) {
  const kind = o.kind ?? 'user'
  const peer =
    kind === 'user' || kind === 'bot'
      ? { type: 'user', id: o.id ?? 1, displayName: o.title ?? 'Alice', username: o.username ?? null, isBot: kind === 'bot' }
      : { type: 'chat', id: o.id ?? -1001, displayName: o.title ?? 'Team', username: o.username ?? null, chatType: kind === 'channel' ? 'channel' : 'supergroup' }
  const l = o.last
  return {
    peer,
    unreadCount,
    unreadMentionsCount: o.mentions ?? 0,
    isMuted: o.muted ?? false,
    isManuallyUnread: o.marked ?? false,
    isPinned: o.pinned ?? false,
    lastMessage: l
      ? { text: l.text ?? '', media: l.media ? { type: l.media } : null, action: null, isOutgoing: l.outgoing ?? false, sender: { displayName: l.from ?? 'Bob' }, date: l.date ?? NOW }
      : null,
  }
}

function fakeTelegram(dialogs: ReturnType<typeof dialog>[]) {
  const calls = { iterDialogs: 0, read: [] as unknown[], unmarked: [] as unknown[] }
  const client = {
    getMe: async () => ({ username: 'tester', displayName: 'Test User' }),
    iterDialogs: async function* () {
      calls.iterDialogs++
      yield* dialogs
    },
    readHistory: async (chat: unknown, params: unknown) => void calls.read.push([chat, params]),
    resolvePeer: async (id: number) => ({ _: 'inputPeerUser', userId: id, accessHash: 0 }),
    call: async (req: unknown) => (calls.unmarked.push(req), true),
  }
  const tg = { hasSession: () => true, self: async () => ({ userId: 1 }), authorized: async () => client }
  return { tg: tg as never, calls }
}

describe('dashboard', () => {
  it('lists the first unread chats that are not muted, with mentions, in the chat list order', async () => {
    const dialogs = [
      dialog(3, { id: 10, title: 'Alice', username: 'alice', pinned: true, last: { text: 'see you\n at 5', date: NOW } }),
      dialog(0, { id: 11 }),
      dialog(50, { id: 12, muted: true }),
      dialog(7, { id: -100, kind: 'group', title: 'Team', mentions: 2, last: { text: 'ping', from: 'Bob', date: new Date(2026, 9, 29, 9) } }),
      dialog(0, { id: 13, title: 'Later', marked: true, last: { media: 'photo', outgoing: true, date: new Date(2026, 8, 3) } }),
    ]
    const { tg } = fakeTelegram(dialogs)
    const d = await new UnreadSummary(tg, () => NOW.getTime()).dashboard()
    assert.equal(d.unread_messages, 10)
    assert.equal(d.unread_chats, 3)
    assert.equal(d.unread_mentions, 2)
    assert.deepEqual(d.chats, [
      { id: 10, title: 'Alice', username: 'alice', type: 'user', unread: 3, pinned: true, last: { text: 'see you at 5', when: '18:30', at: NOW.getTime() } },
      { id: -100, title: 'Team', type: 'group', unread: 7, mentions: 2, last: { text: 'ping', when: 'Thu', from: 'Bob', at: new Date(2026, 9, 29, 9).getTime() } },
      { id: 13, title: 'Later', type: 'user', unread: 0, marked: true, last: { text: 'Photo', when: '3 Sep', from: 'You', at: new Date(2026, 8, 3).getTime() } },
    ])
  })

  it(`lists at most ${DASHBOARD_CHATS} chats but counts them all`, async () => {
    const { tg } = fakeTelegram(Array.from({ length: 20 }, (_, i) => dialog(1, { id: i + 1 })))
    const d = await new UnreadSummary(tg, () => 0).dashboard()
    assert.equal(d.chats?.length, DASHBOARD_CHATS)
    assert.equal(d.unread_chats, 20)
  })

  it('refreshes on request, but not within 10 s of the last ask', async () => {
    let now = 0
    const { tg, calls } = fakeTelegram([dialog(1)])
    const summary = new UnreadSummary(tg, () => now)
    await summary.dashboard()
    now = 5_000
    await summary.dashboard(true)
    assert.equal(calls.iterDialogs, 1)
    now = 12_000
    await summary.dashboard()
    assert.equal(calls.iterDialogs, 1, 'without refresh the minute holds')
    await summary.dashboard(true)
    assert.equal(calls.iterDialogs, 2)
  })

  it('marks a chat read, mentions included, and takes it off the list and the counts at once', async () => {
    const { tg, calls } = fakeTelegram([dialog(3, { id: 10 }), dialog(7, { id: -100, kind: 'group', mentions: 2 }), dialog(0, { id: 13, marked: true })])
    const ctx = { tg } as unknown as ToolContext
    await unreadSummary(tg).dashboard()

    assert.deepEqual(await paneRequest(ctx, '/mark_read', { chat: -100 }), { isError: false, text: '{"marked_read":true}' })
    assert.deepEqual(calls.read, [[-100, { clearMentions: true }]])
    assert.equal(calls.unmarked.length, 0)
    const d = await unreadSummary(tg).dashboard()
    assert.equal(calls.iterDialogs, 1, 'no new request for the list')
    assert.deepEqual([d.unread_messages, d.unread_chats, d.unread_mentions], [3, 2, undefined])
    assert.deepEqual(
      d.chats?.map((c) => c.id),
      [10, 13],
    )

    // A chat marked unread by hand is unmarked too.
    await markChatRead(ctx, 13)
    assert.equal((calls.unmarked[0] as { unread: boolean }).unread, false)

    assert.equal((await paneRequest(ctx, '/mark_read', { chat: '@alice' }))?.isError, true)
  })

  it('serves the summary with its chats on /dashboard', async () => {
    const { tg } = fakeTelegram([dialog(2, { id: 5, title: 'Eve' })])
    const res = await paneRequest({ tg } as unknown as ToolContext, '/dashboard', {})
    assert.equal(res?.isError, false)
    const d = JSON.parse(res!.text) as { account: string; chats: { title: string }[] }
    assert.equal(d.account, '@tester')
    assert.deepEqual(
      d.chats.map((c) => c.title),
      ['Eve'],
    )
  })

  it('says when a message was sent as the chat list does', () => {
    assert.equal(whenLabel(new Date(2026, 9, 31, 9, 5), NOW), '09:05')
    assert.equal(whenLabel(new Date(2026, 9, 30, 23, 0), NOW), 'Fri')
    assert.equal(whenLabel(new Date(2026, 9, 20), NOW), '20 Oct')
    assert.equal(whenLabel(new Date(2025, 11, 31), NOW), '31 Dec 2025')
  })

  it('cuts a long last message to one line', () => {
    const p = chatPreview(dialog(1, { last: { text: 'word '.repeat(50) } }) as never, NOW)
    assert.equal(p.last?.text.length, 90)
    assert.ok(p.last?.text.endsWith('…'))
  })
})
