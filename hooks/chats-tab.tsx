// The dashboard's Chats tab (hooks/dashboard.tsx draws it): browse chats and read them in the pane, and
// search Telegram, without Claude.
//
// The list pages through the main chat list with a filter (All, Unread, Personal, Groups, Channels). The
// search field filters the loaded chats as it is typed; Enter searches Telegram for chats by name and for
// messages (the server's /search). Pressing a chat opens it here: its recent messages, older ones on
// request. None of it is a prompt, so browsing costs no tokens.
//
// The open chat's buttons ask Claude (Catch up, Ask Claude, Draft reply). Like every prompt of the mod
// they name the chat by @username or id, never by its title or its messages, which other people wrote.
// Mark read is the one button here that changes Telegram.

import { atom, read, update } from 'claude-code'
import type { EngineInterface, RenderElement, RenderInput } from 'claude-code'

import type { ChatFilter, ChatHeader, ChatPreview, ChatsView, DashboardPane, FoundMessage, MessageItem, OpenChat } from '../types'
import { avatar, badge, caption, clip, hint, hotkey, iconButton, kindWords, placeholder, segmented } from './kit'
import { pictureOf, wantPictures } from './pictures'
import { askClaude, callServer, chatRef, NOT_RUNNING, refreshSummary, reported } from './server'

const PANE = 'telegram'

// The same values hooks/dashboard.tsx declares (an atom is read in the file that declares it).
const view = atom({ plugin: 'unofficial-telegram-client', key: 'dashboard' } as const, { tab: 'overview' }, { shape: 'dashboard-2' })
const pictures = atom({ plugin: 'unofficial-telegram-client', key: 'pictures' } as const, 0)
// Change the tags when ChatsView or OpenChat change: they decline what an earlier version stored.
const chats = atom({ plugin: 'unofficial-telegram-client', key: 'chats' } as const, { filter: 'all', items: [], query: '' }, { shape: 'chats-1' })
const open = atom({ plugin: 'unofficial-telegram-client', key: 'chat' } as const, null, { shape: 'chat-1' })

const FILTERS: { value: ChatFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'unread', label: 'Unread' },
  { value: 'personal', label: 'Personal' },
  { value: 'groups', label: 'Groups' },
  { value: 'channels', label: 'Channels' },
]

const SAVED_TITLE = 'Saved Messages'

/** A server answer's JSON, or throws its error text. */
function answer<T>(res: { text: string; isError: boolean } | null): T {
  if (!res) throw new Error(NOT_RUNNING)
  if (res.isError) throw new Error(res.text)
  return JSON.parse(res.text) as T
}

const message = (err: unknown) => (err instanceof Error ? err.message : String(err))

/** Loads the first page of chats for a filter, or the next page of the current one. */
export async function loadChats($: EngineInterface, filter?: ChatFilter, more = false): Promise<void> {
  const before = await read($, chats)
  const f = filter ?? before.filter
  if (before.isLoading && f === before.filter) return
  await update($, chats, (c) => ({ ...c, filter: f, items: more ? c.items : f === c.filter ? c.items : [], isLoading: true, error: undefined }))
  try {
    const page = answer<{ chats: ChatPreview[]; next_cursor?: string }>(
      await callServer($, 'chats', more && before.next ? { filter: f, cursor: before.next } : { filter: f }),
    )
    await update($, chats, (c) => (c.filter !== f ? c : { ...c, items: more ? [...c.items, ...page.chats] : page.chats, next: page.next_cursor, isLoading: false }))
    wantPictures($, page.chats.filter((c) => c.photo).map((c) => ({ chat: c.id })))
  } catch (err) {
    await update($, chats, (c) => ({ ...c, isLoading: false, error: message(err) }))
  }
}

/** The Chats tab with nothing loaded yet loads its first page. */
export async function ensureChats($: EngineInterface): Promise<void> {
  const c = await read($, chats)
  if (c.items.length === 0 && !c.isLoading && !c.error) await loadChats($)
}

/** Opens a chat in the Chats tab and loads its latest messages (or those up to `focus`). */
export async function openChat($: EngineInterface, chat: ChatHeader, opts: { focus?: number; unread?: number; isSaved?: true } = {}): Promise<void> {
  await update($, view, (v): DashboardPane => ({ ...v, tab: 'chats' }))
  await update($, open, () => ({ chat, messages: [], isLoading: true, focus: opts.focus, unread: opts.unread, isSaved: opts.isSaved }))
  await loadHistory($, opts.focus === undefined ? undefined : opts.focus + 1)
}

