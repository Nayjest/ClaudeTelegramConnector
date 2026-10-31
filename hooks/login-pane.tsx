// Login pane: shows the Telegram login inside Claude Code's own window.
//
// When Claude calls this plugin's `login` tool, or the user runs
// /telegram-login, a pane opens beside the conversation with a live QR code
// to scan in Telegram on the phone, or fields for the phone number, login code
// and two-step password. Everything the user enters goes from this pane to the
// plugin's own MCP server (`login_pane` tool) and on to Telegram; none of it
// enters the conversation.
//
// Where nothing draws panes (claude -p, Cowork, other apps), the `login` tool
// runs unchanged and falls back to its browser page.

import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { LoginView } from '../types'

const PANE = 'telegram-login'
const TITLE = 'Telegram login'
const LOGIN_TOOL = 'mcp__plugin_unofficial-telegram-client_telegram__login'
const PANE_TOOL = 'mcp__plugin_unofficial-telegram-client_telegram__login_pane'
const LOGOUT_TOOL = 'mcp__plugin_unofficial-telegram-client_telegram__logout'
const POLL_MS = 1500
const PANE_TOOL_DENIED = 'login_pane is internal to the Telegram login pane. Call `login` instead.'

// Change the tag when LoginView changes: it declines what an earlier version stored.
const view = atom({ plugin: 'unofficial-telegram-client', key: 'login' } as const, null, { shape: 'login-1' })

type Action = 'start' | 'state' | 'use_phone' | 'use_qr' | 'phone' | 'code' | 'password' | 'cancel'

// Module state: the server name for $.mcp.call, the server's pane channel and the running poll timer.
let server: string | null = null
let channel: { port: number; token: string } | null = null
let poll: { cancel: () => void } | null = null

// The /telegram-login row turns into the login's outcome once it ends. A run carries no id, so each
// run that opens the pane is an attempt, and a row belongs to the attempt current when it is first
// drawn. Rows from before a reload keep their own text.
const SCAN_TEXT = 'Scan the QR code in the login pane with Telegram on your phone.'
let attempt = 0
const rowAttempts = new Map<string, number>()
const outcomes = new Map<number, string>()

/** What a server call answered: the tool's result text. */
type Reply = { text: string; isError: boolean }

async function serverName($: EngineInterface): Promise<string | null> {
  if (server) return server
  const conn = await $.mcp.connect('telegram')
  server = conn.isConnected ? conn.server : null
  return server
}

/**
 * The server's channel for this pane (src/auth/pane-channel.ts), where the host names the session.
 * The desktop app has auto mode's classifier review even a plugin-approved MCP call, and refuses
 * every call that didn't come from the model; this channel is not a tool call.
 */
async function paneChannel($: EngineInterface): Promise<{ port: number; token: string } | null> {
  if (channel) return channel
  const id = await $.env.get('CLAUDE_CODE_HOST_SESSION_ID')
  if (!id || !/^[A-Za-z0-9_-]{1,128}$/.test(id)) return null
  const home = (await $.env.get('USERPROFILE')) || (await $.env.get('HOME'))
  const dataDir = (await $.env.get('TG_DATA_DIR')) || (home ? `${home}/.unofficial-telegram-client` : null)
  if (!dataDir) return null
  try {
    const found = JSON.parse(await $.fs.read(`${dataDir}/pane/${id}.json`)) as { port?: unknown; token?: unknown }
    if (typeof found.port !== 'number' || typeof found.token !== 'string') return null
    channel = { port: found.port, token: found.token }
    return channel
  } catch {
    return null
  }
}

