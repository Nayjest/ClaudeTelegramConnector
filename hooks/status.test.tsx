// Tests for the at-a-glance status (claude plugin test .). A fake pane channel
// stands in for the plugin's server and answers /dashboard.

import { expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

const PLUGIN = 'unofficial-telegram-client'

const BAND = {
  plugin: PLUGIN,
  component: 'AbovePrompt',
  requestId: 'band',
  props: { hasSurvey: false, isWorking: false, maxRows: 10, bodyColumns: 80, scroll: { offset: 0, bodyRows: 10 }, view: {} },
} as const

type Summary = {
  logged_in: boolean
  account?: string
  unread_messages?: number
  unread_chats?: number
  unread_mentions?: number
  checked_at?: string
  chats?: Record<string, unknown>[]
}

const LOGGED_IN: Summary = { logged_in: true, account: '@tester', unread_messages: 12, unread_chats: 3 }

/**
 * A desktop session whose server answers /dashboard over its channel. Returns the paths posted and the
 * status lines and toasts shown; the engine draws "engine" where the mod draws nothing.
 */
function session(on: On, answer: () => Summary = () => LOGGED_IN, store: Record<string, unknown> = {}) {
  const paths: string[] = []
  const bodies: Record<string, unknown>[] = []
  const lines: (string | undefined)[] = []
  const toasts: string[] = []
  const clock = mock.clock(on)
  // The plugin's $.store, kept here so a test can read what the mod saved.
  on('store.get', (_, e) => ({ value: store[e.key] }) as never)
  on('store.set', (_, e) => {
    store[e.key] = e.value
    return { value: undefined } as never
  })
  mock.env(on, { CLAUDE_CODE_HOST_SESSION_ID: 'local_abc', USERPROFILE: '/Users/me' })
  on('fs.read', () => ({ value: JSON.stringify({ port: 4567, token: 'tok', pid: 1 }) }) as never)
  on('http.fetch', (_, e) => {
    const path = new URL(e.url).pathname
    paths.push(path)
    bodies.push(JSON.parse(e.init?.body ?? '{}') as Record<string, unknown>)
    const text = path === '/dashboard' ? JSON.stringify(answer()) : '{}'
    return { value: { status: 200, ok: true, headers: {}, text: JSON.stringify({ isError: false, text }) } } as never
  })
  on('mcp.connect', () => ({ value: { isConnected: true, server: 'plugin:unofficial-telegram-client:telegram' } }) as never)
  on('mcp.call', () => {
    throw new Error('the mod went over MCP')
  })
  on('command.register', (_, e) => ({ value: { command: e.name } }) as never)
  on('session.start', (_, e) => ({ cwd: e.cwd }) as never)
  const opened: string[] = []
  on('ui.open', (_, e) => {
    opened.push(e.id)
    return { value: { isPlaced: true } } as never
  })
  on('ui.close', () => ({ value: undefined }) as never)
  on('ui.status', (_, e) => {
    lines.push(e.text)
    return { value: undefined } as never
  })
  on('ui.toast', (_, e) => {
    toasts.push(e.text)
    return { value: undefined } as never
  })
  const notes: { text: string; title?: string }[] = []
  on('ui.notify', (_, e) => {
    notes.push({ text: e.text, title: e.title })
    return { value: { isSent: false, reason: 'no-surface' } } as never
  })
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>engine</Text>
  })
  return { paths, bodies, clock, lines, toasts, store, opened, notes }
}

/** Starts the session, and lets the first look at the server run. */
async function start($: { session: { start: (input: never) => Promise<unknown> } }, clock: { advance: (ms: number) => Promise<void> }) {
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true } as never)
  await clock.advance(2_000)
}

test('the band shows the account and the unread count, on the terminal and the desktop', async ($, on) => {
  const { clock } = session(on)
  await start($, clock)

  for (const surface of ['terminal', 'desktop'] as const) {
    const band = await $.ui.mount({ ...BAND, surface } as never)
    const texts = (await band.findAll({ type: 'Text' })).map((t) => t.text)
    expect(texts).toEqual(['Telegram', '· @tester · 12 unread in 3 chats'])
    expect(await band.find({ type: 'Button', key: 'tg-catch-up' })).toBeTruthy()
    await band.unmount()
  }
})

