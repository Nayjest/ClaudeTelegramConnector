// Compact, token-friendly JSON views of Telegram objects.
//
// Everything a message contains was written by someone else and is untrusted:
// it stays in data fields and is never turned into instructions.
//
// Lists of messages name each sender once: a message's `from` (and, across chats, its `chat`)
// is an id, and the result's `peers` maps each id to its name, @username and type. Fields that
// would be empty, false or a default are left out.

import type { Chat, Dialog, Message, Peer, User } from '@mtcute/core'

export interface FormatOptions {
  maxTextLength: number
}

/** ISO 8601 in UTC to the minute ("2026-10-31T08:42Z"): seconds rarely matter, and ids give the order. */
export function isoDate(date: Date): string {
  return `${date.toISOString().slice(0, 16)}Z`
}

function peerType(peer: Peer): string {
  return peer.type === 'user' ? (peer.isBot ? 'bot' : 'user') : chatKind(peer)
}

export function peerRef(peer: Peer | null | undefined): Record<string, unknown> | undefined {
  if (!peer) return undefined
  return compact({ id: peer.id, name: peer.displayName, username: peer.username ?? undefined, type: peerType(peer) })
}

function chatKind(chat: Chat): string {
  switch (chat.chatType) {
    case 'channel':
      return 'channel'
    case 'supergroup':
    case 'gigagroup':
    case 'monoforum':
      return chat.isForum ? 'forum' : 'supergroup'
    case 'group':
      return 'group'
    default:
      return chat.chatType
  }
}

/** The `peers` map of a result: each sender or chat once, by id. */
export class Peers {
  readonly map: Record<string, Record<string, unknown>> = {}

  /** Adds the peer and returns its id, for a message's `from` or `chat`. */
  add(peer: Peer): number {
    this.map[peer.id] ??= compact({ name: peer.displayName, username: peer.username ?? undefined, type: peerType(peer) })
    return peer.id
  }

  /** The map, or undefined when empty. */
  get value(): Record<string, Record<string, unknown>> | undefined {
    return Object.keys(this.map).length ? this.map : undefined
  }
}

export function truncate(text: string, max: number): { text: string; truncated?: true } {
  if (text.length <= max) return { text }
  return { text: `${text.slice(0, max)}…`, truncated: true }
}

export interface MessageOptions {
  /** Messages from several chats: each message names its chat. */
  withChat?: boolean
  /** Return the whole text, whatever max_text_length says. */
  fullText?: boolean
}

export function formatMessage(msg: Message, opts: FormatOptions, peers: Peers, { withChat = false, fullText = false }: MessageOptions = {}): Record<string, unknown> {
  const text = msg.text ? (fullText ? { text: msg.text } : truncate(msg.text, opts.maxTextLength)) : undefined
  const reactions = msg.reactions?.reactions.filter((r) => r.count > 0)
  const sender = msg.sender
  // A channel's posts come from the channel itself.
  const isPost = sender.id === msg.chat.id && msg.chat.type === 'chat' && msg.chat.chatType === 'channel'

  return compact({
    id: msg.id,
    chat: withChat ? peers.add(msg.chat) : undefined,
    date: isoDate(msg.date),
    from: isPost ? undefined : peers.add(sender),
    outgoing: msg.isOutgoing || undefined,
    text: text?.text,
    truncated: text?.truncated,
    media: formatMedia(msg),
    service: msg.action ? msg.action.type : undefined,
    reply_to: msg.replyToMessage?.id ?? undefined,
    thread_id: msg.isTopicMessage ? (msg.replyToMessage?.threadId ?? undefined) : undefined,
    forwarded_from: msg.forward ? forwardName(msg) : undefined,
    edited: msg.editDate ? true : undefined,
    pinned: msg.isPinned || undefined,
    views: msg.views ?? undefined,
    replies: msg.replies?.count || undefined,
    reactions: reactions?.length ? Object.fromEntries(reactions.map((r) => [r.emoji.toString(), r.count])) : undefined,
  })
}

/** A list of messages and the `peers` it names. */
export function formatMessages(list: (Message | null)[], opts: FormatOptions, options: MessageOptions = {}) {
  const peers = new Peers()
  const messages = list.filter((m): m is Message => m !== null).map((m) => formatMessage(m, opts, peers, options))
  return { messages, peers: peers.value }
}

