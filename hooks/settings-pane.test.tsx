// Tests for the /telegram-settings pane (claude plugin test .). A fake pane channel
// stands in for the plugin's server: it answers /settings and /summary and
// records what the pane posts.

import { expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

const PLUGIN = 'unofficial-telegram-client'

const PANE = {
  plugin: PLUGIN,
  component: 'Pane',
  requestId: 'telegram-settings',
  props: { title: 'Telegram', isFocused: true, bodyColumns: 70, placement: 'dock', scroll: { offset: 0, bodyRows: 60 }, view: {} },
} as const

const VIEW = {
  settings_file: '/Users/me/.unofficial-telegram-client/settings.json',
  values: { access_level: 'full', allowed_chats: ['@friends'], download_dir: '/Users/me/Downloads/Telegram (Claude)', sends_per_minute: 20, max_text_length: 2000 },
  access_levels: ['read-only', 'read-write', 'full'],
  limits: { sends_per_minute: { min: 1, max: 120, default: 20 }, max_text_length: { min: 100, max: 100000, default: 2000 } },
  overridden: {},
}

type Post = { path: string; body: Record<string, unknown> }
type Answer = { isError: boolean; text: string }

/**
 * A desktop session with the server's channel. `settings` answers each /settings post; by default
 * it saves whatever is set into VIEW's values, as the server would.
 */
function session(
  on: On,
  opts: { settings?: (body: Record<string, unknown>) => Answer; loggedIn?: boolean; isPlaced?: boolean; view?: typeof VIEW } = {},
) {
  const posts: Post[] = []
  const opened: string[] = []
  mock.clock(on)
  mock.env(on, { CLAUDE_CODE_HOST_SESSION_ID: 'local_abc', USERPROFILE: '/Users/me' })
  on('fs.read', () => ({ value: JSON.stringify({ port: 4567, token: 'tok', pid: 1 }) }) as never)
  let view = opts.view ?? VIEW
  const settings =
    opts.settings ??
    ((body) => {
      if (body.set) view = { ...view, values: { ...view.values, ...(body.set as object) } }
      return { isError: false, text: JSON.stringify(body.set ? { ...view, saved: true } : view) }
    })
  on('http.fetch', (_, e) => {
    const path = new URL(e.url).pathname
    const body = JSON.parse(e.init?.body ?? '{}') as Record<string, unknown>
    posts.push({ path, body })
    const reply: Answer =
      path === '/settings'
        ? settings(body)
        : path === '/summary'
          ? { isError: false, text: JSON.stringify(opts.loggedIn === false ? { logged_in: false } : { logged_in: true, account: '@tester', unread_messages: 2, unread_chats: 1 }) }
          : { isError: false, text: JSON.stringify({ stage: 'qr', qr: { svg: '<svg/>', rows: ['1'] } }) }
    return { value: { status: 200, ok: true, headers: {}, text: JSON.stringify(reply) } } as never
  })
  on('mcp.connect', () => ({ value: { isConnected: true, server: 'plugin:unofficial-telegram-client:telegram' } }) as never)
  on('mcp.call', () => {
    throw new Error('the pane went over MCP')
  })
  on('ui.open', (_, e) => {
    opened.push(e.id)
    return { value: { isPlaced: opts.isPlaced ?? true } } as never
  })
  on('ui.close', () => ({ value: undefined }) as never)
  on('ui.status', () => ({ value: undefined }) as never)
  return { posts, opened }
}

const settingsPosts = (posts: Post[]) => posts.filter((p) => p.path === '/settings').map((p) => p.body)

test('/telegram-settings opens the pane with the account and the settings, on the terminal and the desktop', async ($, on) => {
  const { opened } = session(on)
  const { text } = await $.command.run({ command: 'telegram-settings' })
  expect(text).toBe('Telegram settings are open in the pane.')
  expect(opened).toEqual(['telegram-settings'])

  for (const surface of ['terminal', 'desktop'] as const) {
    const pane = await $.ui.mount({ ...PANE, surface } as never)
    expect(await pane.find({ type: 'Text', text: 'Logged in as @tester' })).toBeTruthy()
    expect(await pane.find({ type: 'Text', text: '2 unread' })).toBeTruthy()
    expect(await pane.find({ type: 'Select', key: 'access_level' })).toBeTruthy()
    expect(await pane.find({ type: 'Text', text: '@friends' })).toBeTruthy()
    expect(await pane.find({ type: 'Input', key: 'sends_per_minute' })).toBeTruthy()
    expect(await pane.find({ type: 'Button', key: 'log-out' })).toBeTruthy()
    await pane.unmount()
  }
})

test('Save sends only what changed, and the pane shows the saved values', async ($, on) => {
  const { posts } = session(on)
  await $.command.run({ command: 'telegram-settings' })
  const pane = await $.ui.mount({ ...PANE, surface: 'desktop' } as never)

  await $.ui.select({ plugin: PLUGIN, key: 'access_level', value: 'read-only' })
  await $.ui.input({ plugin: PLUGIN, key: 'sends_per_minute', text: '30', kind: 'change' })
  await $.ui.input({ plugin: PLUGIN, key: 'add-chat', text: '@work, https://t.me/news' })
  await $.ui.press({ plugin: PLUGIN, key: 'remove-@friends' })
  await $.ui.press({ plugin: PLUGIN, key: 'save' })

  expect(settingsPosts(posts)).toEqual([{}, { set: { access_level: 'read-only', allowed_chats: ['@work', 'https://t.me/news'], sends_per_minute: '30' } }])
  expect(await pane.find({ type: 'Text', text: /^Saved\. The changes apply now\./ })).toBeTruthy()
  expect(await pane.find({ type: 'Text', text: '@work' })).toBeTruthy()
  expect(await pane.find({ type: 'Button', key: 'revert' })).toBeFalsy()
  await pane.unmount()
})

test('Save with nothing changed sends nothing', async ($, on) => {
  const { posts } = session(on)
  await $.command.run({ command: 'telegram-settings' })
  const pane = await $.ui.mount({ ...PANE, surface: 'desktop' } as never)

  await $.ui.press({ plugin: PLUGIN, key: 'save' })

  expect(settingsPosts(posts)).toEqual([{}])
  expect(await pane.find({ type: 'Text', text: 'Nothing changed.' })).toBeTruthy()
  await pane.unmount()
})

test("what the server refuses shows as an error, and the person's edit stays", async ($, on) => {
  session(on, {
    settings: (body) =>
      body.set ? { isError: true, text: 'sends_per_minute must be a whole number from 1 to 120.' } : { isError: false, text: JSON.stringify(VIEW) },
  })
  await $.command.run({ command: 'telegram-settings' })
  const pane = await $.ui.mount({ ...PANE, surface: 'desktop' } as never)

  await $.ui.input({ plugin: PLUGIN, key: 'sends_per_minute', text: '500', kind: 'change' })
  await $.ui.press({ plugin: PLUGIN, key: 'save' })

  expect(await pane.find({ type: 'Text', text: 'sends_per_minute must be a whole number from 1 to 120.' })).toBeTruthy()
  expect((await pane.find({ type: 'Input', key: 'sends_per_minute' }))?.props.value).toBe('500')
  expect(await pane.find({ type: 'Button', key: 'revert' })).toBeTruthy()
  await pane.unmount()
})

test('a setting an environment variable sets is shown, not offered', async ($, on) => {
  session(on, { view: { ...VIEW, overridden: { access_level: 'TG_ACCESS_LEVEL' } } as typeof VIEW })
  await $.command.run({ command: 'telegram-settings' })
  const pane = await $.ui.mount({ ...PANE, surface: 'desktop' } as never)

  expect(await pane.find({ type: 'Select', key: 'access_level' })).toBeFalsy()
  expect(await pane.find({ type: 'Text', text: 'Set by the TG_ACCESS_LEVEL environment variable.' })).toBeTruthy()
  await pane.unmount()
})

test('logged out, the pane offers Log in, which opens the login pane', async ($, on) => {
  const { opened } = session(on, { loggedIn: false })
  await $.command.run({ command: 'telegram-settings' })
  const pane = await $.ui.mount({ ...PANE, surface: 'desktop' } as never)

  expect(await pane.find({ type: 'Text', text: 'Not logged in.' })).toBeTruthy()
  await $.ui.press({ plugin: PLUGIN, key: 'log-in' })
  expect(opened).toEqual(['telegram-settings', 'telegram-login'])
  await pane.unmount()
})

test('Log out logs out through the server and says what happened', async ($, on) => {
  const { posts } = session(on)
  await $.command.run({ command: 'telegram-settings' })
  const pane = await $.ui.mount({ ...PANE, surface: 'desktop' } as never)

  await $.ui.press({ plugin: PLUGIN, key: 'log-out' })

  expect(posts.map((p) => p.path)).toContain('/logout')
  await pane.unmount()
})

test('the at-a-glance line is switched from the pane, at once', async ($, on) => {
  session(on)
  const store: Record<string, unknown> = {}
  on('store.set', (_, e) => {
    store[e.key] = e.value
    return { value: undefined } as never
  })
  await $.command.run({ command: 'telegram-settings' })
  const pane = await $.ui.mount({ ...PANE, surface: 'desktop' } as never)

  await $.ui.select({ plugin: PLUGIN, key: 'glance', value: 'line' })

  expect(store.glance).toBe('line')
  expect((await pane.find({ type: 'Select', key: 'glance' }))?.props.value).toBe('line')
  await pane.unmount()
})

test('on mobile, which draws no fields, the settings are listed to read', async ($, on) => {
  session(on)
  await $.command.run({ command: 'telegram-settings' })
  const pane = await $.ui.mount({ ...PANE, surface: 'mobile' } as never)

  expect(await pane.find({ type: 'Text', text: /^Access level: Full/ })).toBeTruthy()
  expect(await pane.find({ type: 'Text', text: /^Change these in the terminal or the desktop app/ })).toBeTruthy()
  await pane.unmount()
})

test('where no pane can be shown, /telegram-settings answers with the settings as text', async ($, on) => {
  session(on, { isPlaced: false })

  const { text } = await $.command.run({ command: 'telegram-settings' })

  expect(text).toContain('@tester · 2 unread.')
  expect(text).toContain('Access level: full.')
  expect(text).toContain('settings.json')
})
