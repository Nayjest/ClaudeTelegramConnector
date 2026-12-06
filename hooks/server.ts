// The mod's way to this plugin's MCP server, shared by the login pane, the
// dashboard (with its Settings tab) and the status band.
//
// Calls go over the server's pane channel (src/auth/pane-channel.ts): a local
// HTTP port and token the server leaves in its data folder. The desktop app
// has auto mode's classifier review even a plugin-approved MCP call, and
// refuses every call that didn't come from the model; this channel is not a
// tool call. Where the host names the session (the desktop app), the file is
// found by that id; elsewhere (the terminal) the server says where it is.
//
// Settings, the unread summary, the dashboard's chats, folders, search, pictures, Mark read, and the
// person's own sends and reactions go over the channel only: the server has no MCP tool for them, so
// Claude can't change its own settings. The login
// steps and logout fall back to the server's tools where the channel can't be
// reached.

import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { ChatPreview, Glance, NewsItem, NotifyMode, TelegramSummary } from '../types'

export const TOOL_PREFIX = 'mcp__plugin_unofficial-telegram-client_telegram__'

/** What every surface says when the plugin's server can't be reached. */
export const NOT_RUNNING = "The Telegram plugin server isn't running."

/** How a prompt names a chat: its @username, or its id. Never its title, which someone else wrote. */
export function chatRef(c: Pick<ChatPreview, 'id' | 'username'>): string {
  return c.username && /^\w{4,32}$/.test(c.username) ? `@${c.username}` : `with id ${c.id}`
}

/** What a server call answered: the tool's result text. */
export type Reply = { text: string; isError: boolean }

// When a button last sent each prompt. A press gives no sign while Claude is busy, so people press
// again; each press queued the same question (four "Show my latest Telegram Saved Messages" in a row).
const sentPrompts = new Map<string, number>()
const REPEAT_MS = 15_000

/** A button's question to Claude: sent once, confirmed with a toast; the same one again within 15 s is dropped. */
export async function askClaude($: EngineInterface, text: string): Promise<void> {
  const now = await $.clock.now()
  const last = sentPrompts.get(text)
  if (last !== undefined && now - last < REPEAT_MS) {
    $.ui.toast('Already asked. Claude answers in the conversation.')
    return
  }
  sentPrompts.set(text, now)
  await $.prompt.submit({ text })
  $.ui.toast('Asked Claude.')
}

/** Runs a button's work, and says in a toast if it failed: a press has no other way to show an error. */
export function reported($: EngineInterface, work: Promise<unknown>): void {
  work.catch((err: unknown) => $.ui.toast(`Telegram: ${err instanceof Error ? err.message : String(err)}`))
}

type Path =
  | 'login_pane'
  | 'logout'
  | 'settings'
  | 'dashboard'
  | 'mark_read'
  | 'chats'
  | 'folders'
  | 'history'
  | 'search'
  | 'picture'
  | 'profile'
  | 'chat_info'
  | 'send'
  | 'react'
  | 'file'
  | 'send_file'
type Channel = { port: number; token: string }

const SESSION_ID = /^[A-Za-z0-9_-]{1,128}$/
const CHANNEL_FILE = /[\\/]pane[\\/][A-Za-z0-9_-]{1,128}\.json$/

// Module state: the server name for $.mcp.call, the channel, and whether the server said it has none.
let server: string | null = null
let channel: Channel | null = null
let hasNoChannel = false

export async function serverName($: EngineInterface): Promise<string | null> {
  if (server) return server
  const conn = await $.mcp.connect('telegram')
  server = conn.isConnected ? conn.server : null
  return server
}

/** Where the server's channel file is: by the host's session id, else as the server answers. */
async function channelFile($: EngineInterface): Promise<string | null> {
  const id = await $.env.get('CLAUDE_CODE_HOST_SESSION_ID')
  if (id && SESSION_ID.test(id)) {
    const home = (await $.env.get('USERPROFILE')) || (await $.env.get('HOME'))
    const dataDir = (await $.env.get('TG_DATA_DIR')) || (home ? `${home}/.unofficial-telegram-client` : null)
    return dataDir ? `${dataDir}/pane/${id}.json` : null
  }
  if (hasNoChannel) return null
  const name = await serverName($)
  if (!name) return null
  try {
    const res = await $.mcp.call(name, 'login_pane', { action: 'channel' })
    const block = res.content[0]
    const found = res.isError ? {} : (JSON.parse(block?.type === 'text' && block.text ? block.text : '{}') as { channel_file?: unknown })
    if (typeof found.channel_file === 'string' && CHANNEL_FILE.test(found.channel_file)) return found.channel_file
    // An older server, or one whose channel didn't start: the login pane keeps to MCP.
    hasNoChannel = true
  } catch {
    // Not answered this time; asked again on the next call.
  }
  return null
}

