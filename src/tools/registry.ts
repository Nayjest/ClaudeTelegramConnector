// Tool definition helper: access tiers, chat allowlist, uniform results and errors.

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import type { CallToolResult, Tool, ToolAnnotations } from '@modelcontextprotocol/sdk/types.js'
import { Chat, getMarkedPeerId, tl, User } from '@mtcute/core'
import type { InputPeerLike, Peer } from '@mtcute/core'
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
  // Replaces the SDK's tools/list answer (set up by the first registerTool) with a leaner one. The SDK
  // sets its handler only once, so this one stays when tools are added or removed later.
  ctx.server.server.setRequestHandler(ListToolsRequestSchema, () => ({
    tools: registration.defs.filter((def) => registration.handles.has(def.name)).map(listedTool),
  }))
  return [...registration.handles.keys()]
}

const listed = new WeakMap<ToolDef<any>, Tool>()

/**
 * A tool as tools/list shows it. The model reads the name, description and input schema of every
 * tool it is given, so the schema leaves out what tells it nothing: the `$schema` URL, the
 * safe-integer bounds zod adds to every integer, the title repeated in the annotations, and the
 * SDK's `execution` field.
 */
export function listedTool(def: ToolDef<any>): Tool {
  let tool = listed.get(def)
  if (!tool) {
    const { $schema: _url, ...schema } = z.toJSONSchema(z.object(def.input), { io: 'input', target: 'draft-7' }) as Record<string, unknown>
    tool = { name: def.name, title: def.title, description: def.description, inputSchema: slimSchema(schema) as Tool['inputSchema'], annotations: def.annotations }
    listed.set(def, tool)
  }
  return tool
}

function slimSchema(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(slimSchema)
  if (!node || typeof node !== 'object') return node
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(node)) {
    if ((key === 'maximum' || key === 'minimum') && Math.abs(value as number) === Number.MAX_SAFE_INTEGER) continue
    if (key === 'additionalProperties' && value === false) continue
    out[key] = slimSchema(value)
  }
  return out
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

/** The id of a resolved peer; "me" resolves to inputPeerSelf, which carries none. */
async function markedId(client: TelegramClient, input: tl.TypeInputPeer): Promise<number> {
  if (input._ === 'inputPeerSelf') return (await client.storage.self.fetch())?.userId ?? 0
  return getMarkedPeerId(input)
}

/** The chat's id, from the session's cache where it can: a chat seen before costs no request. */
export async function peerId(client: TelegramClient, ref: string): Promise<number> {
  return markedId(client, await client.resolvePeer(parseChat(ref)))
}

/**
 * The user or chat behind a reference. One the session has seen comes from its cache; only an
 * unknown one costs a request (mtcute's getPeer asks Telegram every time).
 */
export async function peerOf(client: TelegramClient, ref: string | InputPeerLike): Promise<Peer> {
  const input = await client.resolvePeer(typeof ref === 'string' ? parseChat(ref) : ref)
  const cached = await client.storage.peers.getCompleteById(await markedId(client, input))
  if (cached) return cached._ === 'user' || cached._ === 'userEmpty' ? new User(cached) : new Chat(cached)
  return client.getPeer(input)
}

/** Refuses a chat that allowed_chats leaves out, as every write tool's `targets` are checked (also the pane's /send). */
export async function checkAllowed(ctx: ToolContext, refs: string[]): Promise<void> {
  const allowed = ctx.config.allowedChats
  if (allowed.length === 0) return
  const client = await ctx.tg.authorized()
  const allowedIds = await resolveAllowed(client, allowed)
  for (const ref of refs) {
    if (allowedIds.has(await peerId(client, ref))) continue
    const peer = await peerOf(client, ref)
    throw new Error(`"${peer.displayName}" isn't in allowed_chats, so this plugin won't change it. The user can add it in /telegram-settings or settings.json.`)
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
            return await peerId(client, ref)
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
  // Waits up to 10 s were already waited out once (TelegramService); a longer one is the user's to hear about.
  if (tl.RpcError.is(e, 'FLOOD_WAIT_%d') || tl.RpcError.is(e, 'FLOOD_PREMIUM_WAIT_%d')) {
    return `Telegram is rate-limiting this account and asks to wait ${waitText(e.seconds)} before this kind of request (${e.text}). Don't retry before then; tell the user.`
  }
  if (tl.RpcError.is(e, 'SLOWMODE_WAIT_%d')) return `This chat has slow mode: the next message can be sent in ${waitText(e.seconds)}.`
  if (tl.RpcError.is(e)) {
    if (e.is('PEER_ID_INVALID') || e.text === 'USERNAME_NOT_OCCUPIED' || e.text === 'USERNAME_INVALID') {
      return `Telegram could not find that chat (${e.text}). Use an @username, or an id returned by list_dialogs or search results.`
    }
    if (e.is('CHAT_WRITE_FORBIDDEN') || e.text === 'CHAT_SEND_PLAIN_FORBIDDEN') {
      return `This account is not allowed to write in that chat (${e.text}).`
    }
    if (e.text === 'MESSAGE_ID_INVALID') return 'No message with that id in this chat.'
    // E.g. a reaction in Saved Messages, where reactions are tags.
    if (e.text === 'PREMIUM_ACCOUNT_REQUIRED') return 'This needs Telegram Premium on this account (PREMIUM_ACCOUNT_REQUIRED). In Saved Messages, reactions are tags, a Premium feature.'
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

function waitText(seconds: number): string {
  return seconds < 120 ? `${seconds} s` : seconds < 7200 ? `${Math.ceil(seconds / 60)} min` : `${Math.ceil(seconds / 3600)} h`
}

/** Shared schema pieces: one short description each, since every tool repeats them. */
export const chatArg = z.string().min(1).describe('@username, t.me link, id, or "me" (Saved Messages).')

export const limitArg = (max: number, dflt: number) => z.number().int().min(1).max(max).default(dflt)

export const cursorArg = z.string().optional().describe('next_cursor of the previous page.')

// No lower bound in the schema: Telegram answers a bad id with MESSAGE_ID_INVALID, which explainError words.
export const msgId = z.number().int()

export const msgIds = (max: number) => z.array(msgId).min(1).max(max)
