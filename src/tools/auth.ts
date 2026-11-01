// Login, logout and status tools. Always registered, whatever the access level.

import { randomUUID } from 'node:crypto'

import type { TelegramClient } from '@mtcute/core/client.js'
import qrcode from 'qrcode-generator'
import { z } from 'zod'

import { loginInSession } from '../auth/in-session.ts'
import type { FormSchema } from '../auth/in-session.ts'
import { LoginServer } from '../auth/login-server.ts'
import { openInBrowser } from '../auth/open-browser.ts'
import type { PaneReply } from '../auth/pane-channel.ts'
import { compact } from '../format.ts'
import type { LogoutResult } from '../telegram/client.ts'
import { chatHistory, listChats, pictureOf, searchTelegram } from '../telegram/browse.ts'
import { checkFile, reactFromPane, sendFileFromPane, sendFromPane } from '../telegram/compose.ts'
import { markChatRead } from '../telegram/dashboard.ts'
import { chatInfoOf, profileOf } from '../telegram/details.ts'
import { folderChips } from '../telegram/folders.ts'
import { unreadSummary } from '../telegram/summary.ts'
import { defineTool, explainError } from './registry.ts'
import type { ToolContext } from './registry.ts'
import { saveSettingsChange, settingsView } from './settings.ts'

let loginServer: LoginServer | null = null

async function accountSummary(ctx: ToolContext) {
  const me = await ctx.tg.me()
  return {
    logged_in: true,
    account: compact({ id: me.id, name: me.displayName, username: me.username ?? undefined }),
    access_level: ctx.config.accessLevel,
    settings_file: ctx.config.settingsFile,
    test_servers: ctx.config.testServers || undefined,
  }
}

interface Dialogs {
  form: boolean
  url: boolean
}

/** Which elicitation modes the connected app declared. An empty object means form only (MCP spec). */
function supportedDialogs(ctx: ToolContext): Dialogs {
  const elicitation = ctx.server.server.getClientCapabilities()?.elicitation as Record<string, unknown> | undefined
  if (!elicitation) return { form: false, url: false }
  const keys = Object.keys(elicitation)
  return { form: keys.length === 0 || 'form' in elicitation, url: 'url' in elicitation }
}

const DIALOG_TIMEOUT_MS = 10 * 60_000
/** A decline faster than this came from the app, not from a person. */
const AUTO_DECLINE_MS = 2_000

/** Thrown when the app answers a dialog before anyone could have seen it. */
class DialogsUnavailable extends Error {}

async function formDialog(ctx: ToolContext, message: string, schema: FormSchema): Promise<Record<string, unknown> | null> {
  const started = Date.now()
  const res = await ctx.server.server.elicitInput(
    { mode: 'form', message, requestedSchema: schema as never },
    { timeout: DIALOG_TIMEOUT_MS },
  )
  if (res.action === 'accept') return res.content ?? {}
  if (Date.now() - started < AUTO_DECLINE_MS) throw new DialogsUnavailable()
  return null
}

/** The connected app and the dialogs it supports, reported to help diagnose login on each surface. */
function appInfo(ctx: ToolContext): string {
  const client = ctx.server.server.getClientVersion()
  const d = supportedDialogs(ctx)
  const dialogs = d.form && d.url ? 'form+url' : d.form ? 'form' : d.url ? 'url' : 'none'
  return `${client?.name ?? 'unknown'} ${client?.version ?? ''} (dialogs: ${dialogs})`.replace('  ', ' ')
}

const PAGE_WAIT_MS = 5 * 60_000

async function startPage(ctx: ToolContext, client: TelegramClient, mode: 'qr' | 'password'): Promise<LoginServer> {
  loginServer?.stop()
  loginServer = watchLogin(ctx, new LoginServer(client))
  await loginServer.start(mode)
  return loginServer
}

/** The login flow behind the in-session login pane: no web page, driven through `login_pane`. */
async function paneFlow(ctx: ToolContext): Promise<LoginServer> {
  if (loginServer?.active) return loginServer
  loginServer = watchLogin(ctx, new LoginServer(await ctx.tg.loginClient()))
  await loginServer.start('qr', { http: false })
  return loginServer
}

/** Once logged in, the client drops the update stream it took for the login (TelegramService.loginClient). */
function watchLogin(ctx: ToolContext, page: LoginServer): LoginServer {
  void page.done.then(() => ctx.tg.loginDone())
  return page
}

