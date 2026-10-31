// Login, logout and status tools. Always registered, whatever the access level.

import { randomUUID } from 'node:crypto'

import { z } from 'zod'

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
      'Start logging in to the user\'s Telegram account. Opens a one-time login page on this computer (127.0.0.1) where the user scans a QR code or enters their phone number, login code and password. Never ask the user to type those into the chat. Returns the page URL to show the user; afterwards call `status` with wait_seconds to confirm.',
    tier: 'always',
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    input: {},
    async run(ctx) {
      if (await ctx.tg.self()) return { ...(await accountSummary(ctx)), note: 'Already logged in.' }

      if (!loginServer?.active) {
        loginServer = new LoginServer(await ctx.tg.client())
        await loginServer.start()
      }
      const url = loginServer.url
      const message = 'Open this page to log in to Telegram. It runs only on this computer; Claude does not see your phone number, code or password.'

      // Clients that support URL elicitation can offer to open the page directly.
      const caps = ctx.server.server.getClientCapabilities()
      if ((caps?.elicitation as { url?: unknown } | undefined)?.url) {
        try {
          const res = await ctx.server.server.elicitInput({ mode: 'url', message, url, elicitationId: randomUUID() })
          if (res.action === 'accept') {
            return { login_page: url, opened: true, next_step: 'When the user has finished in the browser, call `status` with wait_seconds.' }
          }
        } catch {
          // Fall back to showing the link.
        }
      }

      return {
        login_page: url,
        instructions: `${message} The link works for 15 minutes.`,
        next_step: 'Show the link to the user. When they say they are done, call `status` with wait_seconds: 60.',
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
