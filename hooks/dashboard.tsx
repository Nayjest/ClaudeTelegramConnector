// The Telegram dashboard: the plugin's home, one pane with two tabs.
//
// Overview: the account with Log in or Log out, the unread counts, quick
// actions (Catch up on all, Search, Saved Messages) and the first unread
// chats. Pressing a chat opens its actions: Catch up, Draft reply and Mark
// read. Settings: the plugin's settings (hooks/settings-pane.tsx).
// /telegram-dashboard opens it on Overview, /telegram-settings on Settings,
// and so does the band's dashboard button.
//
// Prompts go to Claude through $.prompt: Catch up submits one, Draft reply
// and Search fill the prompt box for the person to finish. They name a chat by
// its @username or numeric id, never by its title: titles are written by
// other people, and a prompt is read as the person's own words. Mark read is
// the only button that changes Telegram, and only for the chat pressed.

import { atom, read, update } from 'claude-code'
import type { EngineInterface, RenderElement, RenderInput, Register } from 'claude-code'

import type { ChatPreview, DashboardPane, TelegramSummary } from '../types'
import { avatar, badge, caption, clip, hint, hotkey, iconButton, placeholder, segmented, stat } from './kit'
import { logOut, openLogin } from './login-pane'
import { callServer, glanceText, NOT_RUNNING, refreshSummary } from './server'
import { accessGlance, hasUnsavedSettings, loadSettings, settingsTab, settingsText } from './settings-pane'

const PANE = 'telegram'
const TITLE = 'Telegram'

export const CATCH_UP = 'Catch me up on my unread Telegram chats'
const SAVED = 'Show my latest Telegram Saved Messages'
const SEARCH = 'Search my Telegram for '

// The same value hooks/server.ts declares (an atom is read in the file that declares it).
const summary = atom({ plugin: 'unofficial-telegram-client', key: 'summary' } as const, null, { shape: 'summary-2' })
// Change the tag when DashboardPane changes: it declines what an earlier version stored.
const view = atom({ plugin: 'unofficial-telegram-client', key: 'dashboard' } as const, { tab: 'overview' }, { shape: 'dashboard-1' })

/** How a prompt names a chat: its @username, or its id. Never its title, which someone else wrote. */
export function chatRef(c: Pick<ChatPreview, 'id' | 'username'>): string {
  return c.username && /^\w{4,32}$/.test(c.username) ? `@${c.username}` : `with id ${c.id}`
}

/** Opens the dashboard on a tab, and loads what it shows. False when no surface can show the pane. */
export async function openDashboard($: EngineInterface, tab: DashboardPane['tab'] = 'overview'): Promise<boolean> {
  await update($, view, (v) => ({ ...v, tab, isConfirmingLogout: undefined, error: undefined }))
  const { isPlaced } = await $.ui.open({ id: PANE, title: TITLE, focus: true })
  await Promise.all([loadSettings($), refreshSummary($)])
  return isPlaced
}

async function refresh($: EngineInterface): Promise<void> {
  await update($, view, (v) => ({ ...v, isRefreshing: true, error: undefined }))
  await Promise.all([refreshSummary($, true), loadSettings($)])
  await update($, view, (v) => ({ ...v, isRefreshing: undefined }))
}

async function markRead($: EngineInterface, chat: ChatPreview): Promise<void> {
  await update($, view, (v) => ({ ...v, marking: chat.id, error: undefined }))
  let error: string | undefined
  try {
    const res = await callServer($, 'mark_read', { chat: chat.id })
    if (!res) error = NOT_RUNNING
    else if (res.isError) error = res.text
  } catch (err) {
    error = err instanceof Error ? err.message : String(err)
  }
  await refreshSummary($)
  await update($, view, (v) => ({ ...v, marking: undefined, selected: error ? v.selected : undefined, error: error ? `Couldn't mark it as read: ${error}` : undefined }))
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
  await $.command.register({ name: 'telegram-dashboard', description: 'Telegram dashboard: unread chats, quick actions, account and settings' })
  await $.command.register({ name: 'telegram-settings', description: 'Telegram settings: access level, allowed chats, limits, downloads' })
}

