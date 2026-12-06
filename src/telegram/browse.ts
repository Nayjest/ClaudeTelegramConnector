// The dashboard's Chats tab (hooks/chats-tab.tsx): browsing chats and reading them in the pane, served
// over the pane channel only.
//
// None of this goes through Claude: the pane draws it on this computer, so
// browsing costs no tokens. Titles, names and messages are other people's
// words; the pane shows them and never puts them into a prompt.
//
// Telegram requests, kept few:
// - /chats: one messages.getDialogs per page (chats are filtered here, so a
//   rare filter may scan up to 300 dialogs, three requests). A folder is
//   filtered the same way, from its definition (folders.ts); the archive is
//   Telegram's own list.
// - /folders: the person's folders, one request a minute at most (folders.ts).
// - /history: one messages.getHistory per page of 30.
// - /search: one contacts.search for chats by name, one
//   messages.searchGlobal for messages, only when the person asks (Enter).
// - /picture: one small file download per chat photo (160 px) or message
//   photo, made smaller here (shrink.ts), at most two at a time, cached in
//   memory for the server's life, and
//   none while Telegram asks to wait (FLOOD_WAIT). Locations come from the
//   chats and messages already listed, so a picture costs no lookup.

import { parsePeer, PeersIndex, Photo, tl } from '@mtcute/core'
import type { ChatPhotoSize, Dialog, Message, Peer, Thumbnail } from '@mtcute/core'

import { decodeCursor, encodeCursor } from '../cursor.ts'
import { parseChat } from '../tools/registry.ts'
import type { ToolContext } from '../tools/registry.ts'
import { chatPreview, whenLabel } from './dashboard.ts'
import { foldersOf } from './folders.ts'
import type { Folder } from './folders.ts'
import { shrinkJpeg } from './shrink.ts'
import type { ChatPreview } from './dashboard.ts'

/** A chat as the Chats tab lists it: the overview's preview, with whether it is muted and has a photo. */
export type ChatItem = ChatPreview

/** One message as the open chat shows it. */
export interface MessageItem {
  id: number
  /** "You", or the sender's name; absent in a channel. */
  from?: string
  /** The sender, where it is a person or bot whose profile /profile can show. */
  from_id?: number
  outgoing?: true
  /** `14:05`. */
  time: string
  /** `Today`, `Yesterday`, `Mon 27 Oct`: the day separator above the day's first message. */
  day: string
  text?: string
  /** What the message holds besides text: `Photo`, `Voice message`, `File: report.pdf`. */
  media?: string
  /** What happened, for a service message: `Pinned a message`. */
  service?: string
  /** A photo /picture can fetch a small copy of. */
  photo?: true
  /** Reactions with their counts, the person's own marked; a custom emoji shows as ✦. */
  reactions?: ReactionItem[]
}

export type ReactionItem = { emoji: string; count: number; mine?: true }

export type ChatFilter = 'all' | 'unread' | 'personal' | 'groups' | 'channels'
export const CHAT_FILTERS: readonly ChatFilter[] = ['all', 'unread', 'personal', 'groups', 'channels']
/** Besides the filters: `archive`, or one of the person's folders as `folder:<id>`. */
const FOLDER = /^folder:(\d{1,9})$/
/** How a custom emoji reaction (an id, not a character) is drawn. */
const CUSTOM_EMOJI = '✦'

const PAGE = 20
const SCAN = 300
const HISTORY = 30
const TEXT_LENGTH = 1200
const PICTURE_BYTES = 200 * 1024
const PICTURES_KEPT = 400
const DOWNLOADS = 2
const AVATAR_PX = 64
const PHOTO_PX = 240

type Picture = { mime: string; data: string }

/** A Long or number id as text, for cache keys. */
const idText = (v: unknown) => String(v)

class ChatBrowser {
  // Where each listed chat's photo and each listed message photo can be fetched from.
  readonly #avatars = new Map<number, ChatPhotoSize>()
  readonly #thumbs = new Map<string, Thumbnail>()
  readonly #marked = new Set<number>()
  // Fetched pictures, oldest first (a Map keeps insertion order), and the downloads running.
  readonly #pictures = new Map<string, Picture | null>()
  readonly #running = new Map<string, Promise<Picture | null>>()
  #active = 0
  readonly #waiting: (() => void)[] = []
  #floodUntil = 0
  #client: object | null = null

