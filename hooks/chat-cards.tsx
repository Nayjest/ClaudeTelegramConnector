// Chat cards: draws this plugin's tool calls and results as Telegram-style
// cards instead of raw JSON, in the terminal, the Desktop app and VS Code.
//
// - Call row (ToolUse): a one-line summary ("Telegram · Read history · Saved
//   Messages"). For calls that send or change something, the exact recipient
//   and text as a message bubble, visible while the permission prompt asks.
// - Result (ToolResult): chats with unread badges, messages with sender, time,
//   media and replies, account and chat details, and the pictures view_images
//   showed Claude (an Svg on the desktop and in VS Code, an Image in a terminal
//   that draws pictures, which takes PNG only; a text line elsewhere).
//
// Pure drawing: no network, files or tool calls. Expanded views (ctrl+o,
// --verbose) keep Claude Code's own raw rendering, and anything this module
// doesn't recognise is passed through unchanged.

import type { BoxProps, ElementConstructor, EngineInterface, ImageProps, On, RenderElement, SvgProps, TextProps } from 'claude-code'

const PREFIX = 'mcp__plugin_unofficial-telegram-client_telegram__'

type Json = Record<string, unknown>
// The element table of the surface being drawn on; every surface has Box and Text. Pictures are an
// Image on the terminal and an Svg elsewhere; a table names every element, drawing a fragment for one
// its surface lacks, so pictures() keeps only the one the surface draws.
type Ui = {
  Box: ElementConstructor<BoxProps>
  Text: ElementConstructor<TextProps>
  Image?: ElementConstructor<ImageProps>
  Svg?: ElementConstructor<SvgProps>
}
type Card = RenderElement | null

/** One-line descriptions of each tool for the call row. */
const ACTIONS: Record<string, string> = {
  status: 'Check connection',
  login: 'Log in',
  logout: 'Log out',
  list_dialogs: 'List chats',
  get_chat: 'Chat info',
  get_history: 'Read history',
  get_messages: 'Read messages',
  search_messages: 'Search messages',
  get_replies: 'Read replies',
  list_forum_topics: 'List topics',
  get_participants: 'List members',
  list_contacts: 'List contacts',
  list_folders: 'List folders',
  download_media: 'Download media',
  view_images: 'View images',
  send_message: 'Send message',
  send_file: 'Send file',
  edit_message: 'Edit message',
  forward_messages: 'Forward messages',
  react: 'React',
  mark_read: 'Mark as read',
  set_draft: 'Save draft',
  pin_message: 'Pin message',
  archive_chat: 'Archive chat',
  mute_chat: 'Mute chat',
  delete_messages: 'Delete messages',
  leave_chat: 'Leave chat',
  join_chat: 'Join chat',
  block_user: 'Block user',
  create_group: 'Create group',
  add_chat_members: 'Add members',
  add_contact: 'Add contact',
  delete_contact: 'Delete contact',
}

/** Calls whose content other people will see: previewed as a bubble before they run. */
const OUTGOING = new Set(['send_message', 'send_file', 'edit_message', 'set_draft', 'forward_messages'])
const DESTRUCTIVE = new Set(['delete_messages', 'leave_chat', 'block_user', 'delete_contact', 'logout'])

