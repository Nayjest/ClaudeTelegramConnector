// The dashboard's composer (hooks/chats-tab.tsx): the person sends a message from the pane, over the pane
// channel only.
//
// It is the person's own action, typed and sent by them, so it doesn't go through Claude. It is held to
// exactly what send_message is held to: the read-write access level, allowed_chats, sends_per_minute,
// and Telegram's 4096 characters. The text goes as typed, with no formatting parsed. Nothing is ever
// sent without the person pressing Send: the suggested replies (hooks/chats-tab.tsx) only fill the box.

import { tierAllows } from '../config.ts'
import { checkAllowed } from '../tools/registry.ts'
import type { ToolContext } from '../tools/registry.ts'
import { chatBrowser } from './browse.ts'
import { unreadSummary } from './summary.ts'

export const MAX_TEXT = 4096

/** Sends the person's text to a chat (`"me"` for Saved Messages), as a reply where `reply_to` is set. */
export async function sendFromPane(ctx: ToolContext, body: Record<string, unknown>) {
  if (!tierAllows(ctx.config.accessLevel, 'read-write')) {
    throw new Error('Sending needs the read-write or full access level (Settings → Access level).')
  }
  const chat = body.chat === 'me' ? 'me' : typeof body.chat === 'number' && Number.isSafeInteger(body.chat) ? body.chat : null
  if (chat === null) throw new Error('chat must be a numeric chat id or "me".')
  const text = typeof body.text === 'string' ? body.text.trim() : ''
  if (!text) throw new Error('Type a message first.')
  if (text.length > MAX_TEXT) throw new Error(`A message holds at most ${MAX_TEXT} characters; this one has ${text.length}.`)
  const replyTo = body.reply_to
  if (replyTo !== undefined && (typeof replyTo !== 'number' || !Number.isSafeInteger(replyTo) || replyTo < 1)) {
    throw new Error('reply_to must be a message id.')
  }
  await checkAllowed(ctx, [String(chat)])
  const client = await ctx.tg.authorized()
  ctx.tg.checkSendRate()
  const msg = await client.sendText(chat, text, replyTo ? { replyTo: replyTo as number } : {})
  unreadSummary(ctx.tg).markStale()
  return { sent: true, message: chatBrowser(ctx.tg).message(msg.chat.id, msg, new Date()) }
}
