// The /telegram-settings pane: the logged-in account, with Log in or Log out, and the
// plugin's settings as a form.
//
// The form edits the settings.json keys a person is likely to change: the
// access level, the chats write tools may act on, the download folder, the
// send limit and how much of a message's text Claude sees. Save sends the
// change to the plugin's server over its pane channel (hooks/server.ts); the
// server checks it with the same rules it loads the file by, writes the file
// and applies it at once (src/tools/settings.ts). The mod never writes the
// file itself. Settings an environment variable sets are shown, not offered.
//
// The pane also switches the at-a-glance line (hooks/status.tsx), which is
// the mod's own setting and is saved at once.

import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Glance, SettingsDraft, SettingsPane, SettingsValues, SettingsView } from '../types'
import { logOut, openLogin } from './login-pane'
import { callServer, glanceText, refreshSummary, unreadText } from './server'
import { setGlance } from './status'

const PANE = 'telegram-settings'
const TITLE = 'Telegram'
const OPEN_TEXT = 'Telegram settings are open in the pane.'
const UNREACHABLE = "The Telegram plugin server can't be reached from here. Restart the session, or edit settings.json by hand."

// Change the tag when SettingsPane changes: it declines what an earlier version stored.
// The same values hooks/server.ts declares (an atom is read in the file that declares it).
const summary = atom({ plugin: 'unofficial-telegram-client', key: 'summary' } as const, null, { shape: 'summary-1' })
const glance = atom({ plugin: 'unofficial-telegram-client', key: 'glance' } as const, 'band')

const pane = atom({ plugin: 'unofficial-telegram-client', key: 'settings' } as const, null, { shape: 'settings-1' })

const LEVELS: Record<string, string> = {
  'read-only': 'Read only: read and search chats',
  'read-write': 'Read and write: also send, edit, react, mark as read',
  full: 'Full: also delete, leave, block, create groups',
}

const GLANCE: { value: Glance; label: string }[] = [
  { value: 'band', label: 'Band above the prompt' },
  { value: 'line', label: 'Status line' },
  { value: 'off', label: 'Off' },
]

function draftFrom(v: SettingsValues): SettingsDraft {
  return { ...v, allowed_chats: [...v.allowed_chats], sends_per_minute: String(v.sends_per_minute), max_text_length: String(v.max_text_length) }
}

/** What Save would send: the fields the draft changed, a cleared one as null (its default). */
export function changes(loaded: SettingsValues, draft: SettingsDraft): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  if (draft.access_level !== loaded.access_level) out.access_level = draft.access_level
  if (draft.allowed_chats.join('\n') !== loaded.allowed_chats.join('\n')) out.allowed_chats = draft.allowed_chats
  const dir = draft.download_dir.trim()
  if (dir !== loaded.download_dir) out.download_dir = dir || null
  for (const key of ['sends_per_minute', 'max_text_length'] as const) {
    const text = draft[key].trim()
    if (text !== String(loaded[key])) out[key] = text || null
  }
  return out
}

/** Parses a /settings answer, or throws its error text. */
function parseView(res: { text: string; isError: boolean }): SettingsView & Record<string, unknown> {
  if (res.isError) throw new Error(res.text)
  return JSON.parse(res.text) as SettingsView & Record<string, unknown>
}

async function load($: EngineInterface): Promise<void> {
  await update($, pane, (p) => ({ loaded: p?.loaded ?? null, draft: p?.draft ?? null, isBusy: true }))
  let next: SettingsPane
  try {
    const res = await callServer($, 'settings', {})
    if (!res) {
      next = { loaded: null, draft: null, error: UNREACHABLE }
    } else {
      const loaded = parseView(res)
      next = { loaded, draft: draftFrom(loaded.values) }
    }
  } catch (err) {
    next = { loaded: null, draft: null, error: err instanceof Error ? err.message : String(err) }
  }
  await update($, pane, () => next)
}

async function editDraft($: EngineInterface, edit: (d: SettingsDraft) => SettingsDraft): Promise<void> {
  await update($, pane, (p) => (p?.draft ? { ...p, draft: edit(p.draft), note: undefined, error: undefined } : p))
}

/** The line Save leaves: what changed now, and what waits for a restart. */
function savedNote(saved: Record<string, unknown>): string {
  const parts = ['Saved. The changes apply now.']
  if (saved.tools_added || saved.tools_removed) parts.push("Claude's tools follow the new access level from its next request.")
  if (Array.isArray(saved.restart_needed)) parts.push(`${saved.restart_needed.join(', ')} changed in the file too; that applies after you restart Claude Code.`)
  return parts.join(' ')
}

