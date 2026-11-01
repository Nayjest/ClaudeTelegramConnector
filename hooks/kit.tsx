// The mod's one visual language, shared by the dashboard, the login pane, the band and the command rows:
// the Telegram label, section captions, hints, counts, avatars and segmented choices.
//
// Each helper takes the element table a hook resolved (`$.ui.resolve(e)`) and the surface it draws on.
// The terminal draws no SVG, so counts and avatars fall back to text there. Hotkeys are given on the
// terminal only: the desktop app draws each as a key cap on its button, which clutters a row.

import type { ElementTable, RenderElement, RenderSurface } from 'claude-code'

/** The theme's blue: the Telegram label, counts and the selected choice, in light and dark themes alike. */
export const ACCENT = 'suggestion'
/** Telegram's blue, where a theme key can't go (inside SVG). */
const BLUE = '#3390EC'
const GREY = '#8E8E93'
// Telegram's avatar colours, picked by the chat's id as Telegram does.
const AVATAR = ['#FF845E', '#9AD164', '#5BCBE3', '#5CAFFA', '#B694F9', '#FF8AAC', '#F5A94C']

type Ui = ElementTable

/** The "Telegram" label every surface of the mod opens with. */
export function brand(ui: Ui, tone: 'accent' | 'error' = 'accent'): RenderElement {
  const { Text } = ui
  return (
    <Text color={tone === 'error' ? 'error' : ACCENT} weight="semibold">
      Telegram
    </Text>
  )
}

/** A section's caption: small capitals, dim. */
export function caption(ui: Ui, text: string): RenderElement {
  const { Text } = ui
  return (
    <Text size="caption" weight="semibold" dimColor>
      {text.toUpperCase()}
    </Text>
  )
}

/** A line under a field or section: dim, or coloured to say what went wrong or right. */
export function hint(ui: Ui, text: string, tone: 'dim' | 'error' | 'success' | 'warning' = 'dim'): RenderElement {
  const { Text } = ui
  return tone === 'dim' ? (
    <Text size="footnote" dimColor>
      {text}
    </Text>
  ) : (
    <Text size="footnote" color={tone}>
      {text}
    </Text>
  )
}

/** A pane's whole body while it has nothing else to show: loading, empty or failed. */
export function placeholder(ui: Ui, title: string, detail?: string, tone: 'dim' | 'error' = 'dim', action?: RenderElement): RenderElement {
  const { Box, Text } = ui
  return (
    <Box flexDirection="column" gap="xs" paddingY={1}>
      {tone === 'error' ? (
        <Text weight="semibold" color="error">
          {title}
        </Text>
      ) : (
        <Text weight="semibold">{title}</Text>
      )}
      {detail ? <Text dimColor>{detail}</Text> : null}
      {action ? <Box flexDirection="row">{action}</Box> : null}
    </Box>
  )
}

/** A number with its caption above it, for the overview's counts. */
export function stat(ui: Ui, label: string, value: number | undefined, accent = false): RenderElement {
  const { Box, Text } = ui
  const text = value === undefined ? '–' : value.toLocaleString('en-US')
  return (
    <Box key={`stat-${label}`} flexDirection="column">
      {caption(ui, label)}
      {accent && value ? (
        <Text size="heading" weight="semibold" color={ACCENT} tabular>
          {text}
        </Text>
      ) : (
        <Text size="heading" weight="semibold" tabular>
          {text}
        </Text>
      )}
    </Box>
  )
}