test('Catch up asks Claude for a summary of the unread chats', async ($, on) => {
  const { clock } = session(on)
  const prompts: string[] = []
  on('prompt.submit', (_, e) => {
    prompts.push(e.text)
    return { text: e.text } as never
  })
  await start($, clock)

  const band = await $.ui.mount({ ...BAND, surface: 'desktop' } as never)
  await band.press({ key: 'tg-catch-up' })
  await band.unmount()

  expect(prompts).toEqual(['Catch me up on my unread Telegram chats'])
})

test('a second press soon after asks nothing more; later it asks again', async ($, on) => {
  const { clock, toasts } = session(on)
  const prompts: string[] = []
  on('prompt.submit', (_, e) => {
    prompts.push(e.text)
    return { text: e.text } as never
  })
  await start($, clock)

  const band = await $.ui.mount({ ...BAND, surface: 'desktop' } as never)
  await band.press({ key: 'tg-catch-up' })
  await band.press({ key: 'tg-catch-up' })
  expect(prompts).toHaveLength(1)
  expect(toasts).toEqual(['Asked Claude.', 'Already asked. Claude answers in the conversation.'])

  await clock.advance(16_000)
  await band.press({ key: 'tg-catch-up' })
  await band.unmount()
  expect(prompts).toHaveLength(2)
})

test('logged out, the band offers Log in and no Catch up', async ($, on) => {
  const { clock } = session(on, () => ({ logged_in: false }))
  await start($, clock)

  const band = await $.ui.mount({ ...BAND, surface: 'desktop' } as never)
  expect(await band.find({ type: 'Text', text: '· not logged in' })).toBeTruthy()
  expect(await band.find({ type: 'Button', key: 'tg-log-in' })).toBeTruthy()
  expect(await band.find({ type: 'Button', key: 'tg-catch-up' })).toBeFalsy()
  await band.unmount()
})

test('Hide turns the line off, remembers it, and with the notes off too stops asking the server', async ($, on) => {
  const { clock, paths, toasts, store } = session(on, undefined, { notify: 'off' })
  await start($, clock)

  const band = await $.ui.mount({ ...BAND, surface: 'desktop' } as never)
  await band.press({ key: 'tg-hide' })
  expect(await band.find({ type: 'Text', text: 'Telegram' })).toBeFalsy()
  await band.unmount()
  expect(toasts).toEqual(['Telegram status hidden. Turn it back on in /telegram-settings.'])
  expect(store.glance).toBe('off')

  const before = paths.length
  await clock.advance(120_000)
  expect(paths.length).toBe(before)
})

test('a line turned off in an earlier session stays off', async ($, on) => {
  const { clock, paths } = session(on, undefined, { glance: 'off', notify: 'off' })
  await start($, clock)
  await clock.advance(60_000)

  const band = await $.ui.mount({ ...BAND, surface: 'desktop' } as never)
  expect(await band.find({ type: 'Text', text: 'Telegram' })).toBeFalsy()
  await band.unmount()
  expect(paths).toEqual([])
})

// Counts a minute apart: the second has a message that arrived in between.
const T0 = Date.parse('2026-11-01T10:00:00Z')
function counts(...chats: Record<string, unknown>[][]) {
  let n = 0
  return () => {
    const i = Math.min(n++, chats.length - 1)
    return { ...LOGGED_IN, checked_at: new Date(T0 + i * 60_000).toISOString(), chats: chats[i] }
  }
}
const at = (minutes: number) => T0 + minutes * 60_000
const maria = (unread: number, sent: number, extra: Record<string, unknown> = {}) => ({
  id: 101,
  title: 'Maria Lopez',
  type: 'user',
  unread,
  last: { text: 'Running late, start without me?', when: '10:00', at: sent },
  ...extra,
})
const team = (mentions: number, sent: number) => ({ id: -102, title: 'Design Team', type: 'group', unread: 4, mentions, last: { from: 'Alex', text: 'can you review?', when: '10:00', at: sent } })