export function registerChatCards(on: On): void {
  // This plugin's calls seen in a group. The desktop app keeps groups folded under its own toggle and
  // doesn't say whether a row is drawn in full; a row it opens from a group has no ToolResult under it,
  // so the row draws its result itself.
  const grouped = new Set<string>()

  // Claude Code folds runs of read-only calls into one line ("Called … 3 times"). Unfold runs of this
  // plugin's calls, so each one shows as a card.
  on('ui.render', { component: 'ToolGroup' }, async ($, e, next) => {
    const calls = e.props.calls
    for (const c of calls) if (c.tool_use_id && toolName(c.tool) !== null) grouped.add(c.tool_use_id)
    // ToolSearch often loads this plugin's deferred tools just before the calls, in the same run.
    const ours =
      e.props.isCallsOnly !== false &&
      calls.some((c) => toolName(c.tool) !== null) &&
      calls.every((c) => toolName(c.tool) !== null || c.tool === 'ToolSearch')
    if (!ours || e.props.isExpanded) return next(e)
    return next({ ...e, props: { ...e.props, isExpanded: true } })
  }).catch(($, e, next) => (next.called ? undefined : next(e)))

  on('ui.render', { component: 'ToolUse' }, async ($, e, next) => {
    const name = toolName(e.props.tool)
    if (!name || name === 'login_pane') return next(e)
    const ui = pictures($.ui.resolve(e), e.surface)
    const row = callRow(ui, name, (e.props.input ?? {}) as Json, e.props.isErrored, e.props.isRunning)
    // A row unfolded from a group (or the ctrl+o view) draws its result inline; a standalone row's
    // result is its own ToolResult, drawn below.
    const isFull = e.props.isExpanded ?? grouped.has(e.props.tool_use_id)
    if (!isFull || e.props.isRunning || e.props.isErrored) return row
    const data = parseResult(e.props.output)
    const card = data ? resultCard(ui, name, data, (e.props.input ?? {}) as Json, await picturesOf($, e.props.output)) : null
    return card ? (
      <ui.Box flexDirection="column">
        {row}
        <ui.Box paddingLeft={2}>{card}</ui.Box>
      </ui.Box>
    ) : (
      row
    )
  }).catch(($, e, next) => (next.called ? undefined : next(e)))

  on('ui.render', { component: 'ToolResult' }, async ($, e, next) => {
    const name = toolName(e.props.tool)
    if (!name || e.props.isErrored || e.props.isExpanded) return next(e)
    const data = parseResult(e.props.output)
    if (!data) return next(e)
    const ui = pictures($.ui.resolve(e), e.surface)
    const card = resultCard(ui, name, data, {}, await picturesOf($, e.props.output))
    return card ?? next(e)
  }).catch(($, e, next) => (next.called ? undefined : next(e)))
}

function pictures(table: Ui, surface: string): Ui {
  const { Box, Text } = table
  return surface === 'terminal' ? { Box, Text, Image: table.Image } : { Box, Text, Svg: table.Svg }
}

function toolName(tool: unknown): string | null {
  return typeof tool === 'string' && tool.startsWith(PREFIX) ? tool.slice(PREFIX.length) : null
}

/** The tool's JSON result, from whichever shape the surface hands over. */
export function parseResult(output: unknown): Json | null {
  if (typeof output === 'string') return parseObject(output) ?? parseObject(withoutImageNotes(output))
  let blocks: unknown[] | undefined
  if (Array.isArray(output)) blocks = output
  else if (output && typeof output === 'object') {
    const o = output as Json
    if (o.structuredContent && typeof o.structuredContent === 'object') return o.structuredContent as Json
    if (Array.isArray(o.content)) blocks = o.content
    else if (typeof o.text === 'string') return parseObject(o.text)
  }
  if (!blocks) return null
  // A text split over several blocks; else the block that is the JSON, as when Claude Code adds its own
  // text after an image ("[Image: source: …]").
  return parseObject(textOf(blocks)) ?? textBlocks(blocks).map(parseObject).find(Boolean) ?? null
}

function parseObject(text: string): Json | null {
  if (!text) return null
  try {
    const parsed: unknown = JSON.parse(text)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Json) : null
  } catch {
    return null
  }
}

/**
 * Claude Code's note after an image it saved: "[Image: source: <path>]". The desktop app hands a row
 * its result as one string, the JSON and then these notes, with the images only in those files.
 */
const IMAGE_NOTE = /^\[Image: source: (.+)\]$/
// Only the files Claude Code saved from this plugin's results.
const SAVED_IMAGE = /[\\/]tool-results[\\/]mcp-plugin_unofficial-telegram-client_telegram-blob-[\w-]+\.(jpe?g|png|webp)$/i
const MIME: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' }
// The images view_images returns are at most 1 MB each; a file over that isn't one of them.
const SAVED_MAX_BYTES = 1024 * 1024

