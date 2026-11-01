// Tools that act as the user: send, edit, react, mark read, organise chats.
// Registered only when access_level is read-write or full.

import { realpath, stat } from 'node:fs/promises'
import { isAbsolute, relative } from 'node:path'

import { InputMedia } from '@mtcute/core'
import type { InputText } from '@mtcute/core'
import { html } from '@mtcute/html-parser'
import { md } from '@mtcute/markdown-parser'
import { z } from 'zod'

import { compact, peerRef, sentMessage } from '../format.ts'
import { chatArg, defineTool, msgId, msgIds, parseChat } from './registry.ts'

const WRITE = { readOnlyHint: false, destructiveHint: false, openWorldHint: true } as const

const CONFIRM = "Sent as the user, seen by everyone in the chat: only on the user's request, with recipient and content confirmed."

const formatArg = z
  .enum(['plain', 'markdown', 'html'])
  .default('plain')
  .describe('markdown: **bold**, __italic__, `code`, [link](url).')

function parseText(text: string, format: 'plain' | 'markdown' | 'html'): InputText {
  if (format === 'markdown') return md(text)
  if (format === 'html') return html(text)
  return text
}

function scheduleDate(iso: string | undefined): Date | undefined {
  if (!iso) return undefined
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) throw new Error(`Invalid schedule_at "${iso}". Use ISO 8601 date-time.`)
  if (date.getTime() < Date.now() + 10_000) throw new Error('schedule_at must be in the future.')
  return date
}