test('a new message in a personal chat raises a toast, a native note naming only the chat, and a band row with Open', async ($, on) => {
  const { clock, toasts, notes, opened, paths } = session(on, counts([maria(1, at(-5))], [maria(2, at(0.5))]))
  await start($, clock)
  expect(toasts).toEqual([])

  await clock.advance(13_000)
  expect(toasts).toEqual(['Telegram · Maria Lopez: Running late, start without me?'])
  expect(notes).toEqual([{ text: 'New message in Maria Lopez', title: 'Telegram' }])

  const band = await $.ui.mount({ ...BAND, surface: 'desktop' } as never)
  expect(await band.find({ type: 'Button', key: 'tg-news-open' })).toBeTruthy()
  await band.press({ key: 'tg-news-open' })
  expect(await band.find({ type: 'Button', key: 'tg-news-open' })).toBeFalsy()
  await band.unmount()
  expect(opened).toContain('telegram')
  expect(paths).toContain('/history')
})

test('no note on the first count, for a message seen already, one sent by you, or with the notes off', async ($, on) => {
  const seen = session(on, counts([maria(2, at(-5))], [maria(2, at(-5))], [maria(2, at(1.5), { last: { from: 'You', text: 'ok', when: '10:01', at: at(1.5) } })]))
  await start($, seen.clock)
  await seen.clock.advance(13_000)
  await seen.clock.advance(60_000)
  expect(seen.toasts).toEqual([])
  expect(seen.notes).toEqual([])
})

test('with the notes off, a new message raises nothing', async ($, on) => {
  const off = session(on, counts([maria(1, at(-5))], [maria(2, at(0.5))]), { notify: 'off' })
  await start($, off.clock)
  await off.clock.advance(13_000)
  expect(off.toasts).toEqual([])
  const band = await $.ui.mount({ ...BAND, surface: 'desktop' } as never)
  expect(await band.find({ type: 'Button', key: 'tg-news-open' })).toBeFalsy()
  await band.unmount()
})

test('in groups only a new mention raises a note, unless All is chosen', async ($, on) => {
  const quiet = session(on, counts([team(0, at(-5))], [team(0, at(0.5)), maria(0, at(-9))], [team(1, at(1.5))]))
  await start($, quiet.clock)
  await quiet.clock.advance(13_000)
  expect(quiet.toasts).toEqual([])
  await quiet.clock.advance(60_000)
  expect(quiet.toasts).toEqual(['Telegram · Design Team · Alex: can you review?'])
})

test('All raises a note for any chat that is not muted, and the band row goes once the chat is read', async ($, on) => {
  const all = session(on, counts([team(0, at(-5))], [team(0, at(0.5))], []), { notify: 'all' })
  await start($, all.clock)
  await all.clock.advance(13_000)
  expect(all.toasts).toEqual(['Telegram · Design Team · Alex: can you review?'])
  let band = await $.ui.mount({ ...BAND, surface: 'desktop' } as never)
  expect(await band.find({ type: 'Button', key: 'tg-news-open' })).toBeTruthy()
  await band.unmount()

  await all.clock.advance(60_000)
  band = await $.ui.mount({ ...BAND, surface: 'desktop' } as never)
  expect(await band.find({ type: 'Button', key: 'tg-news-open' })).toBeFalsy()
  await band.unmount()
})

test('with the band hidden, the notes still count each minute', async ($, on) => {
  const { clock, paths } = session(on, undefined, { glance: 'off' })
  await start($, clock)
  const before = paths.length
  await clock.advance(120_000)
  expect(paths.length).toBeGreaterThan(before)
})

test('as the status line, the same words go there and the band stays empty', async ($, on) => {
  const { clock, lines } = session(on, undefined, { glance: 'line' })
  await start($, clock)

  expect(lines.at(-1)).toBe('Telegram · @tester · 12 unread in 3 chats')
  const band = await $.ui.mount({ ...BAND, surface: 'desktop' } as never)
  expect(await band.find({ type: 'Text', text: 'Telegram' })).toBeFalsy()
  await band.unmount()
})