function withoutImageNotes(text: string): string {
  return text
    .split('\n')
    .filter((line) => !IMAGE_NOTE.test(line.trim()))
    .join('\n')
}

/** The paths of the images Claude Code saved, from its notes in the result's text. */
export function savedImagePaths(output: unknown): string[] {
  const texts = typeof output === 'string' ? [output] : Array.isArray(output) ? textBlocks(output) : []
  const paths: string[] = []
  for (const text of texts) {
    for (const line of text.split('\n')) {
      const path = IMAGE_NOTE.exec(line.trim())?.[1]
      if (path && SAVED_IMAGE.test(path)) paths.push(path)
    }
  }
  return paths
}

// Saved images already read, by path: a row is drawn again on every change around it.
const savedImages = new Map<string, Picture | null>()

/** The result's pictures: its image blocks, else the files Claude Code saved them to. */
async function picturesOf($: EngineInterface, output: unknown): Promise<Picture[]> {
  const inline = imagesOf(output)
  if (inline.length) return inline
  const out: Picture[] = []
  for (const path of savedImagePaths(output)) {
    if (!savedImages.has(path)) {
      let pic: Picture | null = null
      try {
        const { size } = await $.fs.stat(path)
        if (size <= SAVED_MAX_BYTES) {
          const { base64 } = await $.fs.read(path, { as: 'bytes' })
          pic = { data: base64, mimeType: MIME[path.split('.').pop()!.toLowerCase()]! }
        }
      } catch {
        // Gone or unreadable: the facts line stands for it.
      }
      savedImages.set(path, pic)
    }
    const pic = savedImages.get(path)
    if (pic) out.push(pic)
  }
  return out
}

/** A picture of the result: base64 bytes and their type. */
export type Picture = { data: string; mimeType: string }

/**
 * The image blocks of the result, in order: MCP's `{ type, data, mimeType }`, or the API's
 * `{ type, source: { data, media_type } }` that Claude Code turns them into.
 */
export function imagesOf(output: unknown): Picture[] {
  const blocks = Array.isArray(output)
    ? output
    : output && typeof output === 'object' && Array.isArray((output as Json).content)
      ? ((output as Json).content as unknown[])
      : []
  const out: Picture[] = []
  for (const b of blocks) {
    if (!b || typeof b !== 'object' || (b as Json).type !== 'image') continue
    const block = b as Json
    const source = (block.source ?? block) as Json
    const data = source.data
    const mimeType = source.media_type ?? source.mimeType
    if (typeof data === 'string' && typeof mimeType === 'string') out.push({ data, mimeType })
  }
  return out
}

function textBlocks(blocks: unknown[]): string[] {
  return blocks.filter((b) => b && typeof b === 'object' && (b as Json).type === 'text').map((b) => String((b as Json).text ?? ''))
}

function textOf(blocks: unknown[]): string {
  return textBlocks(blocks).join('')
}

// ---- call row ----------------------------------------------------------------

function callRow(ui: Ui, name: string, input: Json, isErrored: boolean, isRunning: boolean): RenderElement {
  const { Box, Text } = ui
  const target = describeTarget(name, input)
  const head = (
    <Box flexDirection="row" gap={1}>
      <Text color={DESTRUCTIVE.has(name) ? 'warning' : 'claude'} weight="semibold">
        Telegram
      </Text>
      <Text weight="semibold">{ACTIONS[name] ?? name}</Text>
      {target ? <Text dimColor>· {target}</Text> : null}
      {isRunning ? <Text dimColor>…</Text> : null}
      {isErrored ? <Text color="error">failed</Text> : null}
    </Box>
  )
  const preview = OUTGOING.has(name) ? outgoingPreview(ui, name, input) : null
  return preview ? (
    <Box flexDirection="column">
      {head}
      {preview}
    </Box>
  ) : (
    head
  )
}