/** What a send or edit returns about its message: enough to find it again, not its text. */
export function sentMessage(msg: Message): Record<string, unknown> {
  return compact({ id: msg.id, date: isoDate(msg.date), chat: peerRef(msg.chat) })
}

function forwardName(msg: Message): string {
  const sender = msg.forward!.sender
  return typeof sender === 'object' && sender !== null && 'displayName' in sender
    ? sender.displayName
    : String((sender as { displayName?: string } | string | null) ?? 'hidden')
}

/** Details worth knowing per media field; sizes in pixels and MIME types of named files are left out. */
const MEDIA_FIELDS = ['fileName', 'fileSize', 'duration', 'title', 'performer', 'question', 'emoji'] as const

/** What a message holds: its kind (`"photo"`), or the kind with the details that matter. */
export function formatMedia(msg: Message): string | Record<string, unknown> | undefined {
  const media = msg.media
  if (!media) return undefined
  const out: Record<string, unknown> = { type: media.type }
  const m = media as unknown as Record<string, unknown>
  if (media.type !== 'sticker' && media.type !== 'photo') {
    for (const key of MEDIA_FIELDS) {
      const value = m[key]
      if (value !== undefined && value !== null && value !== '' && value !== 0) out[toSnake(key)] = value
    }
    if (!out.file_name && typeof m.mimeType === 'string' && media.type === 'document') out.mime_type = m.mimeType
  }
  if (media.type === 'sticker' && m.emoji) out.emoji = m.emoji
  if (media.type === 'poll') {
    out.answers = (media as unknown as { answers: { text: string; voters: number }[] }).answers.map((a) => ({ text: a.text, voters: a.voters }))
  }
  if (media.type === 'location' || media.type === 'live_location' || media.type === 'venue') {
    const geo = media as unknown as { latitude?: number; longitude?: number }
    out.latitude = geo.latitude
    out.longitude = geo.longitude
  }
  if (media.type === 'contact') {
    const c = media as unknown as { firstName: string; lastName: string; phoneNumber: string }
    out.name = [c.firstName, c.lastName].filter(Boolean).join(' ')
    out.phone = c.phoneNumber
  }
  if (media.type === 'webpage') {
    const page = (media as unknown as { preview: { url: string; title?: string | null } }).preview
    // The link is usually in the text already.
    if (!msg.text.includes(page.url)) out.url = page.url
    if (page.title) out.title = page.title
  }
  return Object.keys(out).length === 1 ? media.type : out
}

export function formatDialog(d: Dialog): Record<string, unknown> {
  const last = d.lastMessage
  // The sender's name is left out where it is the chat's (a private chat's other side, a channel).
  const from = last && !last.isOutgoing && last.sender.id !== d.peer.id ? last.sender.displayName : undefined
  return compact({
    ...peerRef(d.peer),
    unread: d.unreadCount || undefined,
    mentions: d.unreadMentionsCount || undefined,
    pinned: d.isPinned || undefined,
    muted: d.isMuted || undefined,
    archived: d.isArchived || undefined,
    last_message: last
      ? compact({ date: isoDate(last.date), from, outgoing: last.isOutgoing || undefined, text: truncate(lastMessageText(last), 100).text })
      : undefined,
  })
}

/** A dialog's last message as one line: its text, else what it holds (`[photo]`) or what happened (`[user_joined_link]`). */
function lastMessageText(m: Message): string {
  if (m.text) return m.text.replace(/\s+/g, ' ')
  if (m.media) return `[${m.media.type}]`
  return m.action ? `[${m.action.type}]` : ''
}

export function formatUser(u: User): Record<string, unknown> {
  return compact({
    id: u.id,
    name: u.displayName,
    username: u.username ?? undefined,
    phone: u.phoneNumber ?? undefined,
    bot: u.isBot || undefined,
    contact: u.isContact || undefined,
    verified: u.isVerified || undefined,
    scam: u.isScam || undefined,
    fake: u.isFake || undefined,
    deleted: u.isDeleted || undefined,
    status: u.status,
    last_online: u.lastOnline ? isoDate(u.lastOnline) : undefined,
  })
}

function toSnake(s: string): string {
  return s.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`)
}

/** Drops undefined/null fields so results stay small. */
export function compact<T extends Record<string, unknown>>(obj: T): T {
  for (const key of Object.keys(obj)) {
    if (obj[key] === undefined || obj[key] === null) delete obj[key]
  }
  return obj
}