/** Loads messages of the open chat: the latest, or the page before `before` (older). */
async function loadHistory($: EngineInterface, before?: number): Promise<void> {
  const current = await read($, open)
  if (!current) return
  const id = current.chat.id
  const older = before !== undefined && current.messages.length > 0
  await update($, open, (o) => (o ? { ...o, isLoading: true, error: undefined } : o))
  try {
    const page = answer<{ chat: ChatHeader; messages: MessageItem[]; older?: number }>(
      await callServer($, 'history', { chat: current.isSaved ? 'me' : id, ...(before ? { before } : {}) }),
    )
    await update($, open, (o) =>
      o && o.chat.id === id
        ? {
            ...o,
            chat: !page.chat ? o.chat : o.isSaved ? { ...page.chat, title: SAVED_TITLE, photo: undefined } : page.chat,
            messages: older ? [...page.messages, ...o.messages] : page.messages,
            older: page.older,
            isLoading: false,
          }
        : o,
    )
    const photos = page.messages.filter((m) => m.photo).map((m) => ({ chat: page.chat.id, message: m.id }))
    wantPictures($, [...(page.chat.photo && !current.isSaved ? [{ chat: page.chat.id }] : []), ...photos.slice(-6)])
    // Show the newest message, the one the search found, or where the older page meets the rest.
    const to = current.focus !== undefined && !older ? { key: `msg-${current.focus}` } : older ? { key: `msg-${current.messages[0]?.id}` } : 'end'
    // Not awaited: the desktop app may never settle a scroll, and a press waits for its handler to end.
    void $.ui.scroll({ in: PANE, to: to as never, block: older ? 'start' : 'center' }).catch(() => undefined)
  } catch (err) {
    await update($, open, (o) => (o && o.chat.id === id ? { ...o, isLoading: false, error: message(err) } : o))
  }
}

async function search($: EngineInterface, text: string): Promise<void> {
  const query = text.trim()
  if (!query) return
  await update($, chats, (c) => ({ ...c, query, isSearching: true, searchError: undefined }))
  try {
    const found = answer<{ chats: ChatPreview[]; messages: FoundMessage[] }>(await callServer($, 'search', { query }))
    await update($, chats, (c) => ({ ...c, found: { query, chats: found.chats, messages: found.messages }, isSearching: false }))
    wantPictures(
      $,
      [...found.chats, ...found.messages.map((m) => m.chat)].filter((c) => c.photo).map((c) => ({ chat: c.id })),
    )
  } catch (err) {
    await update($, chats, (c) => ({ ...c, isSearching: false, searchError: message(err) }))
  }
}

async function markRead($: EngineInterface): Promise<void> {
  const o = await read($, open)
  if (!o) return
  await update($, open, (p) => (p ? { ...p, isMarking: true, error: undefined } : p))
  let error: string | undefined
  try {
    answer(await callServer($, 'mark_read', { chat: o.chat.id }))
  } catch (err) {
    error = message(err)
  }
  await update($, open, (p) => (p ? { ...p, isMarking: false, unread: error ? p.unread : 0, error: error ? `Couldn't mark it as read: ${error}` : undefined } : p))
  if (!error) await update($, chats, (c) => ({ ...c, items: c.items.map((i) => (i.id === o.chat.id ? { ...i, unread: 0, mentions: undefined, marked: undefined } : i)) }))
  await refreshSummary($)
}

/**
 * One chat in a list: its avatar (photo, or initials with its kind's mark), title, last message, time and
 * counts. Pressing its title opens it. The overview's unread list draws the same row.
 */