function describeTarget(name: string, input: Json): string {
  const s = (v: unknown) => (typeof v === 'string' || typeof v === 'number' ? String(v) : '')
  switch (name) {
    case 'search_messages':
      return [input.query ? `"${s(input.query)}"` : '', input.chat ? `in ${chatLabel(s(input.chat))}` : 'everywhere'].filter(Boolean).join(' ')
    case 'forward_messages':
      return `${countOf(input.message_ids)} from ${chatLabel(s(input.from_chat))} to ${chatLabel(s(input.to_chat))}`
    case 'delete_messages':
      return `${countOf(input.message_ids)} in ${chatLabel(s(input.chat))}`
    case 'block_user':
    case 'add_contact':
      return chatLabel(s(input.user))
    case 'create_group':
      return s(input.title)
    case 'list_dialogs':
      return input.unread_only ? 'unread only' : s(input.folder) === 'archived' ? 'archive' : ''
    default:
      return input.chat ? chatLabel(s(input.chat)) : ''
  }
}

function countOf(ids: unknown): string {
  const n = Array.isArray(ids) ? ids.length : 0
  return n === 1 ? '1 message' : `${n} messages`
}

function chatLabel(ref: string): string {
  return ref === 'me' ? 'Saved Messages' : ref
}

function outgoingPreview(ui: Ui, name: string, input: Json): Card {
  const { Box, Text } = ui
  const text =
    name === 'send_file'
      ? [`📎 ${String(input.path ?? '')}`, input.caption ? String(input.caption) : ''].filter(Boolean).join('\n')
      : name === 'forward_messages'
        ? ''
        : String(input.text ?? '')
  if (!text) return null
  const notes = [
    input.reply_to ? `reply to #${String(input.reply_to)}` : '',
    input.silent ? 'silent' : '',
    input.schedule_at ? `scheduled ${String(input.schedule_at)}` : '',
    name === 'set_draft' ? 'draft, not sent' : '',
    name === 'edit_message' ? `edits #${String(input.message_id)}` : '',
  ].filter(Boolean)
  return (
    <Box flexDirection="column" borderStyle="round" borderColor="claude" paddingX={1} marginTop={1}>
      <Text>{clip(text, 1200)}</Text>
      {notes.length ? <Text dimColor>{notes.join(' · ')}</Text> : null}
    </Box>
  )
}

// ---- result cards ------------------------------------------------------------

function resultCard(ui: Ui, name: string, data: Json, input: Json = {}, images: Picture[] = []): Card {
  switch (name) {
    case 'view_images':
      return Array.isArray(data.images) ? imageList(ui, data.images as Json[], images, data.skipped as Json[] | undefined) : null
    case 'list_dialogs':
      return Array.isArray(data.chats) ? chatList(ui, data.chats as Json[], Boolean(data.next_cursor)) : null
    case 'get_history':
    case 'get_messages':
    case 'search_messages':
    case 'get_replies': {
      const list = (data.messages ?? data.replies) as Json[] | undefined
      if (!Array.isArray(list)) return null
      const chat = (data.chat ?? data.thread_chat) as Json | undefined
      // The API names Saved Messages after the account itself.
      const title = input.chat === 'me' ? 'Saved Messages' : chat ? String(chat.name ?? chat.id) : ''
      return messageList(ui, list, title, data)
    }
    case 'get_chat':
      return chatCard(ui, data)
    case 'status':
    case 'login':
      return statusCard(ui, data)
    case 'send_message':
    case 'send_file':
    case 'edit_message':
      return data.message ? sentCard(ui, name, data.message as Json) : null
    default:
      return null
  }
}

