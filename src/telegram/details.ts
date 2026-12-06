// A person's profile and a group's or channel's details, for the dashboard's open chat (hooks/chats-tab.tsx),
// served over the pane channel only. Like the rest of the pane, none of it reaches Claude.
//
// Telegram requests: /profile is one users.getFullUser; /chat_info is one getFullChat, plus the admins
// (one channels.getParticipants, where the list is visible) and the pinned message (one getMessages).
// Each answer is kept two minutes, so opening the same profile again asks nothing.

import type { Chat, User } from '@mtcute/core'
import type { TelegramClient } from '@mtcute/core/client.js'

import type { ToolContext } from '../tools/registry.ts'
import { chatBrowser } from './browse.ts'

const KEEP_MS = 2 * 60_000
const ABOUT_LENGTH = 600
const PINNED_LENGTH = 300
const ADMINS = 10

export interface Profile {
  id: number
  name: string
  username?: string
  /** The profile's bio. */
  bio?: string
  /** Only where the person shares it with this account. */
  phone?: string
  /** Groups this account shares with the person. */
  mutual?: number
  /** `online`, `last seen 14:05`, `last seen recently`. */
  seen?: string
  bot?: true
  contact?: true
  photo?: true
}

export interface ChatInfo {
  id: number
  title: string
  type: 'group' | 'channel'
  username?: string
  /** t.me/username, or the invite link where this account can see one. */
  link?: string
  description?: string
  members?: number
  online?: number
  admins?: string[]
  role: 'owner' | 'admin' | 'member'
  muted?: true
  forum?: true
  pinned?: { id: number; from?: string; text: string }
  photo?: true
}

// Kept per client: a login (to this or another account) opens a new one, so one account's view of a
// person (their phone, the groups in common) is never shown to the next.
const caches = new WeakMap<TelegramClient, Map<string, { at: number; value: unknown }>>()

async function cached<T>(client: TelegramClient, key: string, fetch: () => Promise<T>): Promise<T> {
  let cache = caches.get(client)
  if (!cache) caches.set(client, (cache = new Map()))
  const hit = cache.get(key)
  if (hit && Date.now() - hit.at < KEEP_MS) return hit.value as T
  const value = await fetch()
  cache.set(key, { at: Date.now(), value })
  if (cache.size > 200) cache.delete(cache.keys().next().value!)
  return value
}

function idOf(value: unknown, what: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) throw new Error(`${what} must be a numeric id.`)
  return value
}

const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text)

/** When the person was last online, in a few words, as far as they let others see it. */
function seenText(user: User): string | undefined {
  const status = user.status
  if (status === 'online') return 'online'
  if (status === 'recently') return 'last seen recently'
  if (status === 'within_week') return 'last seen within a week'
  if (status === 'within_month') return 'last seen within a month'
  if (status === 'offline' && user.lastOnline) {
    const d = user.lastOnline
    const pad = (n: number) => String(n).padStart(2, '0')
    const today = new Date().toDateString() === d.toDateString()
    return `last seen ${today ? '' : `${d.getDate()}.${pad(d.getMonth() + 1)} `}${pad(d.getHours())}:${pad(d.getMinutes())}`
  }
  return undefined
}

/** A person's profile, by the id a chat or message gave. */
export async function profileOf(ctx: ToolContext, body: Record<string, unknown>): Promise<Profile> {
  const id = idOf(body.user, 'user')
  const client = await ctx.tg.authorized()
  return cached(client, `user:${id}`, async () => {
    const user = await client.getFullUser(id)
    const profile: Profile = { id: user.id, name: user.displayName }
    if (user.username) profile.username = user.username
    if (user.bio) profile.bio = cut(user.bio, ABOUT_LENGTH)
    if (user.phoneNumber) profile.phone = `+${user.phoneNumber.replace(/^\+/, '')}`
    if (user.commonChatsCount) profile.mutual = user.commonChatsCount
    const seen = seenText(user)
    if (seen) profile.seen = seen
    if (user.isBot) profile.bot = true
    if (user.isContact) profile.contact = true
    if (chatBrowser(ctx.tg).remember(user)) profile.photo = true
    return profile
  })
}

/** A group's or channel's details: what it is, who runs it, your place in it, and its pinned message. */
export async function chatInfoOf(ctx: ToolContext, body: Record<string, unknown>): Promise<ChatInfo> {
  const id = idOf(body.chat, 'chat')
  const client = await ctx.tg.authorized()
  return cached(client, `chat:${id}`, async () => {
    const chat = await client.getFullChat(id)
    const type = chat.chatType === 'channel' ? 'channel' : 'group'
    const info: ChatInfo = { id: chat.id, title: chat.displayName, type, role: chat.isCreator ? 'owner' : chat.isAdmin ? 'admin' : 'member' }
    if (chat.username) {
      info.username = chat.username
      info.link = `https://t.me/${chat.username}`
    } else if (chat.inviteLink?.link) {
      info.link = chat.inviteLink.link
    }
    if (chat.bio) info.description = cut(chat.bio, ABOUT_LENGTH)
    if (chat.membersCount) info.members = chat.membersCount
    if (chat.onlineCount) info.online = chat.onlineCount
    const mute = chat.notificationsSettings?.muteUntil
    if (mute && mute * 1000 > Date.now()) info.muted = true
    if (chat.isForum) info.forum = true
    if (chatBrowser(ctx.tg).remember(chat as Chat)) info.photo = true
    // A broadcast channel's admins are hidden from its subscribers: ask only where the list can be seen.
    if (type === 'group' || chat.isAdmin) {
      try {
        const admins = await client.getChatMembers(id, { type: 'admins', limit: ADMINS })
        info.admins = admins.map((m) => m.user.displayName)
      } catch {
        // Hidden members, or no right to list them: the count stands for them.
      }
    }
    if (chat.pinnedMsgId) {
      try {
        const [m] = await client.getMessages(id, chat.pinnedMsgId)
        if (m) {
          const text = m.text || (m.media ? `[${m.media.type}]` : '')
          info.pinned = { id: m.id, text: cut(text.replace(/\s+/g, ' ').trim(), PINNED_LENGTH) }
          if (m.sender && type === 'group') info.pinned.from = m.sender.displayName
        }
      } catch {
        // The pinned message was deleted, or can't be read: leave it out.
      }
    }
    return info
  })
}