export async function chatRow($: EngineInterface, e: RenderInput<'Pane'>, c: ChatPreview, i: number): Promise<RenderElement> {
  const ui = $.ui.resolve(e)
  const { Box, Button, Text } = ui
  await read($, pictures) // redrawn when a photo arrives
  const nameWidth = Math.max(12, e.props.bodyColumns - (e.surface === 'terminal' ? 18 : 20))
  const preview = c.last ? `${c.last.from ? `${c.last.from}: ` : ''}${c.last.text}` : ''
  const words = [kindWords(e.surface, c.type, c.muted), c.public ? 'public' : ''].filter(Boolean).join(' · ')
  const count = c.unread ? (c.unread > 999 ? '999+' : String(c.unread)) : c.marked ? '•' : ''
  return (
    <Box key={`chat-${c.id}`} flexDirection="row" gap={1} alignItems="center" padding={e.surface === 'terminal' ? undefined : 'xs'}>
      {avatar(ui, e.surface, c.title, c.id, 36, { photo: pictureOf(c.id), kind: c.type })}
      <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
        <Box flexDirection="row" gap={1} alignItems="center">
          <Box flexGrow={1} flexShrink={1} minWidth={0}>
            <Button
              key={`open-${c.id}`}
              label={clip(c.title, nameWidth)}
              plain
              hotkey={hotkey(e.surface, i < 9 ? String(i + 1) : undefined)}
              onPress={() => reported($, openChat($, { id: c.id, title: c.title, username: c.username, type: c.type, photo: c.photo }, { unread: c.unread }))}
            />
          </Box>
          {words ? (
            <Text size="caption" dimColor>
              {words}
            </Text>
          ) : null}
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
      {count ? badge(ui, e.surface, count, c.muted || c.marked ? 'muted' : 'accent') : null}
    </Box>
  )
}

/** The Chats tab's body: the open chat, or the search field, filters and list. */
export async function chatsTab($: EngineInterface, e: RenderInput<'Pane'>): Promise<RenderElement> {
  const o = await read($, open)
  return o?.chat ? chatView($, e, o) : chatList($, e)
}

async function chatList($: EngineInterface, e: RenderInput<'Pane'>): Promise<RenderElement> {
  const ui = $.ui.resolve(e)
  const { Box, Button, Text } = ui
  const c = await read($, chats)
  const canType = e.surface !== 'mobile' && 'Input' in ui
  const q = c.query.trim().toLowerCase()
  const shown = q ? c.items.filter((i) => i.title.toLowerCase().includes(q) || (i.username ?? '').toLowerCase().includes(q)) : c.items
  const found = c.found && c.found.query === c.query.trim() ? c.found : undefined

  const searchBox = canType ? (
    <Box key="search" flexDirection="column" gap="xs">
      <Box flexDirection="row" gap="xs" alignItems="center">
        <Box flexGrow={1} flexShrink={1} minWidth={0}>
          {'Input' in ui ? (
            <ui.Input
              key={`search-${c.field ?? 0}`}
              placeholder="Search chats and messages"
              value={c.query}
              onInput={(value: string) => void update($, chats, (x) => ({ ...x, query: value, searchError: undefined }))}
              onSubmit={(value: string) => reported($, search($, value))}
            />
          ) : null}
        </Box>
        {c.query ? (
          <Button
            key="clear-search"
            label="×"
            plain
            dimColor
            onPress={() => void update($, chats, (x) => ({ ...x, query: '', found: undefined, searchError: undefined, field: (x.field ?? 0) + 1 }))}
          />
        ) : null}
      </Box>
      {c.query.trim() ? (
        <Box flexDirection="row" gap="xs" flexWrap="wrap" alignItems="center">
          <Button key="search-telegram" label={c.isSearching ? 'Searching…' : 'Search Telegram'} variant="primary" onPress={() => reported($, search($, c.query))} />
          <Button
            key="search-claude"
            label="Ask Claude to search"
            variant="secondary"
            onPress={() => void $.prompt.fill({ text: `Search my Telegram for ${c.query.trim()}` })}
          />
        </Box>
      ) : null}
      {c.searchError ? hint(ui, c.searchError, 'error') : null}
    </Box>
  ) : null

  const results = found ? (
    <Box key="found" flexDirection="column" gap="xs">
      {caption(ui, `Found for “${clip(found.query, 30)}”`)}
      {found.chats.length === 0 && found.messages.length === 0 ? <Text dimColor>Nothing found.</Text> : null}
      {await Promise.all(found.chats.map((x, i) => chatRow($, e, x, i)))}
      {found.messages.length ? caption(ui, 'Messages') : null}
      {found.messages.map((m) => foundRow($, e, m))}
    </Box>
  ) : null

  const list = (
    <Box key="list" flexDirection="column" gap="xs">
      {segmented(ui, e.surface, {
        key: 'filter',
        value: c.filter,
        options: FILTERS,
        onSelect: (value) => reported($, loadChats($, value as ChatFilter)),
      })}
      {c.items.length === 0 && c.isLoading ? <Text dimColor>Loading chats…</Text> : null}
      {c.error ? hint(ui, c.error, 'error') : null}
      {!c.isLoading && !c.error && shown.length === 0 ? <Text dimColor>{q ? 'No loaded chat has that name. Press Enter to search Telegram.' : 'No chats here.'}</Text> : null}
      {await Promise.all(shown.map((x, i) => chatRow($, e, x, i)))}
      {c.next && !q ? (
        <Box flexDirection="row">
          <Button key="more-chats" label={c.isLoading ? 'Loading…' : 'Load more'} variant="secondary" onPress={() => reported($, loadChats($, undefined, true))} />
        </Box>
      ) : null}
    </Box>
  )

  return (
    <Box flexDirection="column" gap="lg">
      {searchBox}
      {results}
      {list}
    </Box>
  )
}