function chatList(ui: Ui, chats: Json[], more: boolean): Card {
  const { Box, Text } = ui
  if (chats.length === 0) return <Text dimColor>No chats.</Text>
  return (
    <Box flexDirection="column">
      {chats.map((c) => {
        const last = c.last_message as Json | undefined
        return (
          <Box flexDirection="column">
            <Box flexDirection="row" gap={1}>
              <Text weight="semibold">{String(c.name ?? c.id)}</Text>
              <Text dimColor>{typeLabel(c.type)}</Text>
              {c.unread ? <Text color="claude">● {String(c.unread)} unread</Text> : null}
              {c.mentions ? <Text color="warning">@{String(c.mentions)}</Text> : null}
              {c.muted ? <Text dimColor>muted</Text> : null}
              {c.pinned ? <Text dimColor>pinned</Text> : null}
            </Box>
            {last ? (
              <Text dimColor wrap="truncate-end">
                {'  '}
                {last.outgoing ? 'You: ' : last.from ? `${String(last.from)}: ` : ''}
                {last.text ? oneLine(String(last.text)) : 'no text'}
                {last.date ? ` · ${when(String(last.date))}` : ''}
              </Text>
            ) : null}
          </Box>
        )
      })}
      {more ? <Text dimColor>More chats available.</Text> : null}
    </Box>
  )
}

function messageList(ui: Ui, messages: Json[], title: string, data: Json): Card {
  const { Box, Text } = ui
  const count = typeof data.total === 'number' ? `${messages.length} of ${data.total}` : `${messages.length}`
  // Newest first from the API; read top to bottom like a chat.
  const ordered = [...messages].reverse()
  return (
    <Box flexDirection="column" gap={1}>
      <Text dimColor>
        {title ? `${title} · ` : ''}
        {count} message{messages.length === 1 ? '' : 's'}
        {data.next_cursor ? ' · more available' : ''}
      </Text>
      {ordered.length === 0 ? <Text dimColor>No messages.</Text> : null}
      {ordered.map((m) => messageCard(ui, m, (data.peers ?? {}) as Peers, title))}
      {Array.isArray(data.sponsored_messages) && data.sponsored_messages.length ? (
        <Text dimColor>Sponsored by Telegram: {String((data.sponsored_messages[0] as Json).title ?? '')}</Text>
      ) : null}
    </Box>
  )
}

/** A result's `peers`: each sender or chat once, by id. */
type Peers = Record<string, Json>

/** A sender's or chat's name: from `peers` by id, or from the object older results inlined. */
export function peerName(ref: unknown, peers: Peers): string | undefined {
  if (ref && typeof ref === 'object') {
    const o = ref as Json
    return String(o.name ?? o.id)
  }
  if (typeof ref !== 'number' && typeof ref !== 'string') return undefined
  const peer = peers[String(ref)]
  return peer?.name ? String(peer.name) : String(ref)
}

/** `chatTitle`: the sender of a message with no `from`, a channel's own post. */
function messageCard(ui: Ui, m: Json, peers: Peers = {}, chatTitle = ''): Card {
  const { Box, Text } = ui
  const media = m.media as Json | string | undefined
  const chat = peerName(m.chat, peers)
  const sender = m.outgoing ? 'You' : (peerName(m.from, peers) ?? (chatTitle || chat || 'Unknown'))
  const meta = [
    m.date ? when(String(m.date)) : '',
    chat ? `in ${chat}` : '',
    m.reply_to ? `↩ #${String(m.reply_to)}` : '',
    m.forwarded_from ? `fwd from ${String(m.forwarded_from)}` : '',
    m.edited ? 'edited' : '',
    m.pinned ? 'pinned' : '',
    `#${String(m.id)}`,
  ].filter(Boolean)
  // `{ "👍": 3 }`, or the list of older results.
  const reactions = Array.isArray(m.reactions)
    ? (m.reactions as Json[]).map((r) => `${String(r.reaction)} ${String(r.count)}`).join('  ')
    : m.reactions && typeof m.reactions === 'object'
      ? Object.entries(m.reactions as Json).map(([emoji, count]) => `${emoji} ${String(count)}`).join('  ')
      : ''
  return (
    <Box flexDirection="column">
      <Box flexDirection="row" gap={1}>
        <Text weight="semibold" color={m.outgoing ? 'claude' : undefined}>
          {sender}
        </Text>
        <Text dimColor>{meta.join(' · ')}</Text>
      </Box>
      {m.service ? <Text dimColor italic>{serviceLabel(String(m.service))}</Text> : null}
      {media ? <Text color="subtle">{mediaLabel(media)}</Text> : null}
      {m.text ? <Text>{clip(String(m.text), 400)}</Text> : null}
      {reactions ? <Text dimColor>{reactions}</Text> : null}
    </Box>
  )
}