/** The QR code both as SVG (desktop) and as rows of 0/1 modules (terminal block characters). */
function qrImage(url: string): { svg: string; rows: string[] } {
  const qr = qrcode(0, 'M')
  qr.addData(url)
  qr.make()
  const n = qr.getModuleCount()
  const rows: string[] = []
  for (let r = 0; r < n; r++) {
    let row = ''
    for (let c = 0; c < n; c++) row += qr.isDark(r, c) ? '1' : '0'
    rows.push(row)
  }
  return { svg: qr.createSvgTag({ cellSize: 6, margin: 3, scalable: true }), rows }
}

async function paneState(page: LoginServer) {
  const { qrUrl, qrSvg: _pageSvg, ...state } = page.snapshot()
  return { ...state, qr: qrUrl ? qrImage(qrUrl) : undefined }
}

/**
 * Puts the login page in front of the user: through the app's own "open
 * link?" dialog where supported, otherwise by opening the default browser.
 */
async function showPage(ctx: ToolContext, page: LoginServer, mode: 'qr' | 'password', dialogs: Dialogs) {
  const message =
    mode === 'password'
      ? 'Your Telegram account has two-step verification. Enter its password on the page that opens. It runs only on this computer, and Claude does not see it.'
      : 'Scan the QR code on the page that opens with Telegram on your phone (Settings → Devices → Link Desktop Device). It runs only on this computer.'
  if (dialogs.url) {
    const elicitationId = randomUUID()
    const started = Date.now()
    const res = await ctx.server.server
      .elicitInput({ mode: 'url', message, url: page.url, elicitationId }, { timeout: DIALOG_TIMEOUT_MS })
      .catch(() => null)
    if (res?.action === 'accept') return { shown: true as const, elicitationId }
    // Some apps declare URL dialogs but answer "decline" without showing anything
    // (seen in the Claude Desktop Code tab, Claude Code 2.1.309). Nobody can read
    // and decline a prompt that fast, so treat it as "no dialog" and open the browser.
    if (res && Date.now() - started > AUTO_DECLINE_MS) return { shown: false as const, declined: true }
  }
  if (await openInBrowser(page.url)) return { shown: true as const }
  return { shown: false as const, declined: false }
}

/** Waits for the user to finish on the page, so the login tool itself returns the result. */
async function waitForPage(ctx: ToolContext, page: LoginServer, elicitationId?: string, inPane = false) {
  const outcome = await Promise.race([page.ended, sleep(PAGE_WAIT_MS).then(() => 'waiting' as const)])
  if (outcome === 'expired') {
    return { logged_in: false, cancelled: true, note: 'The user closed the login without finishing. Only try again if they ask.' }
  }
  if (outcome === 'waiting' && inPane) {
    return {
      logged_in: false,
      login_pane_open: true,
      next_step: 'The QR code is still in the "Telegram login" pane. Ask the user to scan it with Telegram on their phone, then call `status` with wait_seconds: 120.',
    }
  }
  if (outcome === 'waiting') {
    return {
      logged_in: false,
      login_page: page.url,
      next_step: 'The user has not finished yet. Show them the link in case the page was closed, then call `status` with wait_seconds: 120.',
    }
  }
  if (elicitationId) {
    await ctx.server.server.notification({ method: 'notifications/elicitation/complete', params: { elicitationId } }).catch(() => {})
  }
  return accountSummary(ctx)
}

function linkResult(ctx: ToolContext, page: LoginServer, mode: 'qr' | 'password') {
  return {
    logged_in: false,
    login_page: page.url,
    instructions:
      mode === 'password'
        ? 'Ask the user to open this link and enter their two-step verification password there. The link works for 15 minutes.'
        : 'Ask the user to open this link and scan the QR code with Telegram on their phone (or log in with their phone number on the same page). The link works for 15 minutes.',
    next_step: 'Show the link as a clickable link, then immediately call `status` with wait_seconds: 120.',
    app: appInfo(ctx),
  }
}

/**
 * Puts a logout result into words: one short line, more only where the person has something to do.
 * The details stay in the fields. Throws while the session file still grants access.
 */