/** Whether a file lies in the plugin's data folder, which holds the session's authorization key. */
export async function inDataDir(path: string, dataDir: string): Promise<boolean> {
  const [file, dir] = await Promise.all([realpath(path).catch(() => path), realpath(dataDir).catch(() => dataDir)])
  const rel = process.platform === 'win32' ? relative(dir.toLowerCase(), file.toLowerCase()) : relative(dir, file)
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

/**
 * A local file as mtcute's media inputs take it: `file:` and the path. mtcute reads any other string as a
 * Telegram file id or URL, so a bare path fails ("Unsupported file ID version").
 */
export function localFile(path: string): `file:${string}` {
  return `file:${path}`
}

// The text Claude just wrote is not echoed back: the id, time and chat say it went where it should.
function sent(msg: Parameters<typeof sentMessage>[0]) {
  return { sent: true, message: sentMessage(msg) }
}

export const writeTools = [
  defineTool({
    name: 'send_message',
    title: 'Send message',
    description: `Send a text message to a chat, optionally as a reply, in a forum topic, silently or scheduled. ${CONFIRM}`,
    tier: 'read-write',
    annotations: WRITE,
    input: {
      chat: chatArg,
      text: z.string().min(1).max(4096),
      format: formatArg,
      reply_to: msgId.optional(),
      thread_id: msgId.optional().describe('Forum topic.'),
      silent: z.boolean().optional().describe('No notification sound.'),
      schedule_at: z.string().optional().describe('Send at this ISO 8601 time instead of now.'),
      link_preview: z.boolean().default(true),
    },
    targets: (a) => [a.chat],
    async run(ctx, a) {
      const client = await ctx.tg.authorized()
      ctx.tg.checkSendRate()
      const msg = await client.sendText(parseChat(a.chat), parseText(a.text, a.format), {
        replyTo: a.reply_to,
        threadId: a.thread_id,
        silent: a.silent,
        schedule: scheduleDate(a.schedule_at),
        disableWebPreview: !a.link_preview,
      })
      return sent(msg)
    },
  }),

  defineTool({
    name: 'send_file',
    title: 'Send file',
    description: `Send a file from this computer (photo, video, document, audio) to a chat, with an optional caption. Only files the user named. ${CONFIRM}`,
    tier: 'read-write',
    annotations: WRITE,
    input: {
      chat: chatArg,
      path: z.string().min(1).describe('Absolute path.'),
      caption: z.string().max(4096).optional(),
      format: formatArg,
      send_as: z.enum(['auto', 'document', 'photo']).default('auto').describe('document: uncompressed.'),
      reply_to: msgId.optional(),
      thread_id: msgId.optional(),
      silent: z.boolean().optional(),
    },
    targets: (a) => [a.chat],
    async run(ctx, a) {
      if (!isAbsolute(a.path)) throw new Error('path must be absolute.')
      const info = await stat(a.path).catch(() => null)
      if (!info?.isFile()) throw new Error(`No file at ${a.path}.`)
      if (await inDataDir(a.path, ctx.config.dataDir)) throw new Error("Files in the plugin's data folder (the Telegram session) can't be sent.")
      const client = await ctx.tg.authorized()
      ctx.tg.checkSendRate()
      const file = localFile(a.path)
      const media = a.send_as === 'document' ? InputMedia.document(file) : a.send_as === 'photo' ? InputMedia.photo(file) : InputMedia.auto(file)
      const msg = await client.sendMedia(parseChat(a.chat), media, {
        caption: a.caption ? parseText(a.caption, a.format) : undefined,
        replyTo: a.reply_to,
        threadId: a.thread_id,
        silent: a.silent,
      })
      return sent(msg)
    },
  }),

  defineTool({
    name: 'edit_message',
    title: 'Edit message',
    description: `Change the text of a message the user sent. ${CONFIRM}`,
    tier: 'read-write',
    annotations: { ...WRITE, idempotentHint: true },
    input: { chat: chatArg, message_id: msgId, text: z.string().min(1).max(4096), format: formatArg },
    targets: (a) => [a.chat],
    async run(ctx, a) {
      const client = await ctx.tg.authorized()
      const msg = await client.editMessage({ chatId: parseChat(a.chat), message: a.message_id, text: parseText(a.text, a.format) })
      return { edited: true, message: sentMessage(msg) }
    },
  }),

  defineTool({
    name: 'forward_messages',
    title: 'Forward messages',
    description: `Forward messages from one chat to another. ${CONFIRM}`,
    tier: 'read-write',
    annotations: WRITE,
    input: {
      from_chat: chatArg,
      message_ids: msgIds(20),
      to_chat: chatArg,
      hide_author: z.boolean().optional().describe('As a copy, without "Forwarded from".'),
      silent: z.boolean().optional(),
    },
    targets: (a) => [a.to_chat],
    async run(ctx, a) {
      const client = await ctx.tg.authorized()
      ctx.tg.checkSendRate(a.message_ids.length)
      const msgs = await client.forwardMessagesById({
        fromChatId: parseChat(a.from_chat),
        toChatId: parseChat(a.to_chat),
        messages: a.message_ids,
        noAuthor: a.hide_author,
        silent: a.silent,
      })
      return compact({ forwarded: msgs.length, chat: peerRef(msgs[0]?.chat), message_ids: msgs.map((m) => m.id) })
    },
  }),

  defineTool({
    name: 'react',
    title: 'React to message',
    description: "Set the user's reaction (an emoji such as 👍 ❤️ 🔥) on a message, or remove it. Visible to the chat.",
    tier: 'read-write',
    annotations: { ...WRITE, idempotentHint: true },
    input: {
      chat: chatArg,
      message_id: msgId,
      emoji: z.string().max(16).optional().describe('Omit to remove.'),
    },
    targets: (a) => [a.chat],
    async run(ctx, a) {
      const client = await ctx.tg.authorized()
      await client.sendReaction({ chatId: parseChat(a.chat), message: a.message_id, emoji: a.emoji ?? null })
      return { reacted: a.emoji ?? null }
    },
  }),

  defineTool({
    name: 'mark_read',
    title: 'Mark chat as read',
    description: 'Mark a chat read, up to max_id or all of it. Senders see read receipts: only when the user asks.',
    tier: 'read-write',
    annotations: { ...WRITE, idempotentHint: true },
    input: { chat: chatArg, max_id: msgId.optional() },
    targets: (a) => [a.chat],
    async run(ctx, a) {
      const client = await ctx.tg.authorized()
      await client.readHistory(parseChat(a.chat), { maxId: a.max_id, clearMentions: true })
      return { marked_read: true }
    },
  }),

  defineTool({
    name: 'set_draft',
    title: 'Save draft',
    description: "Save a draft in a chat's input field, not sent, for the user to review and send from any Telegram app. Empty text clears it. The safe way to prepare a message.",
    tier: 'read-write',
    annotations: { ...WRITE, idempotentHint: true },
    input: { chat: chatArg, text: z.string().max(4096), reply_to: msgId.optional() },
    targets: (a) => [a.chat],
    async run(ctx, a) {
      const client = await ctx.tg.authorized()
      await client.saveDraft(
        parseChat(a.chat),
        a.text ? { message: a.text, replyTo: a.reply_to ? { _: 'inputReplyToMessage', replyToMsgId: a.reply_to } : undefined } : null,
      )
      return { draft_saved: Boolean(a.text) }
    },
  }),

  defineTool({
    name: 'pin_message',
    title: 'Pin or unpin message',
    description: 'Pin a message in a chat, or unpin it. In groups this needs admin rights.',
    tier: 'read-write',
    annotations: { ...WRITE, idempotentHint: true },
    input: {
      chat: chatArg,
      message_id: msgId,
      unpin: z.boolean().optional(),
      notify: z.boolean().optional().describe('Notify members.'),
    },
    targets: (a) => [a.chat],
    async run(ctx, a) {
      const client = await ctx.tg.authorized()
      const params = { chatId: parseChat(a.chat), message: a.message_id }
      if (a.unpin) await client.unpinMessage(params)
      else await client.pinMessage({ ...params, notify: a.notify })
      return { pinned: !a.unpin }
    },
  }),

  defineTool({
    name: 'archive_chat',
    title: 'Archive or unarchive chat',
    description: "Move a chat to the archive, or back. Only changes the user's own chat list.",
    tier: 'read-write',
    annotations: { ...WRITE, idempotentHint: true, openWorldHint: false },
    input: { chat: chatArg, archived: z.boolean().default(true) },
    targets: (a) => [a.chat],
    async run(ctx, a) {
      const client = await ctx.tg.authorized()
      if (a.archived) await client.archiveChats(parseChat(a.chat))
      else await client.unarchiveChats(parseChat(a.chat))
      return { archived: a.archived }
    },
  }),

  defineTool({
    name: 'mute_chat',
    title: 'Mute or unmute chat',
    description: "Mute a chat's notifications for some hours or forever, or unmute it. Only affects the user's own notifications.",
    tier: 'read-write',
    annotations: { ...WRITE, idempotentHint: true, openWorldHint: false },
    input: {
      chat: chatArg,
      mute_hours: z.number().min(0).optional().describe('0 unmutes; omit for forever.'),
    },
    targets: (a) => [a.chat],
    async run(ctx, a) {
      const client = await ctx.tg.authorized()
      const peer = await client.resolvePeer(parseChat(a.chat))
      const muteUntil = a.mute_hours === 0 ? 0 : a.mute_hours ? Math.floor(Date.now() / 1000 + a.mute_hours * 3600) : 2 ** 31 - 1
      await client.call({
        _: 'account.updateNotifySettings',
        peer: { _: 'inputNotifyPeer', peer },
        settings: { _: 'inputPeerNotifySettings', muteUntil },
      })
      return { muted: muteUntil !== 0, until: muteUntil && muteUntil < 2 ** 31 - 1 ? new Date(muteUntil * 1000).toISOString() : undefined }
    },
  }),
]
