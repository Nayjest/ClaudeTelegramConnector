// The dashboard's Settings tab (hooks/dashboard.tsx draws it): the plugin's settings as a form, in
// sections, with one Save for them all.
//
// The form edits the settings.json keys a person is likely to change: the
// access level, the chats write tools may act on, the download folder, the
// send limit and how much of a message's text Claude sees. Each field checks
// what was typed as the server will, and says what's wrong under it. Save (or
// Enter in a field) sends the change to the plugin's server over its pane
// channel (hooks/server.ts); the server checks it with the same rules it loads
// the file by, writes the file and applies it at once (src/tools/settings.ts).
// The mod never writes the file itself. Settings an environment variable sets
// are shown, not offered.
//
// The tab also switches the at-a-glance line (hooks/status.tsx) and the notes
// for new messages (hooks/server.ts), which are the mod's own settings and
// apply at once.

import { atom, read, update } from 'claude-code'
import type { ElementConstructor, EngineInterface, InputProps, RenderElement, RenderInput } from 'claude-code'

import type { Glance, NotifyMode, SettingsDraft, SettingsPane, SettingsValues, SettingsView } from '../types'
import { caption, clip, hint, homePath, placeholder, segmented } from './kit'
import { callServer, NOT_RUNNING, setGlance, setNotify } from './server'

export const UNREACHABLE = `${NOT_RUNNING} Restart the session, or edit settings.json by hand.`

// The same values hooks/server.ts declares (an atom is read in the file that declares it).
const glance = atom({ plugin: 'unofficial-telegram-client', key: 'glance' } as const, 'band')
const notify = atom({ plugin: 'unofficial-telegram-client', key: 'notify' } as const, 'mentions')
// Change the tag when SettingsPane changes: it declines what an earlier version stored.
const pane = atom({ plugin: 'unofficial-telegram-client', key: 'settings' } as const, null, { shape: 'settings-2' })

export const LEVELS: Record<string, { label: string; detail: string }> = {
  'read-only': { label: 'Read only', detail: "Claude can read and search your chats. It can't send or change anything." },
  'read-write': { label: 'Read & write', detail: 'Claude can also send, edit and forward messages, react, save drafts and mark chats as read.' },
  full: { label: 'Full', detail: 'Claude can also delete messages, leave chats, block people and create groups.' },
}

const GLANCE: { value: Glance; label: string; detail: string }[] = [
  { value: 'band', label: 'Band', detail: 'The unread count above the prompt, with Catch up.' },
  { value: 'line', label: 'Status line', detail: 'The unread count in the status line under the prompt.' },
  { value: 'off', label: 'Off', detail: 'Nothing shows above or under the prompt.' },
]

const NOTIFY: { value: NotifyMode; label: string; detail: string }[] = [
  { value: 'mentions', label: 'Mentions & personal', detail: 'A note when someone writes to you, or mentions you in a group.' },
  { value: 'all', label: 'All', detail: 'A note for a new message in any chat that isn’t muted.' },
  { value: 'off', label: 'Off', detail: 'No notes. With At a glance off too, Telegram isn’t asked.' },
]

const CHAT_REF = [/^@?[A-Za-z][A-Za-z0-9_]{3,31}$/, /^(?:https?:\/\/)?(?:t|telegram)\.me\/[A-Za-z0-9_]{4,}\/?$/, /^-?\d{1,20}$/, /^me$/]
const BAD_CHAT = 'Use an @username, a t.me link or a numeric chat id.'

// The person's home folder, to show paths under it as ~.
let home: string | undefined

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

/** Why a number field's text won't save, as the server would refuse it; null when it will. */
export function numberError(text: string, limit: { min: number; max: number }): string | null {
  const t = text.trim()
  if (t === '') return null
  if (!/^\d+$/.test(t) || Number(t) < limit.min || Number(t) > limit.max) return `Enter a whole number from ${limit.min} to ${limit.max.toLocaleString('en-US')}.`
  return null
}

/** Whether a chat reference is one the server can look up. */
export function isChatRef(ref: string): boolean {
  return CHAT_REF.some((re) => re.test(ref))
}

/** Parses a /settings answer, or throws its error text. */
function parseView(res: { text: string; isError: boolean }): SettingsView & Record<string, unknown> {
  if (res.isError) throw new Error(res.text)
  return JSON.parse(res.text) as SettingsView & Record<string, unknown>
}