  /**
   * Starts over what belongs to one account (message photos, chats marked unread) when the client
   * changes, as a login opens a new one: message ids are per account, so another account's message 5 in
   * the same chat must not show this one's photo. Chat photos stay, keyed by the photo's own id.
   */
  use(client: object): this {
    if (this.#client !== client) {
      if (this.#client) {
        this.#thumbs.clear()
        this.#marked.clear()
        for (const key of [...this.#pictures.keys()]) if (key.startsWith('msg:')) this.#pictures.delete(key)
      }
      this.#client = client
    }
    return this
  }

  /** Remembers where a listed chat's photo is, and returns whether it has one. */
  remember(peer: Peer): boolean {
    const photo = peer.photo
    if (!photo) return false
    this.#avatars.set(peer.id, photo.small)
    return true
  }

  isMarkedUnread(chat: number): boolean {
    return this.#marked.has(chat)
  }

  item(d: Dialog, now: Date): ChatItem {
    const item: ChatItem = chatPreview(d, now)
    if (d.isMuted) item.muted = true
    if (this.remember(d.peer)) item.photo = true
    if (item.marked) this.#marked.add(item.id)
    else this.#marked.delete(item.id)
    return item
  }

  message(chat: number, m: Message, now: Date): MessageItem {
    const pad = (n: number) => String(n).padStart(2, '0')
    const item: MessageItem = { id: m.id, time: `${pad(m.date.getHours())}:${pad(m.date.getMinutes())}`, day: dayLabel(m.date, now) }
    // Telegram marks notes in Saved Messages as incoming; their sender is the account itself.
    if (m.isOutgoing || (m.sender?.type === 'user' && m.sender.isSelf)) {
      item.outgoing = true
      item.from = 'You'
    } else if (m.sender && !(m.chat.type === 'chat' && m.chat.chatType === 'channel')) {
      item.from = m.sender.displayName
      if (m.sender.type === 'user') item.from_id = m.sender.id
    }
    if (m.text) item.text = m.text.length > TEXT_LENGTH ? `${m.text.slice(0, TEXT_LENGTH - 1)}…` : m.text
    if (m.action) item.service = sentence(m.action.type)
    const reactions = reactionsOf(m)
    if (reactions.length) item.reactions = reactions
    const media = m.media
    if (media) {
      item.media = mediaLabel(media)
      if (media instanceof Photo && !media.ttlSeconds) {
        const thumb = ['m', 's'].map((t) => media.getThumbnail(t)).find((t) => t && (t.fileSize ?? 0) <= PICTURE_BYTES)
        if (thumb) {
          this.#thumbs.set(`${chat}:${m.id}`, thumb)
          item.photo = true
        }
      }
    }
    return item
  }

  /** A chat's photo, or a message's photo, as base64 JPEG; null where there is none. */
  async picture(ctx: ToolContext, chat: number, message?: number): Promise<Picture | null> {
    const key = message === undefined ? `chat:${chat}:${idText(this.#avatars.get(chat)?.obj.photoId)}` : `msg:${chat}:${message}`
    if (this.#pictures.has(key)) return this.#pictures.get(key)!
    const location = message === undefined ? this.#avatars.get(chat) : this.#thumbs.get(`${chat}:${message}`)
    if (!location) return null
    const running = this.#running.get(key)
    if (running) return running
    const wait = this.#floodUntil - Date.now()
    if (wait > 0) throw new Error(`Telegram asks to wait ${Math.ceil(wait / 1000)} s before more pictures.`)
    const job = this.#download(ctx, location, message === undefined).finally(() => this.#running.delete(key))
    this.#running.set(key, job)
    const picture = await job
    this.#pictures.set(key, picture)
    if (this.#pictures.size > PICTURES_KEPT) this.#pictures.delete(this.#pictures.keys().next().value!)
    return picture
  }

  async #download(ctx: ToolContext, location: ChatPhotoSize | Thumbnail, isAvatar: boolean): Promise<Picture | null> {
    if (this.#active >= DOWNLOADS) await new Promise<void>((resolve) => this.#waiting.push(resolve))
    this.#active++
    try {
      const client = await ctx.tg.authorized()
      const parts: Uint8Array[] = []
      let size = 0
      for await (const part of client.downloadAsIterable(location)) {
        size += part.length
        if (size > PICTURE_BYTES) return null
        parts.push(part)
      }
      // Avatars as 64 px squares, message photos at most 240 px: a few KB each in the pane's tree.
      const small = shrinkJpeg(Buffer.concat(parts), isAvatar ? AVATAR_PX : PHOTO_PX, isAvatar)
      return { mime: 'image/jpeg', data: Buffer.from(small).toString('base64') }
    } catch (e) {
      if (tl.RpcError.is(e, 'FLOOD_WAIT_%d')) this.#floodUntil = Date.now() + e.seconds * 1000
      throw e
    } finally {
      this.#active--
      this.#waiting.shift()?.()
    }
  }
}

/** "Today", "Yesterday", "Mon 27 Oct", or with the year when it isn't this one. */
export function dayLabel(date: Date, now: Date = new Date()): string {
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  const days = Math.round((day(now) - day(date)) / 86_400_000)
  if (days <= 0) return 'Today'
  if (days === 1) return 'Yesterday'
  const label = `${WEEKDAYS[date.getDay()]} ${date.getDate()} ${MONTHS[date.getMonth()]}`
  return date.getFullYear() === now.getFullYear() ? label : `${label} ${date.getFullYear()}`
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

function sentence(s: string): string {
  const words = s.replace(/_/g, ' ')
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/** A message's reactions, most first, the person's own marked. */
export function reactionsOf(m: Pick<Message, 'reactions'>): ReactionItem[] {
  return (m.reactions?.reactions ?? [])
    .filter((r) => r.count > 0)
    .map((r) => ({ emoji: typeof r.emoji === 'string' ? r.emoji : CUSTOM_EMOJI, count: r.count, ...(r.order !== null ? { mine: true as const } : {}) }))
}

/** What a message holds, in a few words. */
export function mediaLabel(media: NonNullable<Message['media']>): string {
  const m = media as unknown as { type: string; fileName?: string | null; isRound?: boolean; isAnimation?: boolean; emoji?: string; question?: string; title?: string }
  switch (m.type) {
    case 'photo':
      return 'Photo'
    case 'video':
      return m.isRound ? 'Video message' : m.isAnimation ? 'GIF' : 'Video'
    case 'voice':
      return 'Voice message'
    case 'audio':
      return m.title ? `Audio: ${m.title}` : 'Audio'
    case 'document':
      return m.fileName ? `File: ${m.fileName}` : 'File'
    case 'sticker':
      return m.emoji ? `Sticker ${m.emoji}` : 'Sticker'
    case 'poll':
      return m.question ? `Poll: ${m.question}` : 'Poll'
    case 'webpage':
      return 'Link preview'
    default:
      return sentence(m.type)
  }
}

const browsers = new WeakMap<object, ChatBrowser>()

/** The one browser of a server's Telegram service. */
export function chatBrowser(tg: object): ChatBrowser {
  let b = browsers.get(tg)
  if (!b) browsers.set(tg, (b = new ChatBrowser()))
  return b
}

function matches(d: Dialog, filter: ChatFilter): boolean {
  const p = d.peer
  switch (filter) {
    case 'unread':
      return d.unreadCount > 0 || d.unreadMentionsCount > 0 || d.isManuallyUnread
    case 'personal':
      return p.type === 'user' && !p.isBot
    case 'groups':
      return p.type === 'chat' && p.chatType !== 'channel'
    case 'channels':
      return p.type === 'chat' && p.chatType === 'channel'
    default:
      return true
  }
}

function chatId(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) throw new Error('chat must be a numeric chat id.')
  return value
}

/**
 * A page of chats in the list's order: the main list (archive left out) with one filter, the archive, or
 * one of the person's folders.
 */
export async function listChats(ctx: ToolContext, body: Record<string, unknown>): Promise<{ chats: ChatItem[]; next_cursor?: string }> {
  const folderId = typeof body.filter === 'string' ? FOLDER.exec(body.filter)?.[1] : undefined
  const isArchive = body.filter === 'archive'
  const filter = CHAT_FILTERS.includes(body.filter as ChatFilter) ? (body.filter as ChatFilter) : 'all'
  if (body.cursor !== undefined && typeof body.cursor !== 'string') throw new Error('cursor must be a string.')
  const client = await ctx.tg.authorized()
  let folder: Folder | undefined
  if (folderId !== undefined) {
    folder = (await foldersOf(client)).find((f) => f.id === Number(folderId))
    if (!folder) throw new Error('That folder is gone; it may have been deleted in Telegram.')
  }
  const browser = chatBrowser(ctx.tg).use(client)
  const offset = decodeCursor<{ date: number; id: number; peer: tl.TypeInputPeer }>(body.cursor as string | undefined)
  const now = new Date()
  const chats: ChatItem[] = []
  let last: typeof offset
  let scanned = 0
  let exhausted = true
  // A folder is filtered from all dialogs (mtcute reads its definition), so it scans like a rare filter.
  for await (const d of client.iterDialogs({
    archived: isArchive ? 'only' : 'exclude',
    // mtcute reads a shared folder (a chat list) too, though its type names the plain folder only.
    ...(folder ? { folder: folder as tl.RawDialogFilter } : {}),
    offsetDate: offset?.date,
    offsetId: offset?.id,
    offsetPeer: offset?.peer,
    pinned: offset ? 'exclude' : 'include',
    chunkSize: filter === 'all' && !folder ? PAGE : 100,
  })) {
    scanned++
    if (d.lastMessage) last = { date: d.lastMessage.date.getTime(), id: d.lastMessage.id, peer: d.peer.inputPeer }
    if (matches(d, filter)) chats.push(browser.item(d, now))
    if (chats.length >= PAGE || scanned >= SCAN) {
      exhausted = false
      break
    }
  }
  return exhausted ? { chats } : { chats, next_cursor: encodeCursor(last) }
}

/** A page of one chat's messages, oldest first, ending before `before` (the newest when absent). Marks nothing read. */
export async function chatHistory(ctx: ToolContext, body: Record<string, unknown>) {
  // "me" is Saved Messages, whose id the pane doesn't know before the first page. A text reference
  // (@username, t.me link) comes from open_in_telegram_pane, Claude's way to show a chat here.
  const chat =
    body.chat === 'me' ? 'me' : typeof body.chat === 'string' && body.chat.length <= 256 ? parseChat(body.chat) : chatId(body.chat)
  if (body.before !== undefined && (typeof body.before !== 'number' || !Number.isSafeInteger(body.before) || body.before < 1)) {
    throw new Error('before must be a message id.')
  }
  const client = await ctx.tg.authorized()
  const browser = chatBrowser(ctx.tg).use(client)
  const input = await client.resolvePeer(chat)
  const before = body.before as number | undefined
  const page = await client.getHistory(input, { limit: HISTORY, offset: before ? { id: before, date: 0 } : undefined })
  const peer: Peer = page[0]?.chat ?? (await client.getPeer(input))
  browser.remember(peer)
  const now = new Date()
  const messages = [...page].reverse().map((m) => browser.message(peer.id, m, now))
  const type = peer.type === 'user' ? (peer.isBot ? 'bot' : 'user') : peer.chatType === 'channel' ? 'channel' : 'group'
  return {
    chat: { id: peer.id, title: peer.displayName, username: peer.username ?? undefined, type, photo: peer.photo ? true : undefined },
    messages,
    older: page.next && messages.length ? messages[0]!.id : undefined,
  }
}

/** Chats by name (the person's own chats and contacts first) and messages across chats. */
export async function searchTelegram(ctx: ToolContext, body: Record<string, unknown>) {
  const query = typeof body.query === 'string' ? body.query.trim() : ''
  if (!query || query.length > 128) throw new Error('query must be 1 to 128 characters.')
  const client = await ctx.tg.authorized()
  const browser = chatBrowser(ctx.tg).use(client)
  const now = new Date()
  const found = await client.call({ _: 'contacts.search', q: query, limit: 10 })
  const index = PeersIndex.from(found)
  const seen = new Set<number>()
  const chats: ChatItem[] = []
  const mine = found.myResults.length
  for (const [n, raw] of [...found.myResults, ...found.results].entries()) {
    let peer: Peer
    try {
      peer = parsePeer(raw, index)
    } catch {
      continue
    }
    if (seen.has(peer.id)) continue
    seen.add(peer.id)
    const type = peer.type === 'user' ? (peer.isBot ? 'bot' : 'user') : peer.chatType === 'channel' ? 'channel' : 'group'
    const item: ChatItem = { id: peer.id, title: peer.displayName, type, unread: 0 }
    // Telegram's global results: public chats the person hasn't joined.
    if (n >= mine) item.public = true
    if (peer.username) item.username = peer.username
    if (browser.remember(peer)) item.photo = true
    chats.push(item)
  }
  const page = await client.searchGlobal({ query, limit: 20 })
  const messages = page.map((m) => {
    browser.remember(m.chat)
    const c = m.chat
    const type = c.type === 'user' ? (c.isBot ? 'bot' : 'user') : c.chatType === 'channel' ? 'channel' : 'group'
    return {
      chat: { id: c.id, title: c.displayName, username: c.username ?? undefined, type, photo: c.photo ? true : undefined },
      ...browser.message(c.id, m, now),
      when: whenLabel(m.date, now),
    }
  })
  return { query, chats, messages }
}

/** A chat's photo (no `message`) or a listed message's photo, as base64 JPEG, or `{ none: true }`. */
export async function pictureOf(ctx: ToolContext, body: Record<string, unknown>) {
  const chat = chatId(body.chat)
  const message = body.message === undefined ? undefined : chatId(body.message)
  const picture = await chatBrowser(ctx.tg).use(await ctx.tg.authorized()).picture(ctx, chat, message)
  return picture ?? { none: true }
}
