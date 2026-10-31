// Tool definition helper: access tiers, chat allowlist, uniform results and errors.

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { CallToolResult, ToolAnnotations } from '@modelcontextprotocol/sdk/types.js'
import { tl } from '@mtcute/core'
import type { InputPeerLike } from '@mtcute/core'
import type { TelegramClient } from '@mtcute/core/client.js'
import { z } from 'zod'

import { describeError } from '../auth/login-server.ts'
import { tierAllows } from '../config.ts'
import type { AccessLevel, Config } from '../config.ts'
import type { TelegramService } from '../telegram/client.ts'
import { unreadSummary } from '../telegram/summary.ts'

export interface ToolContext {
  tg: TelegramService
  config: Config
  server: McpServer
  /** The pane channel's file (auth/pane-channel.ts), once the channel listens. */
  channelFile?: string
}

type Tier = 'always' | AccessLevel

export interface ToolDef<S extends z.ZodRawShape> {
  name: string
  title: string
  description: string
  tier: Tier
  annotations: Omit<ToolAnnotations, 'title'>
  input: S
  /** Chats this call would change; checked against the allowed_chats setting. */
  targets?: (args: z.infer<z.ZodObject<S>>) => string[]
  run: (ctx: ToolContext, args: z.infer<z.ZodObject<S>>) => Promise<unknown>
}

export function defineTool<S extends z.ZodRawShape>(def: ToolDef<S>): ToolDef<S> {
  return def
}

/** What `run` returns for a result with content blocks after its JSON text, such as images. */
export class WithContent {
  readonly data: unknown
  readonly blocks: CallToolResult['content']
  constructor(data: unknown, blocks: CallToolResult['content']) {
    this.data = data
    this.blocks = blocks
  }
}

function textBlock(result: unknown): CallToolResult['content'][number] {
  return { type: 'text', text: typeof result === 'string' ? result : JSON.stringify(result) }
}

interface Registration {
  defs: ToolDef<any>[]
  /** The tools registered now, by name; `remove` takes one off the server's list. */
  handles: Map<string, { remove: () => void } | undefined>
}

const registrations = new WeakMap<McpServer, Registration>()

const allowedNow = (ctx: ToolContext, def: ToolDef<any>) => def.tier === 'always' || tierAllows(ctx.config.accessLevel, def.tier)

export function registerTools(ctx: ToolContext, defs: ToolDef<any>[]): string[] {
  const registration: Registration = { defs, handles: new Map() }
  registrations.set(ctx.server, registration)
  for (const def of defs) {
    // Tools above the configured access level are not registered at all, so Claude never sees them.
    if (allowedNow(ctx, def)) registration.handles.set(def.name, registerTool(ctx, def))
  }
  return [...registration.handles.keys()]
}

/**
 * Brings the registered tools in line with the access level after settings.json changed: adds the
 * tools it now allows and removes the ones it no longer does. The MCP SDK tells the connected app
 * that the list changed. Returns the names added and removed.
 */
export function applyAccessLevel(ctx: ToolContext): { added: string[]; removed: string[] } {
  const registration = registrations.get(ctx.server)
  const added: string[] = []
  const removed: string[] = []
  if (!registration) return { added, removed }
  for (const def of registration.defs) {
    const has = registration.handles.has(def.name)
    if (allowedNow(ctx, def) && !has) {
      registration.handles.set(def.name, registerTool(ctx, def))
      added.push(def.name)
    } else if (!allowedNow(ctx, def) && has) {
      registration.handles.get(def.name)?.remove()
      registration.handles.delete(def.name)
      removed.push(def.name)
    }
  }
  return { added, removed }
}