/** Loads the settings from the server, keeping a draft that has changes. */
export async function loadSettings($: EngineInterface): Promise<void> {
  if (home === undefined) home = ((await $.env.get('USERPROFILE')) || (await $.env.get('HOME'))) ?? ''
  const before = await read($, pane)
  if (before?.draft && before.loaded && Object.keys(changes(before.loaded.values, before.draft)).length > 0) return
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

async function addChats($: EngineInterface, text: string): Promise<void> {
  const refs = text.split(/[\s,]+/).filter(Boolean)
  if (refs.length === 0) return
  const bad = refs.find((r) => !isChatRef(r))
  if (bad) {
    await update($, pane, (p) => (p ? { ...p, chatInput: text, chatError: `"${clip(bad, 40)}" isn't a chat. ${BAD_CHAT}` } : p))
    return
  }
  await update($, pane, (p) =>
    p?.draft
      ? {
          ...p,
          draft: { ...p.draft, allowed_chats: [...new Set([...p.draft.allowed_chats, ...refs])] },
          chatInput: '',
          chatError: undefined,
          chatField: (p.chatField ?? 0) + 1,
          note: undefined,
          error: undefined,
        }
      : p,
  )
}

/** The line Save leaves: what changed now, and what waits for a restart. */
function savedNote(saved: Record<string, unknown>): string {
  const parts = ['Saved.']
  if (saved.tools_added || saved.tools_removed) parts.push("Claude's tools follow the new access level from its next request.")
  if (Array.isArray(saved.restart_needed)) parts.push(`${saved.restart_needed.join(', ')} changed in the file too; that applies after you restart Claude Code.`)
  return parts.join(' ')
}

async function save($: EngineInterface): Promise<void> {
  const p = await read($, pane)
  if (!p?.loaded || !p.draft || p.isBusy) return
  const set = changes(p.loaded.values, p.draft)
  if (Object.keys(set).length === 0) return
  const limits = p.loaded.limits
  if (numberError(p.draft.sends_per_minute, limits.sends_per_minute) || numberError(p.draft.max_text_length, limits.max_text_length)) {
    await update($, pane, (q) => (q ? { ...q, error: 'Fix the fields marked above, then save.' } : q))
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

/** Saves the person's own app id, or (null) goes back to the built-in one. It applies from the next session. */
async function saveApp($: EngineInterface, own: { id: string; hash: string } | null): Promise<void> {
  if (own && !/^\d{1,10}$/.test(own.id.trim())) {
    await update($, pane, (q) => (q ? { ...q, app: { ...q.app, error: 'api_id is the number shown at my.telegram.org.' } } : q))
    return
  }
  if (own && !/^[0-9a-f]{32}$/i.test(own.hash.trim())) {
    await update($, pane, (q) => (q ? { ...q, app: { ...q.app, error: 'api_hash is the 32-character code shown at my.telegram.org.' } } : q))
    return
  }
  await update($, pane, (q) => (q ? { ...q, app: { ...q.app, isBusy: true, error: undefined } } : q))
  try {
    const res = await callServer($, 'settings', { set: own ? { api_id: own.id.trim(), api_hash: own.hash.trim() } : { api_id: null, api_hash: null } })
    if (!res) throw new Error(UNREACHABLE)
    const saved = parseView(res)
    // The typed hash leaves the state with the form.
    await update($, pane, (q) => (q ? { ...q, loaded: saved, app: { field: (q.app?.field ?? 0) + 1, note: own ? 'Saved. Your app is used from the next session.' : 'Saved. The built-in app is used from the next session.' } } : q))
  } catch (err) {
    await update($, pane, (q) => (q ? { ...q, app: { ...q.app, isBusy: false, error: err instanceof Error ? err.message : String(err) } } : q))
  }
}

/** "Full access · any chat · 20/min", for the overview; null before the settings load. */
export async function accessGlance($: EngineInterface): Promise<string | null> {
  const v = (await read($, pane))?.loaded?.values
  if (!v) return null
  const chats = v.allowed_chats.length === 0 ? 'any chat' : v.allowed_chats.length === 1 ? '1 chat' : `${v.allowed_chats.length} chats`
  const level = v.access_level === 'read-only' ? 'Read-only access' : v.access_level === 'read-write' ? 'Read & write access' : 'Full access'
  return v.access_level === 'read-only' ? level : `${level} · ${chats} · ${v.sends_per_minute}/min`
}

/** Whether the access level lets the person send from the pane; null before the settings load. */
export async function canSend($: EngineInterface): Promise<boolean | null> {
  const level = (await read($, pane))?.loaded?.values.access_level
  return level === undefined ? null : level !== 'read-only'
}

/** Whether the Settings tab holds changes not saved yet. */
export async function hasUnsavedSettings($: EngineInterface): Promise<boolean> {
  const p = await read($, pane)
  return Boolean(p?.loaded && p.draft && Object.keys(changes(p.loaded.values, p.draft)).length > 0)
}

/** The settings as plain lines, for where no pane can be shown. */
export async function settingsText($: EngineInterface): Promise<string> {
  const p = await read($, pane)
  if (!p?.loaded) return p?.error ?? UNREACHABLE
  const v = p.loaded.values
  return [
    `Access: ${LEVELS[v.access_level]?.label ?? v.access_level}.`,
    `Allowed chats: ${v.allowed_chats.length ? v.allowed_chats.join(', ') : 'any'}.`,
    `Downloads: ${homePath(v.download_dir, home)}.`,
    `Sends per minute: ${v.sends_per_minute}. Text length: ${v.max_text_length}.`,
    `To change them, edit ${homePath(p.loaded.settings_file, home)}.`,
  ].join(' ')
}

/** The Settings tab's body. */
export async function settingsTab($: EngineInterface, e: RenderInput<'Pane'>): Promise<RenderElement> {
  const ui = $.ui.resolve(e)
  const { Box, Text, Button } = ui
  const p = await read($, pane)
  const mode = await read($, glance)
  const canEdit = e.surface !== 'mobile' && 'Input' in ui
  // Drawn only where canEdit holds, which needs the table's Input.
  const Input = (ui as { Input: ElementConstructor<InputProps> }).Input
  const wide = e.props.bodyColumns >= 60

  if (!p || (p.isBusy && !p.loaded)) return placeholder(ui, 'Loading the settings…')
  if (!p.loaded || !p.draft) return placeholder(ui, "The settings can't be loaded.", p.error ?? UNREACHABLE, 'error')

  const { loaded, draft } = p
  const env = loaded.overridden
  const limits = loaded.limits
  const set = changes(loaded.values, draft)
  const dirty = Object.keys(set).length
  const locked = (key: keyof SettingsValues) => Boolean(env[key]) || !canEdit
  const fromEnv = (key: keyof SettingsValues) => (env[key] ? hint(ui, `Set by the ${env[key]} environment variable.`, 'warning') : null)
  const section = (key: string, title: string, ...children: (RenderElement | null)[]) => (
    <Box key={key} flexDirection="column" gap="xs">
      {caption(ui, title)}
      {children}
    </Box>
  )

  // Access level: three choices, the chosen one explained.
  const level = section(
    'access',
    'Access level',
    segmented(ui, e.surface, {
      key: 'access_level',
      value: draft.access_level,
      options: loaded.access_levels.map((value) => ({ value, label: LEVELS[value]?.label ?? value })),
      onSelect: (value) => void editDraft($, (d) => ({ ...d, access_level: value })),
      isDisabled: locked('access_level'),
    }),
    <Text dimColor>{LEVELS[draft.access_level]?.detail ?? ''}</Text>,
    fromEnv('access_level'),
  )

  // Allowed chats: removable chips, and a field to add more.
  const chip = (chat: string) => (
    <Box
      key={`chat-${chat}`}
      flexDirection="row"
      gap="xs"
      alignItems="center"
      paddingX={e.surface === 'terminal' ? 0 : 1}
      backgroundColor={e.surface === 'terminal' ? undefined : '#8E8E9326'}
    >
      <Text>{chat}</Text>
      {locked('allowed_chats') ? null : (
        <Button
          key={`remove-${chat}`}
          label="×"
          plain
          dimColor
          onPress={() => void editDraft($, (d) => ({ ...d, allowed_chats: d.allowed_chats.filter((c) => c !== chat) }))}
        />
      )}
    </Box>
  )
  const chats = section(
    'chats',
    'Allowed chats',
    draft.allowed_chats.length === 0 ? (
      <Text>Any chat</Text>
    ) : (
      <Box flexDirection="row" gap="xs" flexWrap="wrap">
        {draft.allowed_chats.map(chip)}
      </Box>
    ),
    locked('allowed_chats') ? null : (
      <Box flexDirection="row" gap="xs" alignItems="center">
        <Box flexShrink={1} minWidth={0}>
          <Input
            key={`add-chat-${p.chatField ?? 0}`}
            placeholder="@username, t.me link or chat id"
            value={p.chatInput ?? ''}
            onInput={(value: string) => void update($, pane, (q) => (q ? { ...q, chatInput: value, chatError: undefined } : q))}
            onSubmit={(value: string) => void addChats($, value)}
          />
        </Box>
        <Button key="add-chat" label="Add" variant="secondary" onPress={() => void read($, pane).then((q) => addChats($, q?.chatInput ?? ''))} />
      </Box>
    ),
    p.chatError
      ? hint(ui, p.chatError, 'error')
      : (fromEnv('allowed_chats') ?? hint(ui, "Claude sends and changes things only in these chats. Empty: any chat. Reading isn't limited.")),
  )

  // Limits: two short number fields, side by side where there's room.
  const numberField = (key: 'sends_per_minute' | 'max_text_length', label: string, unit: string) => {
    const limit = limits[key]
    const error = numberError(draft[key], limit)
    return (
      <Box key={`field-${key}`} flexDirection="column" gap="xs" flexGrow={1}>
        <Text weight="medium">{label}</Text>
        {locked(key) ? (
          <Text>{String(loaded.values[key])}</Text>
        ) : (
          <Box width={14}>
            <Input
              key={key}
              value={draft[key]}
              placeholder={String(limit.default)}
              onInput={(value: string) => void editDraft($, (d) => ({ ...d, [key]: value }))}
              onSubmit={(value: string) => void editDraft($, (d) => ({ ...d, [key]: value })).then(() => save($))}
            />
          </Box>
        )}
        {error
          ? hint(ui, error, 'error')
          : (fromEnv(key) ?? hint(ui, `${unit}, ${limit.min.toLocaleString('en-US')}–${limit.max.toLocaleString('en-US')}. Empty: ${limit.default.toLocaleString('en-US')}.`))}
      </Box>
    )
  }
  const limitsSection = section(
    'limits',
    'Limits',
    <Box flexDirection={wide ? 'row' : 'column'} gap={1}>
      {numberField('sends_per_minute', 'Sends per minute', 'Messages Claude may send a minute')}
      {numberField('max_text_length', 'Message text length', 'Characters of each message Claude reads')}
    </Box>,
  )

  // Downloads: the folder, changed on request.
  const folder = section(
    'downloads',
    'Downloads',
    p.isEditingFolder && !locked('download_dir') ? (
      <Input
        key="download_dir"
        value={draft.download_dir}
        autoFocus
        onInput={(value: string) => void editDraft($, (d) => ({ ...d, download_dir: value }))}
        onSubmit={(value: string) => void editDraft($, (d) => ({ ...d, download_dir: value })).then(() => save($))}
      />
    ) : (
      <Box flexDirection="row" gap={1} alignItems="center">
        <Box flexShrink={1} minWidth={0}>
          <Text mono wrap="truncate-middle">
            {homePath(draft.download_dir, home)}
          </Text>
        </Box>
        {locked('download_dir') ? null : (
          <Button
            key="change-folder"
            label="Change"
            variant="secondary"
            onPress={() => void update($, pane, (q) => (q ? { ...q, isEditingFolder: true } : q))}
          />
        )}
      </Box>
    ),
    fromEnv('download_dir') ?? hint(ui, p.isEditingFolder ? 'A folder path. Empty: the default folder.' : 'Where Claude saves the files it downloads from chats.'),
  )

  // The at-a-glance line: the mod's own setting, applied at once.
  const glanceSection = section(
    'glance',
    'At a glance',
    segmented(ui, e.surface, {
      key: 'glance',
      value: mode,
      options: GLANCE,
      onSelect: (value) => void setGlance($, value as Glance),
      isDisabled: !canEdit,
    }),
    hint(ui, `${GLANCE.find((g) => g.value === mode)?.detail ?? ''} Applies at once.`),
  )

  // Notes for new messages: the mod's own setting, applied at once.
  const notifyMode = await read($, notify)
  const notifySection = section(
    'notify',
    'New messages',
    segmented(ui, e.surface, {
      key: 'notify',
      value: notifyMode,
      options: NOTIFY,
      onSelect: (value) => void setNotify($, value as NotifyMode),
      isDisabled: !canEdit,
    }),
    hint(
      ui,
      `${NOTIFY.find((n) => n.value === notifyMode)?.detail ?? ''}${notifyMode === 'off' ? '' : ' Checked each minute; a toast here and the chat on the band, with Open. Muted chats never.'}`,
    ),
  )

  // One way to save: the bar above the form, which shows what is pending. At the top, so it is in view
  // in a pane shorter than the form (the desktop app scrolls panes only by their own scrollbar).
  // Nothing pending and nothing to say: no bar, so no empty row above the form.
  const footer = !canEdit ? (
    hint(ui, 'Change these in the terminal or the desktop app.')
  ) : !dirty && !p.error && !p.note ? null : (
    <Box key="save-bar" flexDirection="column" gap="xs">
      {dirty ? (
        <Box flexDirection="row" gap="xs" alignItems="center" flexWrap="wrap">
          <Button key="save" label={p.isBusy ? 'Saving…' : 'Save changes'} variant="primary" onPress={() => void save($)} />
          <Button
            key="discard"
            label="Discard"
            variant="secondary"
            onPress={() =>
              void update($, pane, (q) =>
                q?.loaded ? { loaded: q.loaded, draft: draftFrom(q.loaded.values), chatField: (q.chatField ?? 0) + 1 } : q,
              )
            }
          />
          <Text dimColor>{dirty === 1 ? '1 unsaved change' : `${dirty} unsaved changes`}</Text>
        </Box>
      ) : null}
      {p.error ? hint(ui, p.error, 'error') : null}
      {p.note && !dirty ? hint(ui, p.note, 'success') : null}
    </Box>
  )

  // Advanced: the Telegram app id. Its own small form: it applies from the next session, not at once.
  const app = loaded.app
  const form = p.app ?? {}
  const appLine = !app
    ? null
    : app.custom
      ? `Your app ${app.api_id ?? ''} · api_hash ends …${app.hash_end ?? ''}`
      : 'The built-in app, shared by everyone who uses this plugin.'
  const advanced = !app
    ? null
    : section(
        'advanced',
        'Advanced · Telegram app',
        <Text>{appLine}</Text>,
        app.from_env ? (
          hint(ui, `Set by the ${app.from_env} environment variable.`, 'warning')
        ) : !canEdit ? null : form.isEditing ? (
          <Box key="app-form" flexDirection="column" gap="xs">
            <Text weight="medium">api_id</Text>
            <Box width={16}>
              <Input
                key={`api-id-${form.field ?? 0}`}
                value={form.id ?? ''}
                placeholder="1234567"
                onInput={(value: string) => void update($, pane, (q) => (q ? { ...q, app: { ...q.app, id: value, error: undefined } } : q))}
                onSubmit={(value: string) => void update($, pane, (q) => (q ? { ...q, app: { ...q.app, id: value } } : q))}
              />
            </Box>
            <Text weight="medium">api_hash</Text>
            <Input
              key={`api-hash-${form.field ?? 0}`}
              value={form.hash ?? ''}
              placeholder="32 characters"
              onInput={(value: string) => void update($, pane, (q) => (q ? { ...q, app: { ...q.app, hash: value, error: undefined } } : q))}
              onSubmit={(value: string) => void saveApp($, { id: form.id ?? '', hash: value })}
            />
            {hint(ui, 'It shows as you type. It goes only to settings.json on this computer, never to Claude, and is never shown again.')}
            <Box flexDirection="row" gap="xs" flexWrap="wrap" alignItems="center">
              <Button key="app-save" label={form.isBusy ? 'Saving…' : 'Save app id'} variant="primary" onPress={() => void saveApp($, { id: form.id ?? '', hash: form.hash ?? '' })} />
              <Button key="app-cancel" label="Cancel" variant="secondary" onPress={() => void update($, pane, (q) => (q ? { ...q, app: { field: (q.app?.field ?? 0) + 1 } } : q))} />
              {'Link' in ui ? <ui.Link href="https://my.telegram.org/apps" label="my.telegram.org" /> : null}
            </Box>
          </Box>
        ) : (
          <Box key="app-buttons" flexDirection="row" gap="xs" flexWrap="wrap">
            <Button
              key="app-edit"
              label={app.custom ? 'Change' : 'Use my own app'}
              variant="secondary"
              onPress={() => void update($, pane, (q) => (q ? { ...q, app: { isEditing: true, id: app.custom && app.api_id ? String(app.api_id) : '', field: (q.app?.field ?? 0) + 1 } } : q))}
            />
            {app.custom ? <Button key="app-reset" label="Use the built-in app" variant="secondary" onPress={() => void saveApp($, null)} /> : null}
          </Box>
        ),
        form.error ? hint(ui, form.error, 'error') : null,
        form.note ? hint(ui, form.note, 'success') : null,
        app.pending && !form.note ? hint(ui, 'Saved; applies from the next session.', 'warning') : null,
        hint(ui, "Optional: an app id of your own from my.telegram.org. It applies from the next session, and your login stays. If Telegram refuses it, log out and log in again."),
      )

  return (
    <Box flexDirection="column" gap="lg">
      {footer}
      {level}
      {chats}
      {limitsSection}
      {folder}
      {glanceSection}
      {notifySection}
      {advanced}
      {hint(ui, `Saved in ${homePath(loaded.settings_file, home)}. Claude has no tool that changes them.`)}
    </Box>
  )
}