async function save($: EngineInterface): Promise<void> {
  const p = await read($, pane)
  if (!p?.loaded || !p.draft || p.isBusy) return
  const set = changes(p.loaded.values, p.draft)
  if (Object.keys(set).length === 0) {
    await update($, pane, (q) => (q ? { ...q, note: 'Nothing changed.', error: undefined } : q))
    return
  }
  await update($, pane, (q) => (q ? { ...q, isBusy: true, note: undefined, error: undefined } : q))
  let next: (q: SettingsPane) => SettingsPane
  try {
    const res = await callServer($, 'settings', { set })
    if (!res) throw new Error(UNREACHABLE)
    const saved = parseView(res)
    next = () => ({ loaded: saved, draft: draftFrom(saved.values), note: savedNote(saved) })
  } catch (err) {
    // The draft stays, so the person can fix what the server refused.
    next = (q) => ({ ...q, isBusy: false, error: err instanceof Error ? err.message : String(err) })
  }
  await update($, pane, (q) => (q ? next(q) : q))
}

/** The pane's settings as plain lines, for where no pane can be shown. */
function asText(p: SettingsPane | null): string {
  if (!p?.loaded) return p?.error ?? UNREACHABLE
  const v = p.loaded.values
  return [
    `Access level: ${v.access_level}.`,
    `Allowed chats: ${v.allowed_chats.length ? v.allowed_chats.join(', ') : 'any'}.`,
    `Downloads: ${v.download_dir}.`,
    `Sends per minute: ${v.sends_per_minute}. Text length: ${v.max_text_length}.`,
    `To change them, edit ${p.loaded.settings_file}.`,
  ].join(' ')
}

/** At the session's start (register.tsx): the command. */
export async function start($: EngineInterface): Promise<void> {
  await $.command.register({ name: 'telegram-settings', description: 'Telegram account and settings: access level, allowed chats, downloads, limits' })
}

