// Tools that delete things, change memberships or contacts.
// Registered only when access_level is full.

import { z } from 'zod'

import { formatUser, peerRef } from '../format.ts'
import { chatArg, defineTool, parseChat } from './registry.ts'

const DESTRUCTIVE = { readOnlyHint: false, destructiveHint: true, openWorldHint: true } as const
const ADDITIVE = { readOnlyHint: false, destructiveHint: false, openWorldHint: true } as const

const ONLY_ON_REQUEST = 'Only when the user explicitly asked for this exact action.'

export const fullTools = [
  defineTool({
    name: 'delete_messages',
    title: 'Delete messages',
    description: `Delete messages in a chat, for everyone (default, where Telegram allows it) or only for the user. Cannot be undone. ${ONLY_ON_REQUEST}`,
    tier: 'full',
    annotations: { ...DESTRUCTIVE, idempotentHint: true },
    input: {
      chat: chatArg,
      message_ids: z.array(z.number().int().positive()).min(1).max(100),
      for_everyone: z.boolean().default(true),
    },
    targets: (a) => [a.chat],
    async run(ctx, a) {
      const client = await ctx.tg.authorized()
      await client.deleteMessagesById(parseChat(a.chat), a.message_ids, { revoke: a.for_everyone })
      return { deleted: a.message_ids.length, for_everyone: a.for_everyone }
    },
  }),

  defineTool({
    name: 'leave_chat',
    title: 'Leave group or channel',
    description: `Leave a group or unsubscribe from a channel. ${ONLY_ON_REQUEST}`,
    tier: 'full',
    annotations: { ...DESTRUCTIVE, idempotentHint: true },
    input: { chat: chatArg },
    targets: (a) => [a.chat],
    async run(ctx, a) {
      const client = await ctx.tg.authorized()
      await client.leaveChat(parseChat(a.chat))
      return { left: true }
    },
  }),

  defineTool({
    name: 'join_chat',
    title: 'Join group or channel',
    description: `Join a public group or channel by @username or t.me link, or a private one by invite link (t.me/+...). ${ONLY_ON_REQUEST}`,
    tier: 'full',
    annotations: { ...ADDITIVE, idempotentHint: true },
    input: { chat: z.string().min(1).describe('@username, t.me link or invite link.') },
    async run(ctx, a) {
      const client = await ctx.tg.authorized()
      const ref = /^(https?:\/\/)?t(elegram)?\.me\/(\+|joinchat\/)/.test(a.chat) ? a.chat : parseChat(a.chat)
      const res = await client.joinChat(ref)
      if (res.status === 'ok') return { joined: true, chat: peerRef(res.chat) }
      if (res.status === 'request_sent') return { joined: false, request_sent: true, note: 'The chat admins must approve the join request.' }
      return { joined: false, note: 'This chat requires completing a bot web app to join, which this connector does not support.' }
    },
  }),

  defineTool({
    name: 'block_user',
    title: 'Block or unblock user',
    description: `Block a user (they can no longer message or call the user), or unblock them. ${ONLY_ON_REQUEST}`,
    tier: 'full',
    annotations: { ...DESTRUCTIVE, idempotentHint: true },
    input: { user: chatArg, unblock: z.boolean().default(false) },
    async run(ctx, a) {
      const client = await ctx.tg.authorized()
      if (a.unblock) await client.unblockUser(parseChat(a.user))
      else await client.blockUser(parseChat(a.user))
      return { blocked: !a.unblock }
    },
  }),

  defineTool({
    name: 'create_group',
    title: 'Create group',
    description: `Create a new group with the given title and members. ${ONLY_ON_REQUEST}`,
    tier: 'full',
    annotations: ADDITIVE,
    input: { title: z.string().min(1).max(128), users: z.array(chatArg).min(1).max(50) },
    async run(ctx, a) {
      const client = await ctx.tg.authorized()
      const res = await client.createGroup({ title: a.title, users: a.users.map(parseChat) })
      return { created: peerRef(res.chat), could_not_add: res.missing.length || undefined }
    },
  }),

  defineTool({
    name: 'add_chat_members',
    title: 'Add members to group',
    description: `Add users to a group or channel the user administers. ${ONLY_ON_REQUEST}`,
    tier: 'full',
    annotations: ADDITIVE,
    input: { chat: chatArg, users: z.array(chatArg).min(1).max(50) },
    targets: (a) => [a.chat],
    async run(ctx, a) {
      const client = await ctx.tg.authorized()
      const missing = await client.addChatMembers(parseChat(a.chat), a.users.map(parseChat), {})
      return { added: a.users.length - missing.length, could_not_add: missing.length || undefined }
    },
  }),

  defineTool({
    name: 'add_contact',
    title: 'Add contact',
    description: `Add a Telegram user to the user's contacts under the given name. ${ONLY_ON_REQUEST}`,
    tier: 'full',
    annotations: { ...ADDITIVE, idempotentHint: true },
    input: {
      user: chatArg,
      first_name: z.string().min(1).max(64),
      last_name: z.string().max(64).optional(),
      share_phone: z.boolean().default(false).describe('Also share the user\'s own phone number with this contact.'),
    },
    async run(ctx, a) {
      const client = await ctx.tg.authorized()
      const user = await client.addContact({ userId: parseChat(a.user), firstName: a.first_name, lastName: a.last_name, sharePhone: a.share_phone })
      return { added: formatUser(user) }
    },
  }),

  defineTool({
    name: 'delete_contact',
    title: 'Delete contact',
    description: `Remove users from the user's contacts. ${ONLY_ON_REQUEST}`,
    tier: 'full',
    annotations: { ...DESTRUCTIVE, idempotentHint: true },
    input: { users: z.array(chatArg).min(1).max(50) },
    async run(ctx, a) {
      const client = await ctx.tg.authorized()
      const removed = await client.deleteContacts(a.users.map(parseChat))
      return { removed: removed.map(formatUser) }
    },
  }),
]