export function logoutSummary(r: LogoutResult, sessionFile: string, account?: string) {
  if (r.local === 'failed') {
    throw new Error(
      `The session file ${sessionFile} could not be removed (${r.localError}) and still grants access to the account. Ask the user to close other Claude windows or apps that use this plugin, then call \`logout\` again, or to delete the file.`,
    )
  }
  const who = account ? `Telegram account ${account}` : 'Telegram'
  const unconfirmed = r.telegram === 'unreachable'
  let summary = `Logged out of ${who}.`
  if (r.telegram === 'not_logged_in' && r.local === 'absent') summary = 'No Telegram account was logged in.'
  if (unconfirmed) {
    summary = `Logged out of ${who} on this computer. Telegram didn't confirm it (${r.telegramError}), so this device may still be listed under Settings → Devices.`
  }
  return {
    logged_in: false,
    account,
    telegram_session: r.telegram,
    local_session: r.local,
    summary,
    action_needed: unconfirmed ? 'Tell the user they can end the session in Telegram under Settings → Devices.' : undefined,
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms).unref())

/** The logged-in account as `@username` (or its name) for the logout line; undefined when Telegram doesn't say within 5 s. */
async function accountName(ctx: ToolContext): Promise<string | undefined> {
  try {
    if (!(await ctx.tg.self())) return undefined
    const me = await Promise.race([ctx.tg.me(), sleep(5000).then(() => null)])
    return me ? (me.username ? `@${me.username}` : me.displayName) : undefined
  } catch {
    return undefined
  }
}

// 'channel' answers where this server's pane channel file is, for a host that names no session (the terminal).
export const PANE_ACTIONS = ['start', 'state', 'use_phone', 'use_qr', 'phone', 'code', 'password', 'cancel', 'channel'] as const
export type PaneAction = (typeof PANE_ACTIONS)[number]

/** One step of the login pane: `login_pane`'s body, also reached through the pane channel. */
export async function paneStep(ctx: ToolContext, action: PaneAction, value?: string) {
  if (action === 'channel') return { channel_file: ctx.channelFile ?? null }
  if (await ctx.tg.self()) {
    const me = await ctx.tg.me()
    return { stage: 'done', account: me.username ? `${me.displayName} (@${me.username})` : me.displayName }
  }
  if (action === 'cancel') {
    loginServer?.stop()
    return { stage: 'expired' }
  }
  const page = action === 'start' || !loginServer?.active ? await paneFlow(ctx) : loginServer
  if (action !== 'start' && action !== 'state') await page.act(action, value)
  return paneState(page)
}

/** `logout`'s body, also reached through the pane channel by /telegram-logout. */
export async function logOut(ctx: ToolContext) {
  loginServer?.stop()
  loginServer = null
  const account = await accountName(ctx)
  return logoutSummary(await ctx.tg.logout(), ctx.config.sessionFile, account)
}

/** A request on the pane channel, run as the matching tool would: its result text, or null for an unknown path. */
export async function paneRequest(ctx: ToolContext, path: string, body: Record<string, unknown>): Promise<PaneReply | null> {
  let run: () => Promise<unknown>
  if (path === '/login_pane') {
    const { action, value } = body
    if (!PANE_ACTIONS.includes(action as PaneAction)) return { isError: true, text: `Unknown action: ${String(action)}` }
    if (value !== undefined && (typeof value !== 'string' || value.length > 256)) return { isError: true, text: 'value must be a string of up to 256 characters.' }
    run = () => paneStep(ctx, action as PaneAction, value as string | undefined)
  } else if (path === '/logout') {
    run = () => logOut(ctx)
  } else if (path === '/settings') {
    const { set } = body
    if (set !== undefined && (!set || typeof set !== 'object' || Array.isArray(set))) return { isError: true, text: 'set must be an object of settings.' }
    run = async () => (set === undefined ? settingsView(ctx) : saveSettingsChange(ctx, set))
  } else if (path === '/dashboard') {
    run = () => unreadSummary(ctx.tg).dashboard(body.refresh === true)
  } else if (path === '/mark_read') {
    run = () => markChatRead(ctx, body.chat)
  } else if (path === '/chats') {
    run = () => listChats(ctx, body)
  } else if (path === '/history') {
    run = () => chatHistory(ctx, body)
  } else if (path === '/search') {
    run = () => searchTelegram(ctx, body)
  } else if (path === '/picture') {
    run = () => pictureOf(ctx, body)
  } else if (path === '/profile') {
    run = () => profileOf(ctx, body)
  } else if (path === '/chat_info') {
    run = () => chatInfoOf(ctx, body)
  } else if (path === '/send') {
    run = () => sendFromPane(ctx, body)
  } else if (path === '/folders') {
    run = async () => folderChips(await ctx.tg.authorized())
  } else if (path === '/react') {
    run = () => reactFromPane(ctx, body)
  } else if (path === '/file') {
    run = () => checkFile(ctx, body)
  } else if (path === '/send_file') {
    run = () => sendFileFromPane(ctx, body)
  } else {
    return null
  }
  try {
    const result = await run()
    return { isError: false, text: typeof result === 'string' ? result : JSON.stringify(result) }
  } catch (e) {
    return { isError: true, text: explainError(e) }
  }
}

