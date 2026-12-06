// The Telegram dashboard: the plugin's home, one pane with three tabs.
//
// Overview: the account with Log in or Log out, the unread counts, what to
// ask Claude (Catch up on all), and the first unread chats; Saved Messages and
// each chat open in the Chats tab. Chats: browse, search and read chats in the
// pane (hooks/chats-tab.tsx). Settings: the plugin's settings
// (hooks/settings-pane.tsx). /telegram-dashboard opens it on Overview,
// /telegram-settings on Settings, and so does the band's dashboard button.
//
// Navigation (tabs, chats, Saved Messages) never asks Claude. Asking does, and
// sits apart under "Ask Claude": Catch up submits a prompt, Draft reply and
// Ask fill the prompt box for the person to finish. Prompts name a chat by its
// @username or numeric id, never by its title: titles are written by other
// people, and a prompt is read as the person's own words. Mark read is the only
// button that changes Telegram, and only for the chat pressed.

import { atom, read, update } from 'claude-code'
import type { EngineInterface, RenderElement, RenderInput, Register } from 'claude-code'

import type { DashboardPane, TelegramSummary } from '../types'
import { chatRow, chatsTab, chooseChats, ensureChats, openChatRef, openSaved, REPLIES_PANE, repliesPane, showChats } from './chats-tab'
import { avatar, caption, hint, hotkey, iconButton, placeholder, segmented, stat } from './kit'
import { logOut, openLogin } from './login-pane'
import { wantPictures } from './pictures'
import { askClaude, chatRef, glanceText, NOT_RUNNING, refreshSummary, reported } from './server'
import { accessGlance, hasUnsavedSettings, loadSettings, settingsTab, settingsText } from './settings-pane'

const PANE = 'telegram'
// A paper plane, as Telegram's apps are often marked, but no logo of theirs (DESIGN D1: the logo can't be used).
const TITLE = '✈ Telegram'
// A pattern rather than the name: the engine's generated types know only the tools connected when they were written.
const OPEN_TOOL = /^mcp__plugin_unofficial-telegram-client_telegram__open_in_telegram_pane$/
// What the model may name a chat by: the same forms as every tool's `chat`.
const CHAT_REF = /^(me|-?\d{1,20}|@?\w{4,32}|(https?:\/\/)?(t|telegram)\.me\/\w{4,}\/?)$/

export const CATCH_UP = 'Catch me up on my unread Telegram chats'

// The same value hooks/server.ts declares (an atom is read in the file that declares it).
const summary = atom({ plugin: 'unofficial-telegram-client', key: 'summary' } as const, null, { shape: 'summary-2' })
// Change the tag when DashboardPane changes: it declines what an earlier version stored.
const view = atom({ plugin: 'unofficial-telegram-client', key: 'dashboard' } as const, { tab: 'overview' }, { shape: 'dashboard-2' })

/** Opens the dashboard on a tab, and loads what it shows. False when no surface can show the pane. */
export async function openDashboard($: EngineInterface, tab: DashboardPane['tab'] = 'overview'): Promise<boolean> {
  await update($, view, (v) => ({ ...v, tab, isConfirmingLogout: undefined, error: undefined }))
  const { isPlaced } = await $.ui.open({ id: PANE, title: TITLE, focus: true })
  const s = await refreshSummary($)
  wantPictures($, (s?.chats ?? []).filter((c) => c.photo).map((c) => ({ chat: c.id })))
  await Promise.all([loadSettings($), tab === 'chats' ? ensureChats($) : undefined])
  return isPlaced
}

async function refresh($: EngineInterface): Promise<void> {
  await update($, view, (v) => ({ ...v, isRefreshing: true, error: undefined }))
  await Promise.all([refreshSummary($, true), loadSettings($)])
  await update($, view, (v) => ({ ...v, isRefreshing: undefined }))
}

/** "Updated just now", "Updated 3 min ago", or why the counts are old. */
function freshness(s: TelegramSummary): { text: string; isStale: boolean } {
  if (s.isStale) return { text: 'Not updated: Telegram did not answer', isStale: true }
  const at = s.checkedAt ? Date.parse(s.checkedAt) : Number.NaN
  if (Number.isNaN(at)) return { text: '', isStale: false }
  const minutes = Math.floor((Date.now() - at) / 60_000)
  return { text: minutes < 2 ? 'Updated just now' : `Updated ${minutes} min ago`, isStale: false }
}

/**
 * The dashboard as one line, for where no pane can be shown. A command's output can reach the conversation,
 * so it names chats as prompts do, never by their titles.
 */