export const register: Register = (on) => {

  on('command.run', { command: 'telegram-settings' }, async ($) => {
    const { isPlaced } = await $.ui.open({ id: PANE, title: TITLE, focus: true })
    await Promise.all([load($), refreshSummary($)])
    if (isPlaced) return { text: OPEN_TEXT }
    const s = await read($, summary)
    return { text: `${s ? `${glanceText(s)}. ` : ''}${asText(await read($, pane))}` }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const ui = $.ui.resolve(e)
    const { Box, Text, Button } = ui
    const p = await read($, pane)
    const s = await read($, summary)
    const mode = await read($, glance)
    const canEdit = e.surface !== 'mobile' && 'Input' in ui && 'Select' in ui

    const account = !s ? (
      <Text dimColor>The Telegram plugin server isn't running.</Text>
    ) : s.isLoggedIn ? (
      <Box flexDirection="row" gap={1}>
        <Text>Logged in as {s.account ?? 'your account'}</Text>
        <Button
          key="log-out"
          label="Log out"
          variant="secondary"
          onPress={async () => {
            const note = await logOut($)
            await update($, pane, (q) => (q ? { ...q, note } : q))
          }}
        />
      </Box>
    ) : (
      <Box flexDirection="row" gap={1}>
        <Text>Not logged in.</Text>
        <Button key="log-in" label="Log in" variant="primary" onPress={() => void openLogin($)} />
      </Box>
    )

    const header = (
      <Box flexDirection="column">
        <Text weight="semibold">Account</Text>
        {account}
        {s && unreadText(s) ? <Text dimColor>{unreadText(s)}</Text> : null}
      </Box>
    )

    if (!p || (p.isBusy && !p.loaded)) {
      return (
        <Box flexDirection="column" gap={1}>
          {header}
          <Text dimColor>Loading the settings…</Text>
        </Box>
      )
    }

    if (!p.loaded || !p.draft) {
      return (
        <Box flexDirection="column" gap={1}>
          {header}
          <Text color="error">{p.error ?? UNREACHABLE}</Text>
        </Box>
      )
    }

    const { loaded, draft } = p
    const env = loaded.overridden
    const fromEnv = (key: keyof SettingsValues) => (env[key] ? <Text dimColor>Set by the {env[key]} environment variable.</Text> : null)
    const dirty = Object.keys(changes(loaded.values, draft)).length > 0

    const field = (key: 'download_dir' | 'sends_per_minute' | 'max_text_length', label: string, hint: string) => (
      <Box key={`row-${key}`} flexDirection="column">
        {env[key] || !canEdit ? (
          <Text>
            {label}: {String(loaded.values[key])}
          </Text>
        ) : (
          <ui.Input
            key={key}
            label={label}
            value={draft[key]}
            submitLabel="save"
            onInput={(value: string) => void editDraft($, (d) => ({ ...d, [key]: value }))}
            onSubmit={(value: string) => void editDraft($, (d) => ({ ...d, [key]: value })).then(() => save($))}
          />
        )}
        {fromEnv(key) ?? <Text dimColor>{hint}</Text>}
      </Box>
    )

    const level =
      env.access_level || !canEdit ? (
        <Text>Access level: {LEVELS[loaded.values.access_level] ?? loaded.values.access_level}</Text>
      ) : (
        <ui.Select
          key="access_level"
          label="Access level"
          value={draft.access_level}
          options={loaded.access_levels.map((value) => ({ value, label: LEVELS[value] ?? value }))}
          onSelect={(value: string) => void editDraft($, (d) => ({ ...d, access_level: value }))}
        />
      )

    const chats = (
      <Box flexDirection="column">
        <Text>Allowed chats</Text>
        {draft.allowed_chats.length === 0 ? <Text dimColor>Any chat.</Text> : null}
        {draft.allowed_chats.map((chat) => (
          <Box key={`chat-${chat}`} flexDirection="row" gap={1}>
            <Text>{chat}</Text>
            {env.allowed_chats || !canEdit ? null : (
              <Button
                key={`remove-${chat}`}
                label="Remove"
                variant="secondary"
                onPress={() => void editDraft($, (d) => ({ ...d, allowed_chats: d.allowed_chats.filter((c) => c !== chat) }))}
              />
            )}
          </Box>
        ))}
        {env.allowed_chats || !canEdit ? null : (
          <ui.Input
            key="add-chat"
            label="Add"
            placeholder="@username, t.me link or numeric id"
            submitLabel="add"
            onSubmit={(value: string) =>
              void editDraft($, (d) => ({
                ...d,
                allowed_chats: [...new Set([...d.allowed_chats, ...value.split(/[\s,]+/).filter(Boolean)])],
              }))
            }
          />
        )}
        {fromEnv('allowed_chats') ?? <Text dimColor>Tools that send or change something act only in these chats. Reading isn't limited.</Text>}
      </Box>
    )

    const glanceRow = canEdit ? (
      <ui.Select key="glance" label="At a glance" value={mode} options={GLANCE} onSelect={(value: string) => void setGlance($, value as Glance)} />
    ) : (
      <Text>At a glance: {GLANCE.find((g) => g.value === mode)?.label}</Text>
    )

    return (
      <Box flexDirection="column" gap={1}>
        {header}
        <Text weight="semibold">Settings</Text>
        {level}
        {fromEnv('access_level')}
        {chats}
        {field('download_dir', 'Download folder', 'Where download_media saves files.')}
        {field('sends_per_minute', 'Sends per minute', `At most this many messages a minute (${loaded.limits.sends_per_minute.min}–${loaded.limits.sends_per_minute.max}).`)}
        {field(
          'max_text_length',
          'Message text length',
          `Longer message texts are cut to this many characters for Claude (${loaded.limits.max_text_length.min}–${loaded.limits.max_text_length.max}).`,
        )}
        {canEdit ? (
          <Box flexDirection="row" gap={1}>
            <Button key="save" label="Save" variant="primary" onPress={() => void save($)} />
            {dirty ? <Button key="revert" label="Revert" variant="secondary" onPress={() => void editDraft($, () => draftFrom(loaded.values))} /> : null}
          </Box>
        ) : (
          <Text dimColor>Change these in the terminal or the desktop app, or in {loaded.settings_file}.</Text>
        )}
        {p.isBusy ? <Text dimColor>Saving…</Text> : null}
        {p.error ? <Text color="error">{p.error}</Text> : null}
        {p.note ? <Text color="success">{p.note}</Text> : null}
        {glanceRow}
        <Text dimColor>Saved in {loaded.settings_file}. Claude has no tool that changes them.</Text>
      </Box>
    )
  })
}