/** A message the search found: its chat, sender and text; pressing it opens the chat there. */
function foundRow($: EngineInterface, e: RenderInput<'Pane'>, m: FoundMessage): RenderElement {
  const ui = $.ui.resolve(e)
  const { Box, Button, Text } = ui
  const width = Math.max(12, e.props.bodyColumns - (e.surface === 'terminal' ? 10 : 16))
  const text = m.text ?? m.media ?? m.service ?? ''
  return (
    <Box key={`found-${m.chat.id}-${m.id}`} flexDirection="row" gap={1} alignItems="center" padding={e.surface === 'terminal' ? undefined : 'xs'}>
      {avatar(ui, e.surface, m.chat.title, m.chat.id, 28, { photo: pictureOf(m.chat.id), kind: m.chat.type })}
      <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
        <Box flexDirection="row" gap={1}>
          <Box flexGrow={1} flexShrink={1} minWidth={0}>
            <Button key={`found-open-${m.chat.id}-${m.id}`} label={clip(m.chat.title, width)} plain onPress={() => reported($, openChat($, m.chat, { focus: m.id }))} />
          </Box>
          <Text size="caption" dimColor>
            {m.when}
          </Text>
        </Box>
        <Text dimColor wrap="truncate">
          {m.from && m.from !== m.chat.title ? `${m.from}: ` : ''}
          {text}
        </Text>
      </Box>
    </Box>
  )
}

/** The open chat: its header, what to ask Claude about it, and its messages, newest last. */
async function chatView($: EngineInterface, e: RenderInput<'Pane'>, o: OpenChat): Promise<RenderElement> {
  const ui = $.ui.resolve(e)
  const { Box, Button, Text } = ui
  await read($, pictures)
  const c = o.chat
  const isSaved = Boolean(o.isSaved)
  const ref = isSaved ? 'Saved Messages' : chatRef(c)
  const about = [c.type === 'user' ? '' : c.type, c.username ? `@${c.username}` : ''].filter(Boolean).join(' · ')

  const header = (
    <Box key="chat-head" flexDirection="row" gap={1} alignItems="center">
      {iconButton(ui, e.surface, { key: 'back', glyph: '‹', word: 'Chats', hotkey: 'b', onPress: () => void update($, open, () => null) })}
      {avatar(ui, e.surface, c.title, c.id, 32, { photo: isSaved ? undefined : pictureOf(c.id), kind: c.type })}
      <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
        <Text weight="semibold" wrap="truncate">
          {c.title}
        </Text>
        {about ? (
          <Text size="footnote" dimColor wrap="truncate">
            {about}
          </Text>
        ) : null}
      </Box>
    </Box>
  )

  const unread = o.unread ?? 0
  const actions = (
    <Box key="chat-actions" flexDirection="column" gap="xs">
      {caption(ui, 'Ask Claude')}
      <Box flexDirection="row" gap="xs" flexWrap="wrap">
        <Button
          key="chat-catch-up"
          label={unread ? 'Catch up' : 'Summarise'}
          variant="primary"
          hotkey={hotkey(e.surface, 'c')}
          onPress={() =>
            void askClaude(
              $,
              unread ? `Catch me up on my unread messages in the Telegram chat ${ref}` : `Summarise the recent messages in my Telegram chat ${ref}`,
            )
          }
        />
        <Button key="chat-ask" label="Ask…" variant="secondary" hotkey={hotkey(e.surface, 'k')} onPress={() => void $.prompt.fill({ text: `About my Telegram chat ${ref}: ` })} />
        {isSaved ? null : (
          <Button
            key="chat-draft"
            label="Draft reply"
            variant="secondary"
            hotkey={hotkey(e.surface, 'd')}
            onPress={() => void $.prompt.fill({ text: `Draft a reply in the Telegram chat ${ref}: ` })}
          />
        )}
        {unread && !isSaved ? (
          o.isMarking ? (
            <Text dimColor>Marking as read…</Text>
          ) : (
            <Button key="chat-read" label="Mark read" variant="secondary" onPress={() => reported($, markRead($))} />
          )
        ) : null}
      </Box>
      {o.error ? hint(ui, o.error, 'error') : null}
    </Box>
  )

  const items: RenderElement[] = []
  let day = ''
  for (const m of o.messages) {
    if (m.day !== day) {
      day = m.day
      items.push(
        <Box key={`day-${m.id}`} flexDirection="row" justifyContent="center">
          {caption(ui, m.day)}
        </Box>,
      )
    }
    items.push(messageRow(ui, e, c.id, m, o.focus === m.id))
  }

  const messages = (
    <Box key="messages" flexDirection="column" gap="sm">
      {o.older ? (
        <Box flexDirection="row" justifyContent="center">
          <Button key="older" label={o.isLoading ? 'Loading…' : 'Load older'} variant="secondary" onPress={() => reported($, loadHistory($, o.older))} />
        </Box>
      ) : null}
      {o.messages.length === 0 && o.isLoading ? <Text dimColor>Loading messages…</Text> : null}
      {o.messages.length === 0 && !o.isLoading && !o.error ? <Text dimColor>No messages yet.</Text> : null}
      {items}
    </Box>
  )

  return (
    <Box flexDirection="column" gap="lg">
      {header}
      {actions}
      {messages}
      {hint(ui, "Read here, not by Claude: nothing in this chat goes into the conversation. Reading it here doesn't mark it as read.")}
    </Box>
  )
}