function overviewText(s: TelegramSummary | null): string {
  if (!s) return NOT_RUNNING
  if (!s.isLoggedIn) return 'Not logged in. Run /telegram-login.'
  const chats = (s.chats ?? []).map((c) => `${chatRef(c).replace(/^with id /, 'id ')} (${c.unread || 'marked'})`).join(', ')
  return `${glanceText(s)}.${chats ? ` ${chats}.` : ''}`
}

/** At the session's start (register.tsx): the commands. */
export async function start($: EngineInterface): Promise<void> {
  await $.command.register({ name: 'telegram-dashboard', description: 'Telegram dashboard: unread chats, browse and search chats, account and settings' })
  await $.command.register({ name: 'telegram-settings', description: 'Telegram settings: access level, allowed chats, limits, downloads' })
}

export const register: Register = (on) => {

  // Claude's open_in_telegram_pane: the pane opens on the chat, and the model reads one line. Nothing of
  // the chat goes into the conversation. Where no surface draws the pane, the server answers instead.
  on('tool.call', { tool: OPEN_TOOL }, async ($, e, next) => {
    const args = e as unknown as { chat?: unknown; message_id?: unknown }
    const chat = typeof args.chat === 'string' ? args.chat.trim() : ''
    if (!CHAT_REF.test(chat)) return { deny: 'chat must be an @username, t.me link, numeric id or "me".' }
    const isPlaced = await openDashboard($, 'chats')
    if (!isPlaced) return next(e)
    const focus = typeof args.message_id === 'number' && Number.isSafeInteger(args.message_id) ? args.message_id : undefined
    // Waits for the chat, so the pane shows it by the time Claude reads the line. A failure shows there
    // too, and Claude reads it, so it doesn't tell the person the chat is open.
    const error = await openChatRef($, chat, focus).catch((err: unknown) => (err instanceof Error ? err.message : String(err)))
    const name = chat === 'me' ? 'Saved Messages' : chat
    const text = error ? `Couldn't open ${name} in the Telegram pane: ${error}` : `Opened ${name} in the Telegram pane.`
    // An MCP tool's result is its text, or its content blocks: core checks the shape.
    return { result: text as never }
  }).catch(($, e, next) => (next.called ? undefined : next(e)))

  on('command.run', { command: 'telegram-dashboard' }, async ($) => {
    const isPlaced = await openDashboard($, 'overview')
    const s = await read($, summary)
    if (isPlaced) return { text: s?.isLoggedIn ? glanceText(s) : s ? 'Not logged in.' : NOT_RUNNING }
    return { text: overviewText(s) }
  })

  on('command.run', { command: 'telegram-settings' }, async ($) => {
    const isPlaced = await openDashboard($, 'settings')
    if (isPlaced) return { text: 'Settings are open in the Telegram pane.' }
    return { text: await settingsText($) }
  })

  // The suggested replies dialog (hooks/chats-tab.tsx), opened by ✨ beside the composer.
  on('ui.render', { component: 'Pane', requestId: REPLIES_PANE }, async ($, e) => repliesPane($, e))

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const ui = $.ui.resolve(e)
    const { Box, Text } = ui
    const v = await read($, view)
    const unsaved = await hasUnsavedSettings($)

    const tabs = (
      <Box flexDirection="row" gap={1} alignItems="center">
        <Box flexGrow={1}>
          {segmented(ui, e.surface, {
            key: 'tab',
            value: v.tab,
            options: [
              { value: 'overview', label: 'Overview', hotkey: 'o' },
              { value: 'chats', label: 'Chats', hotkey: 'h' },
              { value: 'settings', label: unsaved ? 'Settings •' : 'Settings', hotkey: 's' },
            ],
            onSelect: (tab) =>
              void update($, view, (w) => ({ ...w, tab: tab as DashboardPane['tab'] })).then(() => (tab === 'chats' ? chooseChats($, v.tab === 'chats') : undefined)),
          })}
        </Box>
        {v.isRefreshing ? (
          <Text dimColor>Updating…</Text>
        ) : (
          iconButton(ui, e.surface, { key: 'refresh', glyph: '↻', word: 'Refresh', hotkey: 'r', onPress: () => void refresh($) })
        )}
      </Box>
    )

    const body = v.tab === 'settings' ? await settingsTab($, e) : v.tab === 'chats' ? await chatsTab($, e) : await overview($, e)
    return (
      <Box flexDirection="column" gap="lg">
        {tabs}
        {body}
      </Box>
    )
  })
}

