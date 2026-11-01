// The at-a-glance line of the mod (hooks/status.tsx): the account and its unread count, and the
// unread chats the dashboard lists (dashboard.ts).
//
// "Unread" is the unread messages in the 100 most recent chats of the main
// list (archived chats left out), skipping the chats the user muted, as
// Telegram's own badge does by default. A chat marked as unread by hand counts
// as an unread chat with no messages. Mentions in muted chats are not counted.
//
// The mod asks every minute and after this plugin's tool calls. The answer is
// cached here: Telegram is asked at most once a minute, or 20 s after a tool
// call ran (it may have read or changed chats), and never during a flood wait.
// Each ask is one messages.getDialogs request, plus one getMe per account. The
// dashboard's refresh asks sooner, but not within 10 s of the last ask.

import { tl } from '@mtcute/core'

import type { TelegramService } from './client.ts'
import { chatBrowser } from './browse.ts'
import { chatPreview, DASHBOARD_CHATS } from './dashboard.ts'
import type { ChatPreview } from './dashboard.ts'

export interface Summary {
  logged_in: boolean
  /** `@username`, or the name where the account has none. */
  account?: string
  unread_messages?: number
  unread_chats?: number
  /** Unread mentions and replies to the account in those chats. */
  unread_mentions?: number
  /** When Telegram was last asked, ISO time. */
  checked_at?: string
  /** The last count could not be refreshed; `error` says why. */
  stale?: boolean
  error?: string
}

export const FETCH_INTERVAL_MS = 60_000
export const AFTER_ACTIVITY_MS = 20_000
export const FORCED_MS = 10_000
const CHATS = 100

type Tg = Pick<TelegramService, 'hasSession' | 'self' | 'authorized'>

export class UnreadSummary {
  readonly #tg: Tg
  readonly #now: () => number
  #last: { userId: number; value: Summary; chats: ChatPreview[] } | null = null
  #account: { userId: number; name: string } | null = null
  #lastAttempt = Number.NEGATIVE_INFINITY
  #notBefore = 0
  #stale = false
  #lastError = ''
  #fetching: Promise<Summary> | null = null
  #forced = false

  constructor(tg: Tg, now: () => number = Date.now) {
    this.#tg = tg
    this.#now = now
  }

  /** A tool call ran: ask Telegram again sooner than the minute. */
  markStale(): void {
    this.#stale = true
  }

  /** A chat the dashboard marked as read: it leaves the list and the counts at once. */
  markRead(chatId: number): void {
    const last = this.#last
    const chat = last?.chats.find((c) => c.id === chatId)
    if (!last || !chat) return
    const { unread_mentions, ...v } = last.value
    const mentions = (unread_mentions ?? 0) - (chat.mentions ?? 0)
    last.chats = last.chats.filter((c) => c !== chat)
    last.value = {
      ...v,
      unread_messages: Math.max(0, (v.unread_messages ?? 0) - chat.unread),
      unread_chats: Math.max(0, (v.unread_chats ?? 0) - 1),
      ...(mentions > 0 ? { unread_mentions: mentions } : {}),
    }
  }

  /** Whether the dashboard lists the chat as marked unread by hand. */
  isMarkedUnread(chatId: number): boolean {
    return Boolean(this.#last?.chats.find((c) => c.id === chatId)?.marked)
  }

  /** The summary with the unread chats the dashboard lists; `force` asks again unless it just did. */
  async dashboard(force = false): Promise<Summary & { chats?: ChatPreview[] }> {
    if (force && this.#now() - this.#lastAttempt >= FORCED_MS) this.#forced = true
    const value = await this.get()
    // After a failed ask, the chats of the last good one (an older list, as the counts are).
    const last = this.#last
    return value.logged_in && last && last.value.account === value.account ? { ...value, chats: last.chats } : value
  }

  /** The cached summary, refreshed when it is due. Never throws for what Telegram answers. */
  async get(): Promise<Summary> {
    // Without a session nobody is logged in, and opening the client would connect to Telegram for nothing.
    if (!this.#tg.hasSession()) return { logged_in: false }
    const self = await this.#tg.self()
    if (!self) return { logged_in: false }
    const last = this.#last?.userId === self.userId ? this.#last.value : null
    const now = this.#now()
    const age = now - this.#lastAttempt
    const due = !last || this.#forced || age >= FETCH_INTERVAL_MS || (this.#stale && age >= AFTER_ACTIVITY_MS)
    if (this.#fetching) return this.#fetching
    if (!due || now < this.#notBefore) return last ?? this.#failed(self.userId, this.#lastError)
    this.#fetching = this.#fetch(self.userId)
      .catch((e: unknown) => {
        if (tl.RpcError.is(e, 'FLOOD_WAIT_%d')) this.#notBefore = this.#now() + e.seconds * 1000
        const error = e instanceof Error ? e.message : String(e)
        this.#lastError = error
        return last ? { ...last, stale: true, error } : this.#failed(self.userId, error)
      })
      .finally(() => {
        this.#fetching = null
      })
    return this.#fetching
  }

  #failed(userId: number, error: string): Summary {
    return { logged_in: true, account: this.#account?.userId === userId ? this.#account.name : undefined, stale: true, error }
  }

  async #fetch(userId: number): Promise<Summary> {
    this.#lastAttempt = this.#now()
    this.#stale = false
    this.#forced = false
    const client = await this.#tg.authorized()
    if (this.#account?.userId !== userId) {
      const me = await client.getMe()
      this.#account = { userId, name: me.username ? `@${me.username}` : me.displayName }
    }
    let messages = 0
    let chats = 0
    let mentions = 0
    const previews: ChatPreview[] = []
    const now = new Date(this.#lastAttempt)
    for await (const d of client.iterDialogs({ archived: 'exclude', limit: CHATS })) {
      if (d.isMuted) continue
      if (d.unreadCount > 0 || d.isManuallyUnread) {
        chats++
        messages += d.unreadCount
        mentions += d.unreadMentionsCount ?? 0
        if (previews.length < DASHBOARD_CHATS && d.peer) previews.push(withPhoto(this.#tg, d, now))
      }
    }
    const value: Summary = {
      logged_in: true,
      account: this.#account.name,
      unread_messages: messages,
      unread_chats: chats,
      ...(mentions > 0 ? { unread_mentions: mentions } : {}),
      checked_at: new Date(this.#lastAttempt).toISOString(),
    }
    this.#last = { userId, value, chats: previews }
    return value
  }
}

/** A dialog as the overview lists it, with whether its chat has a photo the pane can fetch. */
function withPhoto(tg: object, d: Parameters<typeof chatPreview>[0], now: Date) {
  const item = chatPreview(d, now)
  if (chatBrowser(tg).remember(d.peer)) item.photo = true
  return item
}

const summaries = new WeakMap<object, UnreadSummary>()

/** The one summary of a server's Telegram service. */
export function unreadSummary(tg: Tg): UnreadSummary {
  let summary = summaries.get(tg)
  if (!summary) summaries.set(tg, (summary = new UnreadSummary(tg)))
  return summary
}
