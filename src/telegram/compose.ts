// The dashboard's own writes (hooks/chats-tab.tsx): the person sends a message or a file, or reacts, from
// the pane, over the pane channel only.
//
// Each is the person's own action, typed or pressed by them, so it doesn't go through Claude. Each is
// held to exactly what the matching tool (send_message, send_file, react) is held to: the read-write
// access level and allowed_chats, and for sends sends_per_minute. Text goes as typed, with no formatting
// parsed. Nothing is ever sent without the person pressing Send: the suggested replies
// (hooks/chats-tab.tsx) only fill the box, and a file is sent only after /file showed its name and size
// and the person confirmed that very file.

import { stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, extname, isAbsolute, join, resolve } from 'node:path'

import { InputMedia } from '@mtcute/core'

import { tierAllows } from '../config.ts'
import { checkAllowed } from '../tools/registry.ts'
import type { ToolContext } from '../tools/registry.ts'
import { inDataDir, localFile } from '../tools/write.ts'
import { chatBrowser, reactionsOf } from './browse.ts'
import { unreadSummary } from './summary.ts'

export const MAX_TEXT = 4096
/** Telegram's caption limit without Premium. */
export const MAX_CAPTION = 1024
/** The pane sends files up to this size; Claude's send_file has no cap of its own. */
export const MAX_FILE_BYTES = 50 * 1024 * 1024
/** The reactions the pane offers; any Telegram accepts for the chat may be removed or repeated. */
export const PANE_REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🔥', '👏'] as const

const PHOTO = new Set(['.jpg', '.jpeg', '.png', '.webp'])
const VIDEO = new Set(['.mp4', '.mov', '.m4v', '.webm'])

function writable(ctx: ToolContext, what: string): void {
  if (!tierAllows(ctx.config.accessLevel, 'read-write')) {
    throw new Error(`${what} needs the read-write or full access level (Settings → Access level).`)
  }
}

/** The chat a pane write names: a numeric id, or `"me"` for Saved Messages. */
function paneChat(value: unknown): number | 'me' {
  if (value === 'me') return 'me'
  if (typeof value === 'number' && Number.isSafeInteger(value)) return value
  throw new Error('chat must be a numeric chat id or "me".')
}

function messageId(value: unknown, name: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) throw new Error(`${name} must be a message id.`)
  return value
}

/** Sends the person's text to a chat (`"me"` for Saved Messages), as a reply where `reply_to` is set. */
export async function sendFromPane(ctx: ToolContext, body: Record<string, unknown>) {
  writable(ctx, 'Sending')
  const chat = paneChat(body.chat)
  const text = typeof body.text === 'string' ? body.text.trim() : ''
  if (!text) throw new Error('Type a message first.')
  if (text.length > MAX_TEXT) throw new Error(`A message holds at most ${MAX_TEXT} characters; this one has ${text.length}.`)
  const replyTo = body.reply_to === undefined ? undefined : messageId(body.reply_to, 'reply_to')
  await checkAllowed(ctx, [String(chat)])
  const client = await ctx.tg.authorized()
  ctx.tg.checkSendRate()
  const msg = await client.sendText(chat, text, replyTo ? { replyTo } : {})
  unreadSummary(ctx.tg).markStale()
  return { sent: true, message: chatBrowser(ctx.tg).use(client).message(msg.chat.id, msg, new Date()) }
}

/** Sets the person's reaction on a message, or removes it (`emoji: null`); answers the message's reactions. */
export async function reactFromPane(ctx: ToolContext, body: Record<string, unknown>) {
  writable(ctx, 'Reacting')
  const chat = paneChat(body.chat)
  const message = messageId(body.message, 'message')
  const emoji = body.emoji
  if (emoji !== null && (typeof emoji !== 'string' || !emoji || emoji.length > 16)) throw new Error('emoji must be an emoji, or null to remove.')
  await checkAllowed(ctx, [String(chat)])
  const client = await ctx.tg.authorized()
  const updated = await client.sendReaction({ chatId: chat, message, emoji })
  // Telegram may answer with no edited message; then the message is read back once.
  const msg = updated ?? (await client.getMessages(chat, [message]))[0]
  return { reactions: msg ? reactionsOf(msg) : [] }
}

/** A path as typed: quotes taken off, `~` for the home folder; absolute, or an error. */
export function typedPath(value: unknown): string {
  let p = typeof value === 'string' ? value.trim() : ''
  if (p.length >= 2 && /^(["']).*\1$/.test(p)) p = p.slice(1, -1).trim()
  if (!p) throw new Error('Type the path of a file.')
  if (p.length > 1024) throw new Error('That path is too long.')
  if (p === '~' || p.startsWith('~/') || p.startsWith('~\\')) p = join(homedir(), p.slice(1))
  if (!isAbsolute(p)) throw new Error('Type the whole path, from the drive or /, or from ~ (your home folder).')
  return resolve(p)
}

/** Checks a file the person typed the path of, for the confirmation: its name, size and kind. Sends nothing. */
export async function checkFile(ctx: ToolContext, body: Record<string, unknown>) {
  const path = typedPath(body.path)
  const info = await stat(path).catch(() => null)
  if (!info) throw new Error(`No file at ${path}.`)
  if (!info.isFile()) throw new Error(`${path} is a folder, not a file.`)
  if (await inDataDir(path, ctx.config.dataDir)) throw new Error("Files in the plugin's data folder (the Telegram session) can't be sent.")
  if (info.size === 0) throw new Error(`${basename(path)} is empty.`)
  if (info.size > MAX_FILE_BYTES) {
    throw new Error(`${basename(path)} is ${megabytes(info.size)}; the pane sends files up to ${megabytes(MAX_FILE_BYTES)}. Ask Claude to send it instead.`)
  }
  const ext = extname(path).toLowerCase()
  return { path, name: basename(path), size: info.size, kind: PHOTO.has(ext) ? 'photo' : VIDEO.has(ext) ? 'video' : 'file' }
}

/** Sends the file the person confirmed: the same path and size /file showed them, with an optional caption. */
export async function sendFileFromPane(ctx: ToolContext, body: Record<string, unknown>) {
  writable(ctx, 'Sending')
  const chat = paneChat(body.chat)
  const caption = typeof body.caption === 'string' ? body.caption.trim() : ''
  if (body.caption !== undefined && typeof body.caption !== 'string') throw new Error('caption must be text.')
  if (caption.length > MAX_CAPTION) throw new Error(`A caption holds at most ${MAX_CAPTION} characters; this one has ${caption.length}.`)
  const replyTo = body.reply_to === undefined ? undefined : messageId(body.reply_to, 'reply_to')
  const file = await checkFile(ctx, { path: body.path })
  // The file must be the one the person saw and confirmed, not one written there since.
  if (body.size !== file.size) throw new Error(`${file.name} changed since you chose it; choose it again.`)
  await checkAllowed(ctx, [String(chat)])
  const client = await ctx.tg.authorized()
  ctx.tg.checkSendRate()
  const msg = await client.sendMedia(chat, InputMedia.auto(localFile(file.path)), { ...(caption ? { caption } : {}), ...(replyTo ? { replyTo } : {}) })
  unreadSummary(ctx.tg).markStale()
  return { sent: true, message: chatBrowser(ctx.tg).use(client).message(msg.chat.id, msg, new Date()) }
}

function megabytes(bytes: number): string {
  return `${(bytes / 1024 / 1024).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`
}