/** Calls one of the server's tools for the pane: through the pane channel where there is one, else over MCP. */
async function callServer($: EngineInterface, tool: 'login_pane' | 'logout', args: Record<string, unknown>): Promise<Reply | null> {
  const ch = await paneChannel($)
  if (ch) {
    try {
      const res = await $.http.fetch(`http://127.0.0.1:${ch.port}/${tool}`, {
        method: 'POST',
        headers: { authorization: `Bearer ${ch.token}`, 'content-type': 'application/json' },
        body: JSON.stringify(args),
      })
      if (res.ok) return JSON.parse(res.text) as Reply
    } catch {
      // The server restarted since the file was read: read it again next time, and go over MCP now.
    }
    channel = null
  }
  const name = await serverName($)
  if (!name) return null
  const res = await $.mcp.call(name, tool, args)
  const block = res.content[0]
  return { text: block?.type === 'text' && block.text ? block.text : '', isError: Boolean(res.isError) }
}

/** Runs one step on the plugin's server and shows the new state. */
async function step($: EngineInterface, action: Action, value?: string): Promise<LoginView | null> {
  if (!(await paneChannel($)) && !(await serverName($))) return null
  const before = await read($, view)
  if (action !== 'state') await update($, view, (v) => (v ? { ...v, isBusy: true, error: undefined } : v))
  let next: LoginView
  try {
    const res = await callServer($, 'login_pane', value === undefined ? { action } : { action, value })
    if (!res) return null
    next = res.isError ? { stage: 'expired', error: res.text } : (JSON.parse(res.text || '{}') as LoginView)
  } catch (err) {
    next = { stage: 'expired', error: err instanceof Error ? err.message : String(err) }
  }
  // A login that ends in the pane shows on its /telegram-login row (the write below redraws it).
  if (before && before.stage !== next.stage && (next.stage === 'done' || next.stage === 'expired')) {
    outcomes.set(attempt, next.stage === 'done' ? `Logged in to Telegram as ${next.account ?? 'your account'}.` : 'Login ended without logging in.')
  }
  await update($, view, () => next)
  if (next.stage === 'done' || next.stage === 'expired') stopPolling()
  if (next.stage === 'done') $.clock.after(4000, () => void $.ui.close({ id: PANE }))
  return next
}

function startPolling($: EngineInterface): void {
  stopPolling()
  poll = $.clock.every(POLL_MS, () => void step($, 'state'))
}

function stopPolling(): void {
  poll?.cancel()
  poll = null
}

/** Opens the pane and starts the login flow. False when no surface can show the pane. */
async function openLogin($: EngineInterface): Promise<boolean> {
  const first = await step($, 'start')
  if (!first) return false
  if (first.stage === 'done') return false
  const { isPlaced } = await $.ui.open({ id: PANE, title: TITLE, focus: true })
  if (!isPlaced) {
    stopPolling()
    return false
  }
  startPolling($)
  return true
}