test("after Claude's calls to the plugin's tools the count is asked for again", async ($, on) => {
  const { clock, paths } = session(on)
  on('tool.call', () => ({ result: {} }))
  await start($, clock)
  const before = paths.filter((p) => p === '/dashboard').length

  await $.tool.call({ tool: 'mcp__plugin_unofficial-telegram-client_telegram__mark_read', tool_use_id: 't1', chat: '@a' } as never)
  await clock.advance(1_000)
  expect(paths.filter((p) => p === '/dashboard').length).toBe(before + 1)

  // Other tools change no Telegram chat.
  await $.tool.call({ tool: 'Bash', tool_use_id: 't2', command: 'ls' } as never)
  await clock.advance(1_000)
  expect(paths.filter((p) => p === '/dashboard').length).toBe(before + 1)
})

test('while a survey holds the band, or the server is unreachable, the band draws nothing of its own', async ($, on) => {
  let reachable = true
  const { clock } = session(on, () => {
    if (!reachable) throw new Error('down')
    return LOGGED_IN
  })
  await start($, clock)

  const survey = await $.ui.mount({ ...BAND, surface: 'desktop', props: { ...BAND.props, hasSurvey: true } } as never)
  expect((await survey.find({ type: 'Text' }))?.text).toBe('engine')
  await survey.unmount()

  reachable = false
  await clock.advance(60_000)
  const band = await $.ui.mount({ ...BAND, surface: 'desktop' } as never)
  expect((await band.find({ type: 'Text' }))?.text).toBe('engine')
  await band.unmount()
})

test('mentions show as a badge, and the line also names them as the status line', async ($, on) => {
  const { clock, lines } = session(on, () => ({ ...LOGGED_IN, unread_mentions: 2 }), { glance: 'line' })
  await start($, clock)
  expect(lines.at(-1)).toBe('Telegram · @tester · 12 unread in 3 chats · 2 mentions')
})

test('the band draws a mentions badge, on the desktop as a picture and on the terminal as text', async ($, on) => {
  const { clock } = session(on, () => ({ ...LOGGED_IN, unread_mentions: 2 }))
  await start($, clock)

  const desktop = await $.ui.mount({ ...BAND, surface: 'desktop' } as never)
  expect(await desktop.find({ type: 'Svg' })).toBeTruthy()
  await desktop.unmount()
  const terminal = await $.ui.mount({ ...BAND, surface: 'terminal' } as never)
  expect(await terminal.find({ type: 'Text', text: '@2' })).toBeTruthy()
  await terminal.unmount()
})

test('the band opens the dashboard and refreshes the count on request', async ($, on) => {
  const { clock, paths, bodies, opened } = session(on)
  await start($, clock)

  const band = await $.ui.mount({ ...BAND, surface: 'desktop' } as never)
  await band.press({ key: 'tg-open' })
  expect(opened).toEqual(['telegram'])

  const before = paths.length
  await band.press({ key: 'tg-refresh' })
  expect(paths.length).toBe(before + 1)
  expect(bodies.at(-1)).toEqual({ refresh: true })
  await band.unmount()
})

test('hotkeys are given on the terminal, where they are typed, and not on the desktop', async ($, on) => {
  const { clock } = session(on)
  await start($, clock)

  const terminal = await $.ui.mount({ ...BAND, surface: 'terminal' } as never)
  expect((await terminal.find({ type: 'Button', key: 'tg-catch-up' }))?.props.hotkey).toBe('c')
  expect((await terminal.find({ type: 'Button', key: 'tg-open' }))?.props.label).toBe('Open')
  await terminal.unmount()
  const desktop = await $.ui.mount({ ...BAND, surface: 'desktop' } as never)
  expect((await desktop.find({ type: 'Button', key: 'tg-catch-up' }))?.props.hotkey).toBe(undefined)
  expect((await desktop.find({ type: 'Button', key: 'tg-open' }))?.props.label).toBe('☰ Open')
  await desktop.unmount()
})