export const register: Register = (on) => {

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
              { value: 'settings', label: unsaved ? 'Settings •' : 'Settings', hotkey: 's' },
            ],
            onSelect: (tab) => void update($, view, (w) => ({ ...w, tab: tab as DashboardPane['tab'] })),
          })}
        </Box>
        {v.isRefreshing ? (
          <Text dimColor>Updating…</Text>
        ) : (
          iconButton(ui, e.surface, { key: 'refresh', glyph: '↻', word: 'Refresh', hotkey: 'r', onPress: () => void refresh($) })
        )}
      </Box>
    )

    const body = v.tab === 'settings' ? await settingsTab($, e) : await overview($, e)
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
  const actions = (
    <Box key="actions" flexDirection="row" gap="xs" flexWrap="wrap">
      {hasUnread ? (
        <Button key="catch-up-all" label="Catch up on all" variant="primary" hotkey={hotkey(e.surface, 'a')} onPress={() => void $.prompt.submit({ text: CATCH_UP })} />
      ) : null}
      <Button key="search" label="Search" variant="secondary" hotkey={hotkey(e.surface, 'f')} onPress={() => void $.prompt.fill({ text: SEARCH })} />
      <Button key="saved" label="Saved Messages" variant="secondary" hotkey={hotkey(e.surface, 'm')} onPress={() => void $.prompt.submit({ text: SAVED })} />
    </Box>
  )

  const chats = s.chats ?? []
  const fresh = freshness(s)
  const nameWidth = Math.max(12, e.props.bodyColumns - (e.surface === 'terminal' ? 16 : 20))
  const row = (c: ChatPreview, i: number) => {
    const isSelected = v.selected === c.id
    const select = () => void update($, view, (w) => ({ ...w, selected: w.selected === c.id ? undefined : c.id, error: undefined }))
    const preview = c.last ? `${c.last.from ? `${c.last.from}: ` : ''}${c.last.text}` : ''
    return (
      <Box
        key={`chat-${c.id}`}
        flexDirection="column"
        gap="xs"
        backgroundColor={isSelected && e.surface !== 'terminal' ? '#8E8E931F' : undefined}
        padding={e.surface !== 'terminal' ? 'xs' : undefined}
      >
        <Box flexDirection="row" gap={1} alignItems="center">
          {avatar(ui, e.surface, c.title, c.id)}
          <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
            <Box flexDirection="row" gap={1} alignItems="center">
              <Box flexGrow={1} flexShrink={1} minWidth={0}>
                <Button key={`open-${c.id}`} label={clip(c.title, nameWidth)} plain hotkey={hotkey(e.surface, i < 9 ? String(i + 1) : undefined)} onPress={select} />
              </Box>
              {c.last ? (
                <Text size="caption" dimColor>
                  {c.last.when}
                </Text>
              ) : null}
            </Box>
            {preview ? (
              <Text dimColor wrap="truncate">
                {preview}
              </Text>
            ) : null}
          </Box>
          {c.mentions ? badge(ui, e.surface, `@${c.mentions}`) : null}
          {c.unread ? badge(ui, e.surface, c.unread > 999 ? '999+' : String(c.unread)) : badge(ui, e.surface, '•', 'muted')}
        </Box>
        {isSelected ? (
          <Box flexDirection="row" gap="xs" flexWrap="wrap" paddingLeft={e.surface === 'terminal' ? 3 : 5}>
            <Button
              key={`catch-up-${c.id}`}
              label="Catch up"
              variant="primary"
              hotkey={hotkey(e.surface, 'c')}
              onPress={() => void $.prompt.submit({ text: `Catch me up on my unread messages in the Telegram chat ${chatRef(c)}` })}
            />
            <Button
              key={`draft-${c.id}`}
              label="Draft reply"
              variant="secondary"
              hotkey={hotkey(e.surface, 'd')}
              onPress={() => void $.prompt.fill({ text: `Draft a reply in the Telegram chat ${chatRef(c)}: ` })}
            />
            {v.marking === c.id ? (
              <Text dimColor>Marking as read…</Text>
            ) : (
              <Button key={`read-${c.id}`} label="Mark read" variant="secondary" onPress={() => void markRead($, c)} />
            )}
          </Box>
        ) : null}
      </Box>
    )
  }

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
        chats.map(row)
      )}
      {more > 0 ? hint(ui, `${more} more unread ${more === 1 ? 'chat' : 'chats'}. Catch up on all covers them.`) : null}
      {v.error ? hint(ui, v.error, 'error') : null}
      {hint(ui, 'Muted and archived chats are left out.')}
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
