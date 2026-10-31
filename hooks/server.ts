// The mod's way to this plugin's MCP server, shared by the login pane, the
// /telegram-settings pane and the status band.
//
// Calls go over the server's pane channel (src/auth/pane-channel.ts): a local
// HTTP port and token the server leaves in its data folder. The desktop app
// has auto mode's classifier review even a plugin-approved MCP call, and
// refuses every call that didn't come from the model; this channel is not a
// tool call. Where the host names the session (the desktop app), the file is
// found by that id; elsewhere (the terminal) the server says where it is.
//
// Settings and the unread summary go over the channel only: the server has
// no MCP tool for them, so Claude can't change its own settings. The login
// steps and logout fall back to the server's tools where the channel can't be
// reached.

import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { Glance, TelegramSummary } from '../types'

export const TOOL_PREFIX = 'mcp__plugin_unofficial-telegram-client_telegram__'

/** What a server call answered: the tool's result text. */
export type Reply = { text: string; isError: boolean }

type Path = 'login_pane' | 'logout' | 'settings' | 'summary'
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
  if (path === 'settings' || path === 'summary') return null
  const name = await serverName($)
  if (!name) return null
  const res = await $.mcp.call(name, path, body)
  const block = res.content[0]
  return { text: block?.type === 'text' && block.text ? block.text : '', isError: Boolean(res.isError) }
}

// The account and unread count the band, the status line and the /telegram-settings pane show; null while
// the server can't be reached. Change the tag when TelegramSummary changes.
const summary = atom({ plugin: 'unofficial-telegram-client', key: 'summary' } as const, null, { shape: 'summary-1' })

// Where the at-a-glance line shows (hooks/status.tsx); remembered in $.store.
const glance = atom({ plugin: 'unofficial-telegram-client', key: 'glance' } as const, 'band')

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

/** The line after "Telegram · ". */
export function glanceText(s: TelegramSummary): string {
  if (!s.isLoggedIn) return 'not logged in'
  const who = s.account ?? 'logged in'
  const unread = unreadText(s)
  return unread ? `${who} · ${unread}` : who
}

/**
 * Asks the server for the account and unread count, and updates the status line where it shows.
 * The server caches the answer and asks Telegram at most about once a minute.
 */
export async function refreshSummary($: EngineInterface): Promise<TelegramSummary | null> {
  let next: TelegramSummary | null = null
  try {
    const res = await callServer($, 'summary', {})
    if (res && !res.isError) {
      const s = JSON.parse(res.text) as { logged_in?: boolean; account?: string; unread_messages?: number; unread_chats?: number; stale?: boolean }
      next = {
        isLoggedIn: Boolean(s.logged_in),
        account: s.account,
        unreadMessages: s.unread_messages,
        unreadChats: s.unread_chats,
        isStale: s.stale,
      }
    }
  } catch {
    next = null
  }
  await update($, summary, () => next)
  if ((await read($, glance)) === 'line') $.ui.status(next ? `Telegram · ${glanceText(next)}` : undefined)
  return next
}