/** An unread count as Telegram draws it: a pill, blue, or grey for a quiet one; text on the terminal. */
export function badge(ui: Ui, surface: RenderSurface, text: string, tone: 'accent' | 'muted' = 'accent'): RenderElement {
  const { Text } = ui
  if (surface === 'terminal' || !('Svg' in ui)) {
    return tone === 'accent' ? (
      <Text color={ACCENT} weight="semibold">
        {text}
      </Text>
    ) : (
      <Text dimColor>{text}</Text>
    )
  }
  const width = Math.max(20, 8 + text.length * 7)
  const source =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="20" viewBox="0 0 ${width} 20">` +
    `<rect width="${width}" height="20" rx="10" fill="${tone === 'accent' ? BLUE : GREY}"/>` +
    `<text x="${width / 2}" y="14" font-family="Segoe UI, -apple-system, Helvetica, Arial, sans-serif" font-size="11.5" font-weight="600" fill="#fff" text-anchor="middle">${xml(text)}</text></svg>`
  return <ui.Svg source={source} alt={text} width={width} height={20} />
}

// The marks Telegram draws on a channel, group or bot avatar, in a 10-unit box: a megaphone, two people, a robot.
const KIND_MARK: Record<string, string> = {
  channel: '<path d="M2 3.6h1.8L7.6 1.6v6.8L3.8 6.4H2z"/><path d="M3 6.4l.8 2.2h1.2l-.6-2.2z"/>',
  group:
    '<circle cx="3.6" cy="3.4" r="1.5"/><circle cx="6.8" cy="3.4" r="1.5"/><path d="M.8 8.4c0-1.8 1.3-2.9 2.8-2.9s2.8 1.1 2.8 2.9zM5.6 8.4c0-1.1-.3-2-.8-2.6.6-.2 1.2-.3 2-.3 1.5 0 2.4 1.1 2.4 2.9z"/>',
  bot: '<rect x="1.6" y="3" width="6.8" height="5.2" rx="1.4"/><rect x="4.6" y="1" width=".8" height="2"/><circle cx="3.9" cy="5.6" r=".8" fill="#3390EC"/><circle cx="6.1" cy="5.6" r=".8" fill="#3390EC"/>',
}

/**
 * A chat's round avatar: its photo where one was fetched, else its initials in its Telegram colour, with
 * a small mark for a channel, group or bot. Nothing on the terminal, which draws no SVG.
 */
export function avatar(
  ui: Ui,
  surface: RenderSurface,
  title: string,
  id: number,
  size = 32,
  opts: { photo?: { mime: string; data: string }; kind?: string } = {},
): RenderElement | null {
  if (surface === 'terminal' || !('Svg' in ui)) return null
  const fill = AVATAR[Math.abs(id) % AVATAR.length]
  const photo = opts.photo && /^image\/(jpeg|png|webp)$/.test(opts.photo.mime) && /^[A-Za-z0-9+/]+=*$/.test(opts.photo.data) ? opts.photo : undefined
  const face = photo
    ? `<clipPath id="c"><circle cx="16" cy="16" r="16"/></clipPath><image width="32" height="32" clip-path="url(#c)" preserveAspectRatio="xMidYMid slice" href="data:${photo.mime};base64,${photo.data}"/>`
    : `<circle cx="16" cy="16" r="16" fill="${fill}"/>` +
      `<text x="16" y="21" font-family="Segoe UI, -apple-system, Helvetica, Arial, sans-serif" font-size="13" font-weight="600" fill="#fff" text-anchor="middle">${xml(initials(title))}</text>`
  const mark = opts.kind && KIND_MARK[opts.kind]
  // The mark sits on a blue disc with a white ring, which reads on light and dark backgrounds alike.
  const badgeMark = mark
    ? `<circle cx="26" cy="26" r="6.2" fill="${BLUE}" stroke="#fff" stroke-width="1.4"/><g transform="translate(21.6 21.6) scale(.88)" fill="#fff">${mark}</g>`
    : ''
  const source = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 32 32">${face}${badgeMark}</svg>`
  const alt = opts.kind && opts.kind !== 'user' ? `${initials(title)}, ${opts.kind}` : initials(title)
  return <ui.Svg source={source} alt={alt} width={size} height={size} />
}

/** A chat's kind and muted state as words, where no avatar carries them (the terminal): `channel · muted`. */
export function kindWords(surface: RenderSurface, kind: string | undefined, muted: boolean | undefined): string {
  const words = [surface === 'terminal' && kind && kind !== 'user' ? kind : '', muted ? 'muted' : ''].filter(Boolean)
  return words.join(' · ')
}

/** Up to two initials, as Telegram's avatars show them. */
export function initials(title: string): string {
  const words = title.trim().split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w))
  const first = (w: string | undefined) => (w ? (Array.from(w.replace(/^[^\p{L}\p{N}]+/u, ''))[0] ?? '') : '')
  return (first(words[0]) + (words.length > 1 ? first(words[words.length - 1]) : '')).toUpperCase() || '?'
}

/** A row of choices, one of them selected, as one control: tabs, the access level, where the band shows. */
export function segmented(
  ui: Ui,
  surface: RenderSurface,
  opts: {
    key: string
    value: string
    options: readonly { value: string; label: string; hotkey?: string }[]
    onSelect: (value: string) => void
    isDisabled?: boolean
  },
): RenderElement {
  const { Box, Button, Text } = ui
  if (opts.isDisabled) {
    return <Text>{opts.options.find((o) => o.value === opts.value)?.label ?? opts.value}</Text>
  }
  return (
    <Box key={opts.key} flexDirection="row" gap="xs" flexWrap="wrap">
      {opts.options.map((o) => (
        <Button
          key={`${opts.key}-${o.value}`}
          label={o.label}
          variant={o.value === opts.value ? 'primary' : 'secondary'}
          hotkey={hotkey(surface, o.hotkey)}
          onPress={() => opts.onSelect(o.value)}
        />
      ))}
    </Box>
  )
}

/**
 * A small control drawn as a glyph where the surface draws one well (`↻`), as a word on the terminal.
 * The desktop app draws a Button's label and not its children, so the glyph is the label there.
 */
export function iconButton(
  ui: Ui,
  surface: RenderSurface,
  opts: { key: string; glyph: string; word: string; hotkey?: string; onPress: () => void },
): RenderElement {
  const { Button } = ui
  return (
    <Button
      key={opts.key}
      // A bare glyph says too little and a Button has no tooltip: the word goes with it.
      label={surface === 'terminal' ? opts.word : `${opts.glyph} ${opts.word}`}
      plain
      dimColor
      hotkey={hotkey(surface, opts.hotkey)}
      onPress={opts.onPress}
    />
  )
}

/** A Button's hotkey where it helps: on the terminal. */
export function hotkey(surface: RenderSurface, key: string | undefined): string | undefined {
  return surface === 'terminal' ? key : undefined
}

/** Cuts a line to `max` characters with an ellipsis, for a Button's label, which can't truncate itself. */
export function clip(text: string, max: number): string {
  const chars = Array.from(text)
  return chars.length > max ? `${chars.slice(0, Math.max(1, max - 1)).join('')}…` : text
}

/** A path with the home folder as `~`, so the pane shows less of the person's machine. */
export function homePath(path: string, home: string | undefined): string {
  if (!home) return path
  const norm = (p: string) => p.replace(/\\/g, '/')
  const p = norm(path)
  const h = norm(home).replace(/\/$/, '')
  return p.toLowerCase().startsWith(`${h.toLowerCase()}/`) ? `~${p.slice(h.length)}` : path
}

function xml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}
