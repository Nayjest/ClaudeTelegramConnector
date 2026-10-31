// Tests for the at-a-glance status (claude plugin test .). A fake pane channel
// stands in for the plugin's server and answers /summary.

import { expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

const PLUGIN = 'unofficial-telegram-client'

const BAND = {
  plugin: PLUGIN,
  component: 'AbovePrompt',
  requestId: 'band',
  props: { hasSurvey: false, isWorking: false, maxRows: 10, bodyColumns: 80, scroll: { offset: 0, bodyRows: 10 }, view: {} },
} as const

type Summary = { logged_in: boolean; account?: string; unread_messages?: number; unread_chats?: number }

const LOGGED_IN: Summary = { logged_in: true, account: '@tester', unread_messages: 12, unread_chats: 3 }

/**
 * A desktop session whose server answers /summary over its channel. Returns the paths posted and the
 * status lines and toasts shown; the engine draws "engine" where the mod draws nothing.
 */
function session(on: On, answer: () => Summary = () => LOGGED_IN, store: Record<string, unknown> = {}) {
  const paths: string[] = []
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
    const text = path === '/summary' ? JSON.stringify(answer()) : '{}'
    return { value: { status: 200, ok: true, headers: {}, text: JSON.stringify({ isError: false, text }) } } as never
  })
  on('mcp.connect', () => ({ value: { isConnected: true, server: 'plugin:unofficial-telegram-client:telegram' } }) as never)
  on('mcp.call', () => {
    throw new Error('the mod went over MCP')
  })
  on('command.register', (_, e) => ({ value: { command: e.name } }) as never)
  on('session.start', (_, e) => ({ cwd: e.cwd }) as never)
  on('ui.open', () => ({ value: { isPlaced: true } }) as never)
  on('ui.close', () => ({ value: undefined }) as never)
  on('ui.status', (_, e) => {
    lines.push(e.text)
    return { value: undefined } as never
  })
  on('ui.toast', (_, e) => {
    toasts.push(e.text)
    return { value: undefined } as never
  })
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>engine</Text>
  })
  return { paths, clock, lines, toasts, store }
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

test('logged out, the band offers Log in and no Catch up', async ($, on) => {
  const { clock } = session(on, () => ({ logged_in: false }))
  await start($, clock)

  const band = await $.ui.mount({ ...BAND, surface: 'desktop' } as never)
  expect(await band.find({ type: 'Text', text: '· not logged in' })).toBeTruthy()
  expect(await band.find({ type: 'Button', key: 'tg-log-in' })).toBeTruthy()
  expect(await band.find({ type: 'Button', key: 'tg-catch-up' })).toBeFalsy()
  await band.unmount()
})

test('Hide turns the line off, remembers it, and stops asking the server', async ($, on) => {
  const { clock, paths, toasts, store } = session(on)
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
  const { clock, paths } = session(on, undefined, { glance: 'off' })
  await start($, clock)
  await clock.advance(60_000)

  const band = await $.ui.mount({ ...BAND, surface: 'desktop' } as never)
  expect(await band.find({ type: 'Text', text: 'Telegram' })).toBeFalsy()
  await band.unmount()
  expect(paths).toEqual([])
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
  const before = paths.filter((p) => p === '/summary').length

  await $.tool.call({ tool: 'mcp__plugin_unofficial-telegram-client_telegram__mark_read', tool_use_id: 't1', chat: '@a' } as never)
  await clock.advance(1_000)
  expect(paths.filter((p) => p === '/summary').length).toBe(before + 1)

  // Other tools change no Telegram chat.
  await $.tool.call({ tool: 'Bash', tool_use_id: 't2', command: 'ls' } as never)
  await clock.advance(1_000)
  expect(paths.filter((p) => p === '/summary').length).toBe(before + 1)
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
