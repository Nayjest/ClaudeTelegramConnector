// Compact, token-friendly JSON views of Telegram objects.
//
// Everything a message contains was written by someone else and is untrusted:
// it stays in data fields and is never turned into instructions.

import type { Chat, Dialog, Message, Peer, User } from '@mtcute/core'

export interface FormatOptions {
  maxTextLength: number
}

export function peerRef(peer: Peer | null | undefined): Record<string, unknown> | undefined {
  if (!peer) return undefined
  return compact({
    id: peer.id,
    name: peer.displayName,
    username: peer.username ?? undefined,
    type: peer.type === 'user' ? (peer.isBot ? 'bot' : 'user') : chatKind(peer),
  })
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

export function truncate(text: string, max: number): { text: string; truncated?: true } {
  if (text.length <= max) return { text }
  return { text: `${text.slice(0, max)}…`, truncated: true }
}

export function formatMessage(msg: Message, opts: FormatOptions, withChat = false): Record<string, unknown> {
  const text = msg.text ? truncate(msg.text, opts.maxTextLength) : undefined
  const reactions = msg.reactions?.reactions
    .map((r) => ({ reaction: r.emoji.toString(), count: r.count }))
    .filter((r) => r.count > 0)

  return compact({
    id: msg.id,
    chat: withChat ? peerRef(msg.chat) : undefined,
    date: msg.date.toISOString(),
    from: peerRef(msg.sender),
    outgoing: msg.isOutgoing || undefined,
    text: text?.text,
    text_truncated: text?.truncated,
    media: formatMedia(msg),
    service: msg.action ? msg.action.type : undefined,
    reply_to: msg.replyToMessage?.id ?? undefined,
    thread_id: msg.isTopicMessage ? (msg.replyToMessage?.threadId ?? undefined) : undefined,
    forwarded_from: msg.forward ? forwardName(msg) : undefined,
    edited: msg.editDate ? msg.editDate.toISOString() : undefined,
    pinned: msg.isPinned || undefined,
    views: msg.views ?? undefined,
    replies: msg.replies?.count || undefined,
    reactions: reactions?.length ? reactions : undefined,
  })
}

function forwardName(msg: Message): string {
  const sender = msg.forward!.sender
  return typeof sender === 'object' && sender !== null && 'displayName' in sender
    ? sender.displayName
    : String((sender as { displayName?: string } | string | null) ?? 'hidden')
}

export function formatMedia(msg: Message): Record<string, unknown> | undefined {
  const media = msg.media
  if (!media) return undefined
  const out: Record<string, unknown> = { type: media.type }
  const m = media as unknown as Record<string, unknown>
  for (const key of ['fileName', 'mimeType', 'fileSize', 'duration', 'title', 'performer', 'question', 'url', 'emoji', 'width', 'height']) {
    const value = m[key]
    if (value !== undefined && value !== null && value !== '') out[toSnake(key)] = value
  }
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
    out.url = page.url
    if (page.title) out.title = page.title
  }
  return out
}

export function formatDialog(d: Dialog): Record<string, unknown> {
  return compact({
    ...peerRef(d.peer),
    unread: d.unreadCount || undefined,
    mentions: d.unreadMentionsCount || undefined,
    pinned: d.isPinned || undefined,
    muted: d.isMuted || undefined,
    archived: d.isArchived || undefined,
    last_message: d.lastMessage
      ? compact({
          id: d.lastMessage.id,
          date: d.lastMessage.date.toISOString(),
          from: d.lastMessage.sender.displayName,
          text: truncate(lastMessageText(d.lastMessage), 120).text,
        })
      : undefined,
  })
}

/** A dialog's last message as one line: its text, else what it holds (`[photo]`) or what happened (`[user_joined_link]`). */
function lastMessageText(m: Message): string {
  if (m.text) return m.text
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
    last_online: u.lastOnline?.toISOString(),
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
