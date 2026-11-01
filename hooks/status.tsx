// At-a-glance status: "Telegram · @nayjest · 12 unread in 3 chats  @2   Catch up  ☰  ↻  ×".
//
// By default a one-line band above the prompt (terminal and desktop): the
// account, the unread count and a mentions badge, then Catch up (submits a
// prompt asking Claude for a summary of the unread chats), the dashboard,
// refresh and hide; Log in instead while logged out. It can be the status
// line instead (one plain line; VS Code draws no band), or off: the band's
// hide button and the dashboard's Settings tab switch it, remembered across
// sessions in $.store.
//
// "Unread" is the server's count (src/telegram/summary.ts): unread messages in
// the 100 most recent chats of the main list, muted and archived chats left
// out. The mod asks every minute and after this plugin's tool calls; the
// server caches the answer and asks Telegram at most about once a minute.
// While it is off, nothing is asked.

import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import { CATCH_UP, openDashboard } from './dashboard'
import { badge, brand, hotkey, iconButton } from './kit'
import { openLogin } from './login-pane'
import { refreshSummary, setGlance, TOOL_PREFIX, unreadText } from './server'

// The same values hooks/server.ts declares (an atom is read in the file that declares it).
const summary = atom({ plugin: 'unofficial-telegram-client', key: 'summary' } as const, null, { shape: 'summary-2' })
const glance = atom({ plugin: 'unofficial-telegram-client', key: 'glance' } as const, 'band')

const STORE_KEY = 'glance'
const REFRESH_MS = 60_000
// The mod's own calls to the server, which change no chat.
const INTERNAL = new Set(['login_pane', 'status'])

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
  }).catch(($, e, next) => (next.called ? undefined : next(e)))

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    // The desktop app may leave `view` out; a throw here would draw no band at all.
    if (e.props.hasSurvey || e.props.view?.agentId) return next(e)
    const s = await read($, summary)
    if ((await read($, glance)) !== 'band' || !s) return next(e)
    const ui = $.ui.resolve(e)
    const { Box, Text, Button } = ui
    const hasUnread = Boolean(s.unreadMessages || s.unreadChats)
    const mentions = s.isLoggedIn ? (s.unreadMentions ?? 0) : 0
    const line = s.isLoggedIn ? [s.account ?? 'logged in', unreadText(s)].filter(Boolean).join(' · ') : 'not logged in'

    return (
      <Box flexDirection="row" gap={1} alignItems="center">
        <Box flexDirection="row" gap={1} flexGrow={1} flexShrink={1} minWidth={0} alignItems="center">
          <Box flexShrink={0}>{brand(ui)}</Box>
          <Box flexShrink={1} minWidth={0}>
            <Text dimColor={!hasUnread && s.isLoggedIn} wrap="truncate">
              · {line}
            </Text>
          </Box>
          {mentions > 0 ? <Box flexShrink={0}>{badge(ui, e.surface, `@${mentions}`)}</Box> : null}
        </Box>
        {s.isLoggedIn && hasUnread ? (
          <Button
            key="tg-catch-up"
            label="Catch up"
            variant="primary"
            hotkey={hotkey(e.surface, 'c')}
            onPress={() => void $.prompt.submit({ text: CATCH_UP })}
          />
        ) : null}
        {s.isLoggedIn ? null : <Button key="tg-log-in" label="Log in" variant="primary" hotkey={hotkey(e.surface, 'l')} onPress={() => void openLogin($)} />}
        {iconButton(ui, e.surface, { key: 'tg-open', glyph: '☰', word: 'Open', hotkey: 'o', onPress: () => void openDashboard($) })}
        {/* The count refreshes by itself each minute: a narrow terminal gives this button's room to the count. */}
        {s.isLoggedIn && (e.surface !== 'terminal' || e.props.bodyColumns >= 100)
          ? iconButton(ui, e.surface, { key: 'tg-refresh', glyph: '↻', word: 'Refresh', hotkey: 'r', onPress: () => void refreshSummary($, true) })
          : null}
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
