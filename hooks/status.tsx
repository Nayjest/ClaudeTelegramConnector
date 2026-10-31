// At-a-glance status: "Telegram · @nayjest · 12 unread in 3 chats".
//
// By default a one-line band above the prompt (terminal and desktop), with
// Catch up (submits a prompt asking Claude for a summary of the unread chats)
// and Log in when logged out. It can be the status line instead (one plain
// line; VS Code draws no band), or off: the band's Hide button and the
// /telegram-settings pane switch it, remembered across sessions in $.store.
//
// "Unread" is the server's count (src/telegram/summary.ts): unread messages in
// the 100 most recent chats of the main list, muted and archived chats left
// out. The mod asks every minute and after this plugin's tool calls; the
// server caches the answer and asks Telegram at most about once a minute.
// While it is off, nothing is asked.

import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Glance } from '../types'
import { openLogin } from './login-pane'
import { glanceText, refreshSummary, TOOL_PREFIX } from './server'

// The same values hooks/server.ts declares (an atom is read in the file that declares it).
const summary = atom({ plugin: 'unofficial-telegram-client', key: 'summary' } as const, null, { shape: 'summary-1' })
const glance = atom({ plugin: 'unofficial-telegram-client', key: 'glance' } as const, 'band')

const STORE_KEY = 'glance'
const REFRESH_MS = 60_000
export const CATCH_UP = 'Catch me up on my unread Telegram chats'
// The mod's own calls to the server, which change no chat.
const INTERNAL = new Set(['login_pane', 'status'])

/** Switches where the line shows, and remembers it. */
export async function setGlance($: EngineInterface, mode: Glance): Promise<void> {
  await update($, glance, () => mode)
  await $.store.set(STORE_KEY, mode).catch(() => {})
  if (mode !== 'line') $.ui.status(undefined)
  if (mode !== 'off') await refreshSummary($)
}

async function tick($: EngineInterface): Promise<void> {
  if ((await read($, glance)) === 'off') return
  await refreshSummary($)
}

/** At the session's start (register.tsx): where the line shows, and the refresh timer. */
export async function start($: EngineInterface): Promise<void> {
  const stored = await $.store.get(STORE_KEY).catch(() => undefined)
  if (stored === 'band' || stored === 'line' || stored === 'off') await update($, glance, () => stored)
  // The server may still be starting: a first look soon, another a little later, then every minute.
  $.clock.after(2_000, () => void tick($))
  $.clock.after(15_000, () => void tick($))
  $.clock.every(REFRESH_MS, () => void tick($))
}

export const register: Register = (on) => {

  // After Claude's calls to this plugin's tools, which may have read or changed chats. The server
  // waits at least 20 s between asks after a call, so a run of calls costs one request.
  on('tool.call', { tool: /^mcp__plugin_unofficial-telegram-client_telegram__/ }, async ($, e, next) => {
    const result = await next(e)
    if (next.origin.plugin !== $.plugin.name && !INTERNAL.has(String(e.tool).slice(TOOL_PREFIX.length))) {
      $.clock.after(1_000, () => void tick($))
    }
    return result
  }).catch(($, e, next) => next(e))

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    // The desktop app may leave `view` out; a throw here would draw no band at all.
    if (e.props.hasSurvey || e.props.view?.agentId) return next(e)
    const s = await read($, summary)
    if ((await read($, glance)) !== 'band' || !s) return next(e)
    const { Box, Text, Button } = $.ui.resolve(e)
    const hasUnread = Boolean(s.unreadMessages || s.unreadChats)
    return (
      <Box flexDirection="row" gap={1}>
        <Text color="claude" weight="semibold">
          Telegram
        </Text>
        <Text dimColor={!hasUnread && s.isLoggedIn} wrap="truncate">
          · {glanceText(s)}
        </Text>
        {s.isLoggedIn && hasUnread ? (
          <Button key="tg-catch-up" label="Catch up" variant="primary" onPress={() => void $.prompt.submit({ text: CATCH_UP })} />
        ) : null}
        {s.isLoggedIn ? null : <Button key="tg-log-in" label="Log in" variant="primary" onPress={() => void openLogin($)} />}
        <Button
          key="tg-hide"
          label="Hide"
          role="dismiss"
          onPress={async () => {
            await setGlance($, 'off')
            $.ui.toast('Telegram status hidden. Turn it back on in /telegram-settings.')
          }}
        />
      </Box>
    )
  }).catch(($, e, next) => (next.called ? undefined : next(e)))
}