function registerTool(ctx: ToolContext, def: ToolDef<any>): { remove: () => void } | undefined {
  return ctx.server.registerTool(
    def.name,
    {
      title: def.title,
      description: def.description,
      inputSchema: def.input,
      annotations: { title: def.title, ...def.annotations },
    },
    async (args: Record<string, unknown>): Promise<CallToolResult> => {
      try {
        if (def.targets) await checkAllowed(ctx, def.targets(args))
        const result = await def.run(ctx, args)
        if (result instanceof WithContent) return { content: [textBlock(result.data), ...result.blocks] }
        return { content: [textBlock(result)] }
      } catch (e) {
        return { isError: true, content: [{ type: 'text', text: explainError(e) }] }
      } finally {
        // A call may have read or changed chats: the unread count is worth asking for sooner.
        unreadSummary(ctx.tg).markStale()
      }
    },
  )
}

/** Turns a user-facing chat reference into something mtcute resolves. */
export function parseChat(ref: string): InputPeerLike {
  let s = ref.trim()
  if (/^-?\d+$/.test(s)) return Number(s)
  const link = /^(?:https?:\/\/)?(?:t|telegram)\.me\/([A-Za-z0-9_]{4,})\/?$/.exec(s)
  if (link) return link[1]!
  if (s.startsWith('@')) s = s.slice(1)
  return s
}

async function checkAllowed(ctx: ToolContext, refs: string[]): Promise<void> {
  const allowed = ctx.config.allowedChats
  if (allowed.length === 0) return
  const client = await ctx.tg.authorized()
  const allowedIds = await resolveAllowed(client, allowed)
  for (const ref of refs) {
    const peer = await client.getPeer(parseChat(ref))
    if (!allowedIds.has(peer.id)) {
      throw new Error(
        `"${peer.displayName}" is not in the allowed_chats setting, so this plugin will not change it. If the user wants to allow it, they can add it to allowed_chats in the plugin settings.json (the status tool shows where it is).`,
      )
    }
  }
}

let allowedCache: { key: string; ids: Promise<Set<number>> } | null = null

function resolveAllowed(client: TelegramClient, allowed: string[]): Promise<Set<number>> {
  const key = allowed.join(',')
  if (allowedCache?.key !== key) {
    allowedCache = {
      key,
      ids: Promise.all(
        allowed.map(async (ref) => {
          try {
            return (await client.getPeer(parseChat(ref))).id
          } catch {
            return null
          }
        }),
      ).then((ids) => new Set(ids.filter((id): id is number => id !== null))),
    }
  }
  return allowedCache.ids
}

export function explainError(e: unknown): string {
  if (tl.RpcError.is(e)) {
    if (e.is('PEER_ID_INVALID') || e.text === 'USERNAME_NOT_OCCUPIED' || e.text === 'USERNAME_INVALID') {
      return `Telegram could not find that chat (${e.text}). Use an @username, or an id returned by list_dialogs or search results.`
    }
    if (e.is('CHAT_WRITE_FORBIDDEN') || e.text === 'CHAT_SEND_PLAIN_FORBIDDEN') {
      return `This account is not allowed to write in that chat (${e.text}).`
    }
    if (e.text === 'MESSAGE_ID_INVALID') return 'No message with that id in this chat.'
    if (e.text === 'MESSAGE_NOT_MODIFIED') return 'The message already has this content.'
    if (e.text === 'AUTH_KEY_UNREGISTERED' || e.text === 'SESSION_REVOKED') {
      return 'The Telegram session has ended (logged out from another device?). Call the `login` tool to log in again.'
    }
  }
  const msg = describeError(e)
  if (/peer .* not found|not found in local cache/i.test(msg)) {
    return `${msg}. Numeric ids work only for chats this session has already seen. Call list_dialogs first, or use an @username.`
  }
  return msg
}

/** Shared schema pieces. */
export const chatArg = z
  .string()
  .min(1)
  .describe('Chat, user or channel: "@username", a t.me link, a numeric id from previous results, or "me" for Saved Messages.')

export const limitArg = (max: number, dflt: number) =>
  z.number().int().min(1).max(max).default(dflt).describe(`How many items to return (1-${max}).`)

export const cursorArg = z.string().optional().describe('Pagination cursor: the next_cursor value from a previous result.')