export async function paneChannel($: EngineInterface): Promise<Channel | null> {
  if (channel) return channel
  const file = await channelFile($)
  if (!file) return null
  try {
    const found = JSON.parse(await $.fs.read(file)) as { port?: unknown; token?: unknown }
    if (typeof found.port !== 'number' || typeof found.token !== 'string') return null
    channel = { port: found.port, token: found.token }
    return channel
  } catch {
    return null
  }
}

/** Whether the mod can reach the server at all. */
export async function canReachServer($: EngineInterface): Promise<boolean> {
  return Boolean((await paneChannel($)) || (await serverName($)))
}

/**
 * Calls the server: over the channel where there is one; for the login steps and logout, else
 * as the matching MCP tool. Null when the server can't be reached for this call.
 */
export async function callServer($: EngineInterface, path: Path, body: Record<string, unknown>): Promise<Reply | null> {
  const ch = await paneChannel($)
  if (ch) {
    try {
      const res = await $.http.fetch(`http://127.0.0.1:${ch.port}/${path}`, {
        method: 'POST',
        headers: { authorization: `Bearer ${ch.token}`, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
      if (res.ok) return JSON.parse(res.text) as Reply
    } catch {
      // The server restarted since the file was read: read it again next time.
    }
    channel = null
  }
  if (path !== 'login_pane' && path !== 'logout') return null
  const name = await serverName($)
  if (!name) return null
  const res = await $.mcp.call(name, path, body)
  const block = res.content[0]
  return { text: block?.type === 'text' && block.text ? block.text : '', isError: Boolean(res.isError) }
}

// The account, unread counts and unread chats the band, the status line and the dashboard show; null while
// the server can't be reached. Change the tag when TelegramSummary changes.
const summary = atom({ plugin: 'unofficial-telegram-client', key: 'summary' } as const, null, { shape: 'summary-2' })

// Where the at-a-glance line shows (hooks/status.tsx); remembered in $.store.
const glance = atom({ plugin: 'unofficial-telegram-client', key: 'glance' } as const, 'band')
// Which new messages raise a note, and the newest one the band shows; the mode is remembered in $.store.
const notify = atom({ plugin: 'unofficial-telegram-client', key: 'notify' } as const, 'mentions')
const news = atom({ plugin: 'unofficial-telegram-client', key: 'news' } as const, null, { shape: 'news-1' })

// Caches of one account's things (hooks/pictures.ts), dropped when the account changes. Plain functions
// with no $, registered once when their module loads (pictures.ts imports this file, not the reverse).
const accountForgetters = new Set<() => void>()

/** Runs `forget` whenever the count shows another account than the last one, or none. */
export function onAccountChange(forget: () => void): void {
  accountForgetters.add(forget)
}

/** "12 unread in 3 chats", or null before the first count. */
export function unreadText(s: TelegramSummary): string | null {
  if (!s.isLoggedIn || s.unreadMessages === undefined) return null
  const chats = s.unreadChats ?? 0
  const count =
    s.unreadMessages > 0
      ? `${s.unreadMessages} unread${chats > 1 ? ` in ${chats} chats` : ''}`
      : chats > 0
        ? `${chats} ${chats === 1 ? 'chat' : 'chats'} marked unread`
        : 'no unread'
  return `${count}${s.isStale ? ' (not updated)' : ''}`
}

/** "3 mentions", or null with none. */
export function mentionsText(s: TelegramSummary): string | null {
  const n = s.isLoggedIn ? (s.unreadMentions ?? 0) : 0
  return n > 0 ? `${n} ${n === 1 ? 'mention' : 'mentions'}` : null
}

/** The line after "Telegram · ". */
export function glanceText(s: TelegramSummary): string {
  if (!s.isLoggedIn) return 'not logged in'
  const who = s.account ?? 'logged in'
  return [who, unreadText(s), mentionsText(s)].filter(Boolean).join(' · ')
}

type Answer = {
  logged_in?: boolean
  account?: string
  unread_messages?: number
  unread_chats?: number
  unread_mentions?: number
  chats?: ChatPreview[]
  checked_at?: string
  stale?: boolean
}

/**
 * Asks the server for the account, unread counts and unread chats, and updates the status line where
 * it shows. The server caches the answer and asks Telegram at most about once a minute; `refresh` (the
 * dashboard's) asks sooner, at most every 10 s.
 */
export async function refreshSummary($: EngineInterface, refresh = false): Promise<TelegramSummary | null> {
  const prev = await read($, summary)
  let next: TelegramSummary | null = null
  try {
    const res = await callServer($, 'dashboard', refresh ? { refresh: true } : {})
    if (res && !res.isError) {
      const s = JSON.parse(res.text) as Answer
      next = {
        isLoggedIn: Boolean(s.logged_in),
        account: s.account,
        unreadMessages: s.unread_messages,
        unreadChats: s.unread_chats,
        unreadMentions: s.unread_mentions,
        chats: s.chats,
        checkedAt: s.checked_at,
        isStale: s.stale,
      }
    }
  } catch {
    next = null
  }
  await update($, summary, () => next)
  // A logout, or a login to another account: what was fetched for the last one is dropped.
  if (prev && next && prev.account !== next.account) for (const forget of accountForgetters) forget()
  if ((await read($, glance)) === 'line') $.ui.status(next ? `Telegram · ${glanceText(next)}` : undefined)
  // A note is a courtesy: it never fails a count (callers may not wait for this one).
  await noticeNews($, prev, next).catch(() => undefined)
  return next
}

/**
 * The chats with a message that arrived since the last count, as `mode` picks them: personal chats and
 * new mentions (`mentions`), or every chat listed (`all`). Muted chats are never listed. Nothing on the
 * first count of a session, after a failed one, or when the account changed: it would only be the backlog.
 */
export function newMessages(prev: TelegramSummary | null, next: TelegramSummary | null, mode: NotifyMode): ChatPreview[] {
  if (mode === 'off' || !prev?.isLoggedIn || !next?.isLoggedIn || !prev.checkedAt || prev.account !== next.account) return []
  const since = Date.parse(prev.checkedAt)
  return (next.chats ?? []).filter((c) => {
    const at = c.last?.at
    if (at === undefined || at <= since || c.last?.from === 'You' || c.unread === 0 || c.muted) return false
    const before = prev.chats?.find((p) => p.id === c.id)
    if (before?.last?.at !== undefined && before.last.at >= at) return false
    return mode === 'all' || c.type === 'user' || (c.mentions ?? 0) > (before?.mentions ?? 0)
  })
}

/**
 * Raises a note for new messages: a toast in this window with the chat and the start of the message, a
 * native notification (the person's own channel) naming only the chat, and the band's row with Open.
 * Neither enters the conversation. The band's row goes once its chat has nothing unread.
 */
async function noticeNews($: EngineInterface, prev: TelegramSummary | null, next: TelegramSummary | null): Promise<void> {
  const shown = await read($, news)
  if (shown && next?.isLoggedIn && !next.chats?.some((c) => c.id === shown.chat.id && (c.unread > 0 || c.marked))) {
    await update($, news, () => null)
  }
  const fresh = newMessages(prev, next, await read($, notify))
  const first = fresh[0]
  if (!first?.last) return
  const more = fresh.length - 1
  const who = first.last.from ? `${first.title} · ${first.last.from}` : first.title
  $.ui.toast(`Telegram · ${who}: ${first.last.text}${more ? ` (and ${more} more ${more === 1 ? 'chat' : 'chats'})` : ''}`, { timeoutMs: 8000 })
  void $.ui.notify(more ? `New messages in ${first.title} and ${more} more ${more === 1 ? 'chat' : 'chats'}` : `New message in ${first.title}`, { title: 'Telegram' }).catch(() => undefined)
  const chat = { id: first.id, title: first.title, username: first.username, type: first.type, photo: first.photo }
  await update($, news, (): NewsItem => ({ chat, from: first.last!.from, text: first.last!.text, unread: first.unread, more }))
}

/** Switches which new messages raise a note, and remembers it across sessions. */
export async function setNotify($: EngineInterface, mode: NotifyMode): Promise<void> {
  await update($, notify, () => mode)
  await $.store.set('notify', mode).catch(() => {})
  if (mode === 'off') await update($, news, () => null)
  // A count to compare the next one against, should the band be off and nothing be counting yet.
  else await refreshSummary($)
}

/** Takes the band's new-message row away (× or Open). */
export async function dismissNews($: EngineInterface): Promise<void> {
  await update($, news, () => null)
}

/** Switches where the at-a-glance line shows (hooks/status.tsx), and remembers it across sessions. */
export async function setGlance($: EngineInterface, mode: Glance): Promise<void> {
  await update($, glance, () => mode)
  await $.store.set('glance', mode).catch(() => {})
  if (mode !== 'line') $.ui.status(undefined)
  if (mode !== 'off') await refreshSummary($)
}
