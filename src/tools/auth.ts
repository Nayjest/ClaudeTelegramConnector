// Login, logout and status tools. Always registered, whatever the access level.

import { randomUUID } from 'node:crypto'

import type { TelegramClient } from '@mtcute/core/client.js'
import { z } from 'zod'

import { loginInSession } from '../auth/in-session.ts'
import type { FormSchema } from '../auth/in-session.ts'
import { LoginServer } from '../auth/login-server.ts'
import { openInBrowser } from '../auth/open-browser.ts'
import { formatUser } from '../format.ts'
import { defineTool } from './registry.ts'
import type { ToolContext } from './registry.ts'

let loginServer: LoginServer | null = null

async function accountSummary(ctx: ToolContext) {
  const me = await ctx.tg.me()
  return {
    logged_in: true,
    account: formatUser(me),
    access_level: ctx.config.accessLevel,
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

async function startPage(client: TelegramClient, mode: 'qr' | 'password'): Promise<LoginServer> {
  loginServer?.stop()
  loginServer = new LoginServer(client)
  await loginServer.start(mode)
  return loginServer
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
async function waitForPage(ctx: ToolContext, page: LoginServer, elicitationId?: string) {
  const finished = await Promise.race([page.done.then(() => true), sleep(PAGE_WAIT_MS).then(() => false)])
  if (!finished) {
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

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms).unref())

export const authTools = [
  defineTool({
    name: 'status',
    title: 'Telegram connection status',
    description:
      'Check whether a Telegram account is logged in, which account it is, and the access level set in the plugin settings. With wait_seconds, first waits for a login started with the `login` tool to finish.',
    tier: 'always',
    annotations: { readOnlyHint: true, openWorldHint: true },
    input: {
      wait_seconds: z.number().int().min(0).max(120).default(0).describe('Wait up to this long for a pending browser login to finish.'),
    },
    async run(ctx, { wait_seconds }) {
      if (wait_seconds > 0 && loginServer?.active) {
        await Promise.race([loginServer.done, new Promise((r) => setTimeout(r, wait_seconds * 1000))])
      }
      if (await ctx.tg.self()) return { ...(await accountSummary(ctx)), app: appInfo(ctx) }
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
      'Log in to the user\'s Telegram account. Opens a one-time login page on this computer, through the app\'s "open link" dialog or the default browser. The user scans a QR code with Telegram on their phone, or uses their phone number there. Waits for the login and returns the account. Never ask the user to type a phone number, code or password into the chat.',
    tier: 'always',
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    input: {},
    async run(ctx) {
      if (await ctx.tg.self()) return { ...(await accountSummary(ctx)), note: 'Already logged in.' }

      const dialogs = supportedDialogs(ctx)
      const client = await ctx.tg.client()
      console.error(`login: app ${appInfo(ctx)}`)

      // QR login first: the user only scans, with nothing to type.
      const page = await startPage(client, 'qr')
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
        result = await loginInSession(client, (message, schema) => formDialog(ctx, message, schema), { allowQr: false })
      } catch (e) {
        if (e instanceof DialogsUnavailable) return linkResult(ctx, await startPage(client, 'qr'), 'qr')
        throw e
      }
      switch (result.status) {
        case 'done':
          return accountSummary(ctx)
        case 'cancelled':
          return { logged_in: false, cancelled: true, note: 'The user closed the login dialog. Only try again if they ask.' }
        case 'failed':
          throw new Error(`Login failed: ${result.error}`)
        case 'use_page':
          return linkResult(ctx, await startPage(client, 'qr'), 'qr')
        case 'need_password': {
          const passwordPage = await startPage(client, 'password')
          return linkResult(ctx, passwordPage, 'password')
        }
      }
    },
  }),

  defineTool({
    name: 'logout',
    title: 'Log out of Telegram',
    description:
      'Log the connected account out: ends this session on Telegram\'s side (it disappears from Settings → Devices) and deletes the local session file. Only when the user asks to log out or disconnect.',
    tier: 'always',
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
    input: {},
    async run(ctx) {
      loginServer?.stop()
      loginServer = null
      await ctx.tg.logout()
      return { logged_in: false, session_deleted: true }
    },
  }),
]