function imageList(ui: Ui, shown: Json[], images: Picture[], skipped: Json[] = []): Card {
  const { Box, Text } = ui
  return (
    <Box flexDirection="column" gap={1}>
      <Text dimColor>
        {shown.length === 1 ? '1 image' : `${shown.length} images`} shown to Claude
        {skipped.length ? ` · ${skipped.length} not shown` : ''}
      </Text>
      {shown.map((info, i) => {
        const facts = [
          info.kind === 'sticker' ? MEDIA_ICONS.sticker : info.kind === 'image file' ? '🖼 Image' : MEDIA_ICONS.photo,
          typeof info.width === 'number' && typeof info.height === 'number' ? `${info.width}×${info.height}` : '',
          typeof info.size_bytes === 'number' ? humanSize(info.size_bytes) : '',
          `#${String(info.message_id)}`,
        ].filter(Boolean)
        const alt = `Photo from message #${String(info.message_id)}`
        const pic = images[i] ? picture(ui, images[i], info, alt) : null
        return (
          <Box flexDirection="column">
            <Text color="subtle">{facts.join(' · ')}</Text>
            {pic}
            {info.caption ? <Text>{clip(String(info.caption), 400)}</Text> : null}
          </Box>
        )
      })}
      {skipped.map((s) => (
        <Text dimColor>
          #{String(s.message_id)} not shown: {String(s.reason ?? '')}
        </Text>
      ))}
    </Box>
  )
}

/** Longest the Svg's markup may be (SvgProps), and the most a terminal Image takes (ImageSource). */
const SVG_MAX_CHARS = 131072
const IMAGE_MAX_BASE64 = Math.floor((2 * 1024 * 1024 * 4) / 3)

/** The picture itself where the surface can draw it, else nothing: the facts line stands for it. */
function picture(ui: Ui, pic: Picture, info: Json, alt: string): Card {
  const pw = typeof info.width === 'number' && info.width > 0 ? info.width : 320
  const ph = typeof info.height === 'number' && info.height > 0 ? info.height : 320
  // Only an image type and base64 go into the markup.
  if (!/^image\/(jpeg|png|webp|gif)$/.test(pic.mimeType) || !/^[A-Za-z0-9+/]+=*$/.test(pic.data)) return null
  if (ui.Svg) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${pw}" height="${ph}" viewBox="0 0 ${pw} ${ph}"><image width="${pw}" height="${ph}" href="data:${pic.mimeType};base64,${pic.data}"/></svg>`
    if (svg.length > SVG_MAX_CHARS) return null
    const width = Math.min(pw, 360)
    return <ui.Svg source={svg} alt={alt} width={width} height={Math.max(1, Math.round((ph * width) / pw))} />
  }
  // The terminal decodes PNG only; Telegram's photos are JPEG, so most show as their facts line.
  if (ui.Image && pic.mimeType === 'image/png' && pic.data.length <= IMAGE_MAX_BASE64) {
    const columns = 40
    // A cell is about twice as tall as it is wide.
    const rows = Math.min(30, Math.max(1, Math.round((columns * ph) / pw / 2)))
    return <ui.Image source={{ png: pic.data }} columns={columns} rows={rows} alt={alt} />
  }
  return null
}