/** The Overview tab's body. */
async function overview($: EngineInterface, e: RenderInput<'Pane'>): Promise<RenderElement> {
  const ui = $.ui.resolve(e)
  const { Box, Button, Text } = ui
  const v = await read($, view)
  const s = await read($, summary)

  if (!s) return placeholder(ui, NOT_RUNNING, 'Restart the session to start it.', 'error')
  if (!s.isLoggedIn) {
    return placeholder(
      ui,
      'Not logged in',
      'Log in to see your unread chats here, and to let Claude read and write for you.',
      'dim',
      <Button key="log-in" label="Log in" variant="primary" hotkey={hotkey(e.surface, 'l')} onPress={() => void openLogin($)} />,
    )
  }

  const account = s.account ?? 'Your account'
  const access = await accessGlance($)
  const accountRow = (
    <Box key="account" flexDirection="column" gap="xs">
      <Box flexDirection="row" gap={1} alignItems="center">
        {avatar(ui, e.surface, account.replace(/^@/, ''), Array.from(account).reduce((n, ch) => n + ch.codePointAt(0)!, 0), 36)}
        <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
          <Text weight="semibold" wrap="truncate">
            {account}
          </Text>
          {access ? (
            <Text size="footnote" dimColor wrap="truncate">
              {access}
            </Text>
          ) : null}
        </Box>
        {v.isConfirmingLogout ? null : (
          <Button key="log-out" label="Log out" variant="secondary" onPress={() => void update($, view, (w) => ({ ...w, isConfirmingLogout: true }))} />
        )}
      </Box>
      {v.isConfirmingLogout ? (
        <Box flexDirection="row" gap="xs" alignItems="center" flexWrap="wrap">
          <Text>Log out of {account} on this computer?</Text>
          <Button
            key="confirm-log-out"
            label="Log out"
            variant="primary"
            onPress={async () => {
              const note = await logOut($)
              await update($, view, (w) => ({ ...w, isConfirmingLogout: undefined }))
              $.ui.toast(note)
            }}
          />
          <Button key="cancel-log-out" label="Cancel" variant="secondary" onPress={() => void update($, view, (w) => ({ ...w, isConfirmingLogout: undefined }))} />
        </Box>
      ) : null}
    </Box>
  )

  const stats = (
    <Box key="stats" flexDirection="row" gap={2}>
      {stat(ui, 'Unread', s.unreadMessages)}
      {stat(ui, 'Chats', s.unreadChats)}
      {stat(ui, 'Mentions', s.unreadMentions ?? (s.unreadMessages === undefined ? undefined : 0), true)}
    </Box>
  )

  const hasUnread = Boolean(s.unreadMessages || s.unreadChats)
  // Asking Claude, apart from the navigation below it.
  const actions = (
    <Box key="actions" flexDirection="column" gap="xs">
      {caption(ui, 'Ask Claude')}
      <Box flexDirection="row" gap="xs" flexWrap="wrap">
        {hasUnread ? (
          <Button key="catch-up-all" label="Catch up on all" variant="primary" hotkey={hotkey(e.surface, 'a')} onPress={() => void askClaude($, CATCH_UP)} />
        ) : null}
        <Button key="ask" label="Ask about Telegram…" variant="secondary" hotkey={hotkey(e.surface, 'k')} onPress={() => void $.prompt.fill({ text: 'In my Telegram, ' })} />
      </Box>
    </Box>
  )

  const chats = s.chats ?? []
  const fresh = freshness(s)
  const more = (s.unreadChats ?? 0) - chats.length
  const list = (
    <Box key="chats" flexDirection="column" gap={1}>
      <Box flexDirection="row" gap={1} alignItems="center">
        <Box flexGrow={1}>{caption(ui, 'Unread chats')}</Box>
        {fresh.text ? (fresh.isStale ? hint(ui, fresh.text, 'warning') : hint(ui, fresh.text)) : null}
      </Box>
      {chats.length === 0 ? (
        s.unreadChats === undefined ? (
          <Text dimColor>Loading…</Text>
        ) : (
          <Text dimColor>You're all caught up.</Text>
        )
      ) : (
        await Promise.all(chats.map((c, i) => chatRow($, e, c, i)))
      )}
      {more > 0 ? hint(ui, `${more} more unread ${more === 1 ? 'chat' : 'chats'}.`) : null}
      {v.error ? hint(ui, v.error, 'error') : null}
      {/* Navigation, drawn as links: it opens chats in the pane and asks Claude nothing. */}
      <Box flexDirection="row" gap={1} flexWrap="wrap">
        <Button key="all-chats" label="All chats ›" plain hotkey={hotkey(e.surface, 'h')} onPress={() => reported($, showChats($))} />
        <Button key="saved" label="Saved Messages ›" plain hotkey={hotkey(e.surface, 'm')} onPress={() => reported($, openSaved($))} />
      </Box>
      {hint(ui, 'Muted and archived chats are left out of the counts.')}
    </Box>
  )

  return (
    <Box flexDirection="column" gap="lg">
      {accountRow}
      {stats}
      {actions}
      {list}
    </Box>
  )
}
