// The /telegram-dashboard pane's data (hooks/dashboard.tsx), served over the pane channel only.
//
// The unread chats come from the same scan as the at-a-glance count
// (summary.ts): one messages.getDialogs request a minute at most, whoever
// asks. Each chat is a short preview: its title, unread and mention counts,
// and its last message cut to one line. They are drawn in the pane on this
// computer and never reach Claude: the pane's buttons hand Claude a chat's
// @username or numeric id, not its title or messages, which other people
// wrote.
//
// Mark read is the person's own press in the pane. Like Log out it is not one
// of Claude's tools, so the access level (which limits Claude) doesn't apply.

import type { Dialog } from '@mtcute/core'

import { parseChat } from '../tools/registry.ts'
import type { ToolContext } from '../tools/registry.ts'
import { chatBrowser } from './browse.ts'
import { unreadSummary } from './summary.ts'

/** One unread chat as the dashboard lists it. */
export interface ChatPreview {
  id: number
  title: string
  /** Without the @; only where the chat has one. */
  username?: string
  type: 'user' | 'bot' | 'group' | 'channel'
  unread: number
  mentions?: number
  pinned?: true
  /** Marked unread by hand, with no unread messages. */
  marked?: true
  muted?: true
  /** A public chat that search found and the person hasn't joined. */
  public?: true
  /** The chat has a profile photo, which /picture fetches (browse.ts). */
  photo?: true
  last?: {
    /** "You", or the sender's name in a group; absent in a private chat or a channel. */
    from?: string
    text: string
    /** When it was sent, as the chat list shows it: `14:05`, `Mon` or `3 Oct`. */
    when: string
    /** When it was sent, in ms: the mod's notifications tell a new message from one it has seen. */
    at: number
  }
}

/** How many unread chats the dashboard lists. */
export const DASHBOARD_CHATS = 8
const PREVIEW_LENGTH = 90

/** The chat list's short date: the time today, the weekday this week, else the day and month. */
export function whenLabel(date: Date, now: Date = new Date()): string {
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  const days = Math.round((day(now) - day(date)) / 86_400_000)
  const pad = (n: number) => String(n).padStart(2, '0')
  if (days <= 0) return `${pad(date.getHours())}:${pad(date.getMinutes())}`
  if (days < 7) return WEEKDAYS[date.getDay()]!
  const dayMonth = `${date.getDate()} ${MONTHS[date.getMonth()]}`
  return date.getFullYear() === now.getFullYear() ? dayMonth : `${dayMonth} ${date.getFullYear()}`
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** One line of a last message: its text, else what it holds (`Photo`) or what happened. */
function previewText(m: NonNullable<Dialog['lastMessage']>): string {
  const text = m.text ? m.text.replace(/\s+/g, ' ').trim() : ''
  const what = m.media ? capitalize(m.media.type.replace(/_/g, ' ')) : m.action ? capitalize(m.action.type.replace(/_/g, ' ')) : ''
  const line = text && what ? `${what}, ${text}` : text || what
  return line.length > PREVIEW_LENGTH ? `${line.slice(0, PREVIEW_LENGTH - 1)}…` : line
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1)
}

/** A dialog as the dashboard lists it. */
export function chatPreview(d: Dialog, now: Date = new Date()): ChatPreview {
  const peer = d.peer
  const type = peer.type === 'user' ? (peer.isBot ? 'bot' : 'user') : peer.chatType === 'channel' ? 'channel' : 'group'
  const m = d.lastMessage
  const preview: ChatPreview = { id: peer.id, title: peer.displayName, type, unread: d.unreadCount }
  if (peer.username) preview.username = peer.username
  if (d.unreadMentionsCount > 0) preview.mentions = d.unreadMentionsCount
  if (d.isPinned) preview.pinned = true
  if (d.isManuallyUnread && d.unreadCount === 0) preview.marked = true
  if (m) {
    const from = m.isOutgoing ? 'You' : type === 'group' && m.sender ? m.sender.displayName : undefined
    preview.last = { text: previewText(m), when: whenLabel(m.date, now), at: m.date.getTime() }
    if (from) preview.last.from = from
  }
  return preview
}

/** Marks a chat the dashboard lists as read, mentions included, and takes it off the list. */
export async function markChatRead(ctx: ToolContext, chat: unknown): Promise<{ marked_read: true }> {
  if (typeof chat !== 'number' || !Number.isSafeInteger(chat)) throw new Error('chat must be a numeric chat id.')
  const client = await ctx.tg.authorized()
  await client.readHistory(parseChat(String(chat)), { clearMentions: true })
  // Reading the history leaves a chat marked unread by hand marked.
  if (unreadSummary(ctx.tg).isMarkedUnread(chat) || chatBrowser(ctx.tg).isMarkedUnread(chat)) {
    const peer = await client.resolvePeer(chat)
    await client.call({ _: 'messages.markDialogUnread', peer: { _: 'inputDialogPeer', peer }, unread: false })
  }
  unreadSummary(ctx.tg).markRead(chat)
  return { marked_read: true }
}