export const authTools = [
  defineTool({
    name: 'status',
    title: 'Telegram connection status',
    description: 'Whether a Telegram account is logged in and which, the access level and the settings.json path. wait_seconds first waits for a login started by `login`.',
    tier: 'always',
    annotations: { readOnlyHint: true, openWorldHint: true },
    input: {
      wait_seconds: z.number().int().min(0).max(120).optional(),
    },
    async run(ctx, { wait_seconds }) {
      if (wait_seconds && loginServer?.active) {
        await Promise.race([loginServer.done, new Promise((r) => setTimeout(r, wait_seconds * 1000))])
      }
      if (await ctx.tg.self()) return accountSummary(ctx)
      return {
        logged_in: false,
        app: appInfo(ctx),
        login_in_progress: loginServer?.active ? { url: loginServer.url, step: loginServer.stage } : undefined,
        next_step: 'Call the `login` tool.',
      }
    },
  }),

  defineTool({
    name: 'login',
    title: 'Log in to Telegram',
    description:
      "Log in to the user's Telegram account: they scan a QR code with Telegram on their phone, in the login pane or on a local page this opens. Returns the account once done. Never ask for a phone number, code or password in the chat.",
    tier: 'always',
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    input: {
      pane: z.boolean().optional().describe('Set only by the login pane.'),
    },
    async run(ctx, { pane }) {
      if (await ctx.tg.self()) return { ...(await accountSummary(ctx)), note: 'Already logged in.' }

      // The plugin's mod shows the login inside Claude Code's own window and set `pane`.
      if (pane) {
        const page = await paneFlow(ctx)
        return waitForPage(ctx, page, undefined, true)
      }

      const dialogs = supportedDialogs(ctx)
      const client = await ctx.tg.loginClient()
      console.error(`login: app ${appInfo(ctx)}`)

      // QR login first: the user only scans, with nothing to type.
      const page = await startPage(ctx, client, 'qr')
      const shown = await showPage(ctx, page, 'qr', dialogs)
      if (shown.shown) return waitForPage(ctx, page, shown.elicitationId)
      if (shown.declined) {
        return { logged_in: false, cancelled: true, login_page: page.url, note: 'The user declined the "open link" prompt. Mention that they can still open the login_page link themselves; do not retry unless they ask.' }
      }

      // No way to open the page here (e.g. a remote machine). Apps with form dialogs can still log in by phone number.
      if (!dialogs.form) return linkResult(ctx, page, 'qr')
      page.stop()
      let result
      try {
        result = await loginInSession(client, (message, schema) => formDialog(ctx, message, schema))
      } catch (e) {
        if (e instanceof DialogsUnavailable) return linkResult(ctx, await startPage(ctx, client, 'qr'), 'qr')
        throw e
      }
      switch (result.status) {
        case 'done':
          ctx.tg.loginDone()
          return accountSummary(ctx)
        case 'cancelled':
          return { logged_in: false, cancelled: true, note: 'The user closed the login dialog. Only try again if they ask.' }
        case 'failed':
          throw new Error(`Login failed: ${result.error}`)
        case 'need_password': {
          const passwordPage = await startPage(ctx, client, 'password')
          return linkResult(ctx, passwordPage, 'password')
        }
      }
    },
  }),

  defineTool({
    name: 'login_pane',
    title: 'Telegram login pane (internal)',
    description: "Internal to this plugin's login pane, which shows the QR code through it. Never call it; use `login`.",
    tier: 'always',
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    input: {
      action: z.enum(PANE_ACTIONS),
      value: z.string().max(256).optional(),
    },
    run: (ctx, { action, value }) => paneStep(ctx, action, value),
  }),

  defineTool({
    name: 'logout',
    title: 'Log out of Telegram',
    description:
      "Log out and disconnect: ends the session on Telegram's side (gone from Settings → Devices) and removes it from this computer. Pass the summary on. Only when the user asks to log out or disconnect.",
    tier: 'always',
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
    input: {},
    run: (ctx) => logOut(ctx),
  }),
]