function chatCard(ui: Ui, c: Json): Card {
  const { Box, Text } = ui
  const facts = [
    typeLabel(c.type),
    c.username ? `@${String(c.username)}` : '',
    typeof c.members === 'number' ? `${c.members} members` : '',
    c.online ? `${String(c.online)} online` : '',
    c.status ? String(c.status) : '',
    c.is_admin ? 'you are admin' : '',
    c.scam || c.fake ? 'flagged as scam/fake by Telegram' : '',
  ].filter(Boolean)
  const about = (c.description ?? c.bio) as string | undefined
  return (
    <Box flexDirection="column">
      <Text weight="semibold">{String(c.name ?? c.id)}</Text>
      <Text dimColor>{facts.join(' · ')}</Text>
      {about ? <Text>{clip(about, 400)}</Text> : null}
    </Box>
  )
}

function statusCard(ui: Ui, s: Json): Card {
  const { Box, Text } = ui
  if (s.logged_in === true) {
    const a = (s.account ?? {}) as Json
    return (
      <Box flexDirection="row" gap={1}>
        <Text color="success">●</Text>
        <Text>
          Logged in as <Text weight="semibold">{String(a.name ?? '')}</Text>
          {a.username ? ` (@${String(a.username)})` : ''}
        </Text>
        <Text dimColor>· {String(s.access_level ?? '')} access</Text>
      </Box>
    )
  }
  if (s.logged_in === false) {
    return (
      <Box flexDirection="row" gap={1}>
        <Text color="warning">●</Text>
        <Text>{s.cancelled ? 'Login cancelled' : s.login_pane_open ? 'Waiting for the QR scan in the login pane' : 'Not logged in'}</Text>
      </Box>
    )
  }
  return null
}

function sentCard(ui: Ui, name: string, m: Json): Card {
  const { Box, Text } = ui
  const chat = m.chat as Json | undefined
  const verb = name === 'edit_message' ? 'Edited' : 'Sent'
  return (
    <Box flexDirection="row" gap={1}>
      <Text color="success">✓</Text>
      <Text>
        {verb}
        {chat ? ` to ${String(chat.name ?? chat.id)}` : ''}
      </Text>
      <Text dimColor>
        · #{String(m.id)}
        {m.date ? ` · ${when(String(m.date))}` : ''}
      </Text>
    </Box>
  )
}

// ---- formatting --------------------------------------------------------------

function typeLabel(type: unknown): string {
  const t = String(type ?? '')
  return t === 'user' ? 'person' : t
}

const MEDIA_ICONS: Record<string, string> = {
  photo: '🖼 Photo',
  video: '🎬 Video',
  voice: '🎤 Voice message',
  audio: '🎵 Audio',
  document: '📄 File',
  sticker: '💬 Sticker',
  animation: 'GIF',
  location: '📍 Location',
  live_location: '📍 Live location',
  venue: '📍 Venue',
  contact: '👤 Contact',
  poll: '📊 Poll',
  webpage: '🔗 Link',
  video_note: '⏺ Video message',
  dice: '🎲 Dice',
}

/** What a message holds: its kind alone (`"photo"`), or an object with the kind and details. */
function mediaLabel(media: Json | string): string {
  if (typeof media === 'string') return MEDIA_ICONS[media] ?? media
  const kind = String(media.type ?? 'media')
  const label = MEDIA_ICONS[kind] ?? kind
  const detail = [media.file_name, media.title, media.question, media.name].find((v) => typeof v === 'string' && v)
  const size = typeof media.file_size === 'number' ? ` · ${humanSize(media.file_size)}` : ''
  return `${label}${detail ? `: ${String(detail)}` : ''}${size}`
}

function serviceLabel(action: string): string {
  return action.replace(/_/g, ' ')
}

function humanSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

/** Short local time: "14:02" today, "Oct 28 14:02" this year, else the date. */
export function when(iso: string, now: Date = new Date()): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  if (d.toDateString() === now.toDateString()) return hm
  const month = d.toLocaleString('en', { month: 'short' })
  if (d.getFullYear() === now.getFullYear()) return `${month} ${d.getDate()} ${hm}`
  return `${month} ${d.getDate()}, ${d.getFullYear()}`
}

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}…` : text
}

function oneLine(text: string): string {
  return clip(text.replace(/\s+/g, ' ').trim(), 140)
}