export const register: Register = (on) => {
  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'telegram-login', description: 'Log in to Telegram in a pane (QR code or phone number)' })
    await $.command.register({ name: 'telegram-logout', description: "Log out of Telegram: ends the session on Telegram's side and removes it from this computer" })
    return next(e)
  })

  // The person's own way to disconnect, without asking Claude.
  on('command.run', { command: 'telegram-logout' }, async ($) => {
    if (!(await paneChannel($)) && !(await serverName($))) return { text: 'The Telegram plugin server is not running, so nothing was logged out.' }
    stopPolling()
    await $.ui.close({ id: PANE }).catch(() => {})
    let text: string
    let isError: boolean
    try {
      const res = await callServer($, 'logout', {})
      if (!res) return { text: 'The Telegram plugin server is not running, so nothing was logged out.' }
      ;({ text, isError } = res)
    } catch (err) {
      text = err instanceof Error ? err.message : String(err)
      isError = true
    }
    await update($, view, () => null)
    if (isError) return { text: `Logout failed: ${text}` }
    return { text: (JSON.parse(text) as { summary?: string }).summary || 'Logged out of Telegram.' }
  })

  // The rows these commands print: the Telegram label and the line, in place of the engine's
  // plugin-name prefix ("unofficial-telegram-client: …").
  on('ui.render', { component: 'CommandOutput' }, async ($, e, next) => {
    if (e.props.command !== 'telegram-login' && e.props.command !== 'telegram-logout') return next(e)
    const { Box, Text } = $.ui.resolve(e)
    // The desktop app hands the name over shortened ("unofficial-telegram-cli…: ").
    let text = e.props.text.replace(/^unofficial-telegram-[^:\s]*:\s*/, '')
    if (e.props.command === 'telegram-login' && text === SCAN_TEXT) {
      if (!rowAttempts.has(e.requestId)) rowAttempts.set(e.requestId, attempt)
      await read($, view) // redrawn when the login moves on
      text = outcomes.get(rowAttempts.get(e.requestId)!) ?? text
    }
    const isFailure = e.props.isErrored || text.startsWith('Logout failed')
    return (
      <Box flexDirection="row" gap={1}>
        <Text color={isFailure ? 'error' : 'claude'} weight="semibold">
          Telegram
        </Text>
        <Text>{text}</Text>
      </Box>
    )
  }).catch(($, e, next) => (next.called ? undefined : next(e)))

  on('command.run', { command: 'telegram-login' }, async ($) => {
    attempt++
    const shown = await openLogin($)
    if (shown) return { text: SCAN_TEXT }
    const current = await read($, view)
    if (current?.stage === 'done') return { text: `Already logged in as ${current.account ?? 'your account'}.` }
    return { text: 'The login pane cannot be shown here. Ask Claude to log in to Telegram instead.' }
  })

  // Claude's login call: show the pane and let the tool wait for it instead of opening a browser page.
  on('tool.call', { tool: LOGIN_TOOL }, async ($, e, next) => {
    if (!(await openLogin($))) return next(e)
    const result = await next({ ...e, pane: true })
    // Keep refreshing while the pane is open: the login may finish after the tool stopped waiting.
    // step() stops the polling once the login is done or has ended.
    await step($, 'state').catch(() => null)
    return result
  }).catch(($, e, next) =>
    // If the pane fails before the call ran, the login tool runs as usual and falls back to its browser page.
    next.called ? { deny: 'The Telegram login pane failed. Call `status` to see whether the login finished.' } : next(e),
  )

  // The pane's own channel to the server: this plugin's calls go through, Claude's are refused.
  on('tool.call', { tool: PANE_TOOL }, async ($, e, next) =>
    next.origin.plugin === $.plugin.name ? next(e) : { deny: PANE_TOOL_DENIED },
  ).catch(($, e, next) => (next.called ? undefined : { deny: PANE_TOOL_DENIED }))

  // The pane's calls to login_pane are the person's own clicks and typing in the pane. Approve them, so
  // permission modes that ask a classifier about each call (auto mode) don't refuse them for lacking
  // a matching chat request. Only calls this plugin makes; Claude's are refused above.
  on('tool.check', { tool: PANE_TOOL }, async ($, e, next) =>
    next.origin.plugin === $.plugin.name ? { decision: 'allow' as const } : next(e),
  ).catch(($, e, next) => (next.called ? undefined : next(e)))

  // Likewise the logout call of /telegram-logout, which the person typed: auto mode's classifier finds no
  // chat request for it and refuses. Claude's own logout calls still go through the usual checks.
  on('tool.check', { tool: LOGOUT_TOOL }, async ($, e, next) =>
    next.origin.plugin === $.plugin.name ? { decision: 'allow' as const } : next(e),
  ).catch(($, e, next) => (next.called ? undefined : next(e)))

  on('ui.close', async ($, e, next) => {
    if (e.id === PANE) {
      stopPolling()
      const current = await read($, view)
      // Closing an unfinished login ends it, so a waiting `login` call returns at once.
      if (current && current.stage !== 'done' && current.stage !== 'expired') await step($, 'cancel')
    }
    return next(e)
  }).catch(($, e, next) => (next.called ? undefined : next(e)))

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const ui = $.ui.resolve(e)
    const { Box, Text, Button } = ui
    const v = await read($, view)
    const busy = Boolean(v?.isBusy)

    const field = (key: string, label: string, placeholder: string, submitLabel: string, action: Action) =>
      e.surface !== 'mobile' && 'Input' in ui ? (
        <ui.Input
          key={key}
          label={label}
          placeholder={placeholder}
          submitLabel={submitLabel}
          autoFocus
          onSubmit={(value: string) => void step($, action, value)}
        />
      ) : (
        <Text dimColor>Typing isn't available here. Ask Claude to log in to Telegram from the terminal or desktop app.</Text>
      )

    const qrCode = () => {
      if (!v?.qr) return <Text dimColor>Preparing the QR code…</Text>
      // The terminal draws no SVG: it gets the code as half-block characters below.
      if (e.surface !== 'terminal' && 'Svg' in ui) return <ui.Svg source={v.qr.svg} alt="Telegram login QR code" width={240} height={240} />
      return (
        <Box flexDirection="column">
          {halfBlocks(v.qr.rows).map((line) => (
            <Text color="#000000" backgroundColor="#ffffff">
              {line}
            </Text>
          ))}
        </Box>
      )
    }

    let body
    switch (v?.stage) {
      case undefined:
        body = <Text dimColor>Starting…</Text>
        break
      case 'qr':
        body = (
          <Box flexDirection="column" gap={1}>
            <Text weight="semibold">Scan with Telegram on your phone</Text>
            {qrCode()}
            <Text dimColor>Settings → Devices → Link Desktop Device. The code refreshes by itself.</Text>
            <Button key="to-phone" label="Use phone number instead" variant="secondary" onPress={() => void step($, 'use_phone')} />
          </Box>
        )
        break
      case 'phone':
        body = (
          <Box flexDirection="column" gap={1}>
            <Text weight="semibold">Log in with your phone number</Text>
            {field('phone', 'Phone', '+44 7700 900123', 'send code', 'phone')}
            <Button key="to-qr" label="Scan a QR code instead" variant="secondary" onPress={() => void step($, 'use_qr')} />
          </Box>
        )
        break
      case 'code':
        body = (
          <Box flexDirection="column" gap={1}>
            <Text weight="semibold">Enter the login code</Text>
            <Text dimColor>Telegram sent it via {v.codeSentVia ?? 'Telegram'}.</Text>
            {field('code', 'Code', '12345', 'log in', 'code')}
          </Box>
        )
        break
      case 'password':
        body = (
          <Box flexDirection="column" gap={1}>
            <Text weight="semibold">Two-step verification password</Text>
            {v.passwordHint ? <Text dimColor>Hint: {v.passwordHint}</Text> : null}
            {field('password', 'Password', '', 'log in', 'password')}
            <Text dimColor>The password shows as you type here; it goes only to Telegram.</Text>
          </Box>
        )
        break
      case 'done':
        body = <Text color="success">Logged in as {v.account ?? 'your account'}. This pane closes by itself.</Text>
        break
      case 'expired':
        body = <Text dimColor>The login has ended. Ask Claude to log in to Telegram again, or run /telegram-login.</Text>
        break
    }

    return (
      <Box flexDirection="column" gap={1}>
        {body}
        {busy ? <Text dimColor>Working…</Text> : null}
        {v?.error ? <Text color="error">{v.error}</Text> : null}
        <Text dimColor>Claude doesn't see what you enter here.</Text>
      </Box>
    )
  })
}

/** Draws QR modules two rows per text line with half blocks, inside a 2-module quiet zone. */
function halfBlocks(rows: string[]): string[] {
  const quiet = 2
  const size = rows.length + quiet * 2
  const dark = (r: number, c: number) => rows[r - quiet]?.[c - quiet] === '1'
  const lines: string[] = []
  for (let r = 0; r < size; r += 2) {
    let line = ''
    for (let c = 0; c < size; c++) {
      const top = dark(r, c)
      const bottom = dark(r + 1, c)
      line += top && bottom ? '█' : top ? '▀' : bottom ? '▄' : ' '
    }
    lines.push(line)
  }
  return lines
}