function messageRow(ui: ReturnType<EngineInterface['ui']['resolve']>, e: RenderInput<'Pane'>, chat: number, m: MessageItem, isFocus: boolean): RenderElement {
  const { Box, Text } = ui
  if (m.service && !m.text) {
    return (
      <Box key={`msg-${m.id}`} flexDirection="row" justifyContent="center">
        <Text size="footnote" dimColor>
          {m.service}
        </Text>
      </Box>
    )
  }
  const photo = m.photo ? pictureOf(chat, m.id) : undefined
  const thumb =
    photo && e.surface !== 'terminal' && 'Svg' in ui ? (
      <ui.Svg
        source={`<svg xmlns="http://www.w3.org/2000/svg" width="200" height="150" viewBox="0 0 200 150"><image width="200" height="150" preserveAspectRatio="xMidYMid meet" href="data:${photo.mime};base64,${photo.data}"/></svg>`}
        alt={m.media ?? 'Photo'}
        width={200}
        height={150}
      />
    ) : null
  return (
    <Box
      key={`msg-${m.id}`}
      flexDirection="column"
      padding={e.surface === 'terminal' ? undefined : 'xs'}
      backgroundColor={isFocus && e.surface !== 'terminal' ? '#3390EC26' : undefined}
    >
      <Box flexDirection="row" gap={1}>
        {m.from ? (
          m.outgoing ? (
            <Text weight="semibold" color="suggestion">
              {m.from}
            </Text>
          ) : (
            <Text weight="semibold">{m.from}</Text>
          )
        ) : null}
        <Text size="caption" dimColor>
          {m.time}
        </Text>
      </Box>
      {thumb}
      {m.media && !thumb ? (
        <Text dimColor italic>
          {m.media}
        </Text>
      ) : null}
      {m.text ? <Text>{m.text}</Text> : null}
    </Box>
  )
}

/** The overview's way into the Saved Messages chat, read in the pane. */
export async function openSaved($: EngineInterface): Promise<void> {
  await openChat($, { id: 0, title: SAVED_TITLE, type: 'user' }, { isSaved: true })
}

/** The tab was chosen: shows the list (closing an open chat when chosen again) and loads it. */
export async function chooseChats($: EngineInterface, wasOn: boolean): Promise<void> {
  if (wasOn) await update($, open, () => null)
  await ensureChats($)
}

/** The overview's All chats: the Chats tab's list. */
export async function showChats($: EngineInterface): Promise<void> {
  await update($, open, () => null)
  await update($, view, (v): DashboardPane => ({ ...v, tab: 'chats' }))
  await ensureChats($)
}
