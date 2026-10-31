// Login, logout and status tools. Always registered, whatever the access level.

import { randomUUID } from 'node:crypto'

import type { TelegramClient } from '@mtcute/core/client.js'
import { z } from 'zod'

import { loginInSession } from '../auth/in-session.ts'
import type { FormSchema } from '../auth/in-session.ts'
import { LoginServer } from '../auth/login-server.ts'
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

async function formDialog(ctx: ToolContext, message: string, schema: FormSchema): Promise<Record<string, unknown> | null> {
  const res = await ctx.server.server.elicitInput(
    { mode: 'form', message, requestedSchema: schema as never },
    { timeout: DIALOG_TIMEOUT_MS },
  )
  return res.action === 'accept' ? (res.content ?? {}) : null
}

/**
 * The browser page: for the QR code, for the two-step password (kept out of
 * form dialogs, as the MCP spec requires), and for apps without dialogs.
 */
async function loginWithPage(ctx: ToolContext, client: TelegramClient, mode: 'qr' | 'password', dialogs: Dialogs) {
  loginServer?.stop()
  loginServer = new LoginServer(client)
  await loginServer.start(mode)
  const page = loginServer
  const message =
    mode === 'password'
      ? 'Your Telegram account has two-step verification. Enter its password on this page; it runs only on this computer and Claude does not see it.'
      : 'Log in to Telegram on this page (QR code or phone number). It runs only on this computer; Claude does not see what you enter.'

  if (dialogs.url) {
    const elicitationId = randomUUID()
    const res = await ctx.server.server
      .elicitInput({ mode: 'url', message, url: page.url, elicitationId }, { timeout: DIALOG_TIMEOUT_MS })
      .catch(() => null)
    if (res?.action === 'accept') {
      const finished = await Promise.race([page.done.then(() => true), sleep(5 * 60_000).then(() => false)])
      if (finished) {
        await ctx.server.server.notification({ method: 'notifications/elicitation/complete', params: { elicitationId } }).catch(() => {})
        return accountSummary(ctx)
      }
      return { logged_in: false, login_page: page.url, next_step: 'Still waiting for the user. Call `status` with wait_seconds: 60 when they say they are done.' }
    }
    if (res) return { logged_in: false, cancelled: true, note: 'The user declined to open the login page.' }
  }

  return {
    logged_in: false,
    login_page: page.url,
    instructions: `${message} The link works for 15 minutes.`,
    next_step: 'Show the link to the user. When they say they are done, call `status` with wait_seconds: 60.',
    // Helps diagnose which login path this app supports.
    app_dialogs: dialogs.form ? (dialogs.url ? 'form+url' : 'form') : 'none',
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
      if (await ctx.tg.self()) return accountSummary(ctx)
      return {
        logged_in: false,
        login_in_progress: loginServer?.active ? { url: loginServer.url, step: loginServer.stage } : undefined,
        next_step: 'Call the `login` tool.',
      }
    },
  }),

  defineTool({
    name: 'login',
    title: 'Log in to Telegram',
    description:
      'Log in to the user\'s Telegram account. Where the app supports it, shows the user input dialogs for their phone number and login code (their answers go to Telegram, not to Claude); otherwise, or for the QR code and two-step password, opens a one-time page on this computer. Never ask the user to type a phone number, code or password into the chat.',
    tier: 'always',
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    input: {},
    async run(ctx) {
      if (await ctx.tg.self()) return { ...(await accountSummary(ctx)), note: 'Already logged in.' }

      const dialogs = supportedDialogs(ctx)
      const client = await ctx.tg.client()
      let pageMode: 'qr' | 'password' = 'qr'

      if (dialogs.form) {
        const result = await loginInSession(client, (message, schema) => formDialog(ctx, message, schema))
        switch (result.status) {
          case 'done':
            return accountSummary(ctx)
          case 'cancelled':
            return { logged_in: false, cancelled: true, note: 'The user closed the login dialog. Only try again if they ask.' }
          case 'failed':
            throw new Error(`Login failed: ${result.error}`)
          case 'need_password':
            pageMode = 'password'
            break
          case 'use_page':
            break
        }
      }
      return loginWithPage(ctx, client, pageMode, dialogs)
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
