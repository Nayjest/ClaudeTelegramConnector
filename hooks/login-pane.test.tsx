// Tests for the login pane mod (claude plugin test .). A fake login_pane tool
// stands in for the plugin's MCP server.

import { expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

const LOGIN_TOOL = 'mcp__plugin_unofficial-telegram-client_telegram__login'
const PANE_TOOL = 'mcp__plugin_unofficial-telegram-client_telegram__login_pane'
const SERVER = 'plugin:unofficial-telegram-client:telegram'

const QR = {
  svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 2 2"><rect width="1" height="1"/></svg>',
  rows: ['10', '01'],
}

const PANE = {
  plugin: 'unofficial-telegram-client',
  component: 'Pane',
  requestId: 'telegram-login',
  props: {
    title: 'Telegram login',
    isFocused: true,
    bodyColumns: 60,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 40 },
    view: {},
  },
} as const

type Call = { action: string; value?: string }

/** A host that names no session (the terminal): the pane has no channel and calls the server's tools over MCP. */
function noHostSession(on: On) {
  on('env.get', () => ({ value: undefined }) as never)
}

/** The server's answer when the mod asks where its channel is: it has none (an older server). */
const NO_CHANNEL = { value: { content: [{ type: 'text', text: JSON.stringify({ channel_file: null }) }], isError: false } } as never
const isChannelQuestion = (args: unknown) => (args as Call | undefined)?.action === 'channel'

/** A fake server: answers each login_pane action from a small state machine and records the calls. */
function fakeServer(on: On, opts: { isPlaced?: boolean; loggedIn?: boolean; onOpen?: () => void } = {}) {
  const calls: Call[] = []
  let stage = opts.loggedIn ? 'done' : 'qr'
  mock.clock(on)
  noHostSession(on)
  on('mcp.connect', () => ({ value: { isConnected: true, server: SERVER } }) as never)
  on('mcp.call', (_, e) => {
    if (isChannelQuestion(e.args)) return NO_CHANNEL
    const args = e.args as Call
    calls.push(args)
    if (args.action === 'use_phone') stage = 'phone'
    if (args.action === 'phone') stage = 'code'
    if (args.action === 'code') stage = 'done'
    if (args.action === 'cancel') stage = 'expired'
    const state =
      stage === 'qr'
        ? { stage, qr: QR }
        : stage === 'code'
          ? { stage, codeSentVia: 'SMS' }
          : stage === 'done'
            ? { stage, account: 'Test User (@tester)' }
            : { stage }
    return { value: { content: [{ type: 'text', text: JSON.stringify(state) }], isError: false } } as never
  })
  on('ui.open', () => {
    opts.onOpen?.()
    return { value: { isPlaced: opts.isPlaced ?? true } } as never
  })
  on('ui.close', () => ({ value: undefined }) as never)
  return calls
}

test("Claude's login call opens the pane and tells the tool to wait for it", async ($, on) => {
  const calls = fakeServer(on)
  let seen: Record<string, unknown> | undefined
  on('tool.call', (_, e) => {
    seen = e as Record<string, unknown>
    return { result: {} }
  })

  await $.tool.call({ tool: LOGIN_TOOL, tool_use_id: 't1' })

  expect(seen?.pane).toBe(true)
  expect(calls[0]).toEqual({ action: 'start' })
})

test('the QR code is an SVG on the desktop and block characters in the terminal', async ($, on) => {
  fakeServer(on)
  on('tool.call', () => ({ result: {} }))
  await $.tool.call({ tool: LOGIN_TOOL, tool_use_id: 't1' })

  const desktop = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await desktop.find({ type: 'Text', text: /Scan with Telegram/ }), 'heading').toBeTruthy()
  expect(await desktop.find({ type: 'Svg' }), 'svg').toBeTruthy()
  await desktop.unmount()

  const terminal = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await terminal.find({ type: 'Text', text: /Scan with Telegram/ }), 'terminal heading').toBeTruthy()
  expect(await terminal.find({ type: 'Text', text: /[█▀▄]/ }), 'blocks').toBeTruthy()
  await terminal.unmount()
})

test('the phone number and code go from the pane to the server, not to Claude', async ($, on) => {
  const calls = fakeServer(on)
  on('tool.call', () => ({ result: {} }))
  await $.tool.call({ tool: LOGIN_TOOL, tool_use_id: 't1' })

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await $.ui.press({ plugin: 'unofficial-telegram-client', key: 'to-phone' })
  await $.ui.input({ plugin: 'unofficial-telegram-client', key: 'phone', text: '+999 66 012345' })
  expect(await ui.find({ type: 'Text', text: /sent it via SMS/ })).toBeTruthy()
  await $.ui.input({ plugin: 'unofficial-telegram-client', key: 'code', text: '12345' })
  expect(await ui.find({ type: 'Text', text: /^Test User.* is connected/ })).toBeTruthy()
  await ui.unmount()

  expect(calls.map((c) => c.action)).toEqual(expect.arrayContaining(['use_phone', 'phone', 'code']))
  expect(calls.find((c) => c.action === 'phone')?.value).toBe('+999 66 012345')
})

test('where no pane can be shown, the login call runs unchanged', async ($, on) => {
  fakeServer(on, { isPlaced: false })
  let seen: Record<string, unknown> | undefined
  on('tool.call', (_, e) => {
    seen = e as Record<string, unknown>
    return { result: {} }
  })

  await $.tool.call({ tool: LOGIN_TOOL, tool_use_id: 't1' })

  expect(seen?.pane).toBe(undefined)
})

test('an account that is already logged in opens no pane', async ($, on) => {
  let opened = false
  fakeServer(on, { loggedIn: true, onOpen: () => (opened = true) })
  on('tool.call', () => ({ result: {} }))

  await $.tool.call({ tool: LOGIN_TOOL, tool_use_id: 't1' })

  expect(opened).toBe(false)
})

test('Claude cannot call the internal login_pane tool', async ($, on) => {
  fakeServer(on)
  let ran = false
  on('tool.call', () => {
    ran = true
    return { result: {} }
  })

  const result = await $.tool.call({ tool: PANE_TOOL, tool_use_id: 't2', action: 'state' })

  expect(ran).toBe(false)
  expect(result).toEqual(expect.objectContaining({ deny: expect.stringContaining('internal') }))
})

test('/telegram-logout logs out through the server and shows what happened', async ($, on) => {
  const tools: string[] = []
  noHostSession(on)
  on('mcp.connect', () => ({ value: { isConnected: true, server: SERVER } }) as never)
  on('mcp.call', (_, e) => {
    if (isChannelQuestion(e.args)) return NO_CHANNEL
    tools.push(e.tool)
    const result = { logged_in: false, summary: "The session has ended on Telegram's side. The session file was deleted from this computer." }
    return { value: { content: [{ type: 'text', text: JSON.stringify(result) }], isError: false } } as never
  })
  on('ui.close', () => ({ value: undefined }) as never)

  const { text } = await $.command.run({ command: 'telegram-logout' })

  expect(tools).toEqual(['logout'])
  expect(text).toContain("ended on Telegram's side")
})

// The approval of /telegram-logout's own call is checked in the desktop app: the test kit doesn't send a
// mod's $.mcp.call through tool.check. What it can check is the other side: Claude's calls stay checked.
test("Claude's logout calls keep the permission mode's verdict", async ($, on) => {
  on('tool.check', () => ({ decision: 'deny' as const }))

  const { decision } = await $.tool.check({ tool: 'mcp__plugin_unofficial-telegram-client_telegram__logout', input: {} })

  expect(decision).toBe('deny')
})

test('/telegram-logout reports a failed logout instead of claiming success', async ($, on) => {
  noHostSession(on)
  on('mcp.connect', () => ({ value: { isConnected: true, server: SERVER } }) as never)
  on('mcp.call', (_, e) =>
    isChannelQuestion(e.args) ? NO_CHANNEL : ({ value: { content: [{ type: 'text', text: 'The session file could not be removed.' }], isError: true } } as never),
  )
  on('ui.close', () => ({ value: undefined }) as never)

  const { text } = await $.command.run({ command: 'telegram-logout' })

  expect(text).toContain('Logout failed')
})

/**
 * A desktop session: the host names it, and the server left its pane channel in the data folder.
 * Records what the pane posts there; any MCP call fails the test.
 */
function desktopSession(on: On, answer: (path: string, body: Record<string, unknown>) => unknown) {
  const posts: { url: string; auth?: string; body: Record<string, unknown> }[] = []
  const env: Record<string, string> = { CLAUDE_CODE_HOST_SESSION_ID: 'local_abc-123', USERPROFILE: '/Users/me' }
  on('env.get', (_, e) => ({ value: env[e.name] }) as never)
  on('fs.read', (_, e) => {
    // A home that is absolute on every platform (C:/Users/me would be read relative to the checkout
    // on Linux and macOS). The engine hands the path over in the platform's own spelling: on Windows
    // with a drive letter and backslashes.
    const path = e.path.replaceAll('\\', '/').replace(/^[A-Za-z]:/, '')
    if (path !== '/Users/me/.unofficial-telegram-client/pane/local_abc-123.json') throw new Error(`unexpected read: ${e.path}`)
    return { value: JSON.stringify({ port: 4567, token: 'tok', pid: 1 }) } as never
  })
  on('http.fetch', (_, e) => {
    const body = JSON.parse(e.init?.body ?? '{}') as Record<string, unknown>
    posts.push({ url: e.url, auth: e.init?.headers?.authorization, body })
    const reply = { isError: false, text: JSON.stringify(answer(new URL(e.url).pathname, body)) }
    return { value: { status: 200, ok: true, headers: {}, text: JSON.stringify(reply) } } as never
  })
  on('mcp.connect', () => ({ value: { isConnected: true, server: SERVER } }) as never)
  on('mcp.call', () => {
    throw new Error('the pane went over MCP')
  })
  on('ui.open', () => ({ value: { isPlaced: true } }) as never)
  on('ui.close', () => ({ value: undefined }) as never)
  return posts
}

test("in the desktop app the pane's steps go over its own channel, not as MCP tool calls", async ($, on) => {
  mock.clock(on)
  const posts = desktopSession(on, (_, body) => (body.action === 'phone' ? { stage: 'code', codeSentVia: 'SMS' } : { stage: 'qr', qr: QR }))

  await $.command.run({ command: 'telegram-login' })
  const pane = await $.ui.mount({ ...PANE, surface: 'desktop' } as never)
  await pane.press({ key: 'to-phone' })

  expect(posts.map((p) => [p.url, p.body.action])).toEqual([
    ['http://127.0.0.1:4567/login_pane', 'start'],
    ['http://127.0.0.1:4567/login_pane', 'use_phone'],
  ])
  expect(posts.every((p) => p.auth === 'Bearer tok')).toBe(true)
})

test('in the desktop app /telegram-logout goes over the channel too', async ($, on) => {
  const posts = desktopSession(on, () => ({ logged_in: false, summary: "The session has ended on Telegram's side." }))

  const { text } = await $.command.run({ command: 'telegram-logout' })

  // Then the status band asks for the account again.
  expect(posts.map((p) => p.url)).toEqual(['http://127.0.0.1:4567/logout', 'http://127.0.0.1:4567/dashboard'])
  expect(text).toContain("ended on Telegram's side")
})

test('the /telegram-login row turns into the outcome once the login ends in the pane', async ($, on) => {
  fakeServer(on)
  const lines: string[] = []
  on('ui.log', (_, e) => {
    lines.push(e.text)
    return { value: undefined } as never
  })
  const row = (requestId: string) =>
    ({
      plugin: 'unofficial-telegram-client',
      component: 'CommandOutput',
      requestId,
      surface: 'desktop',
      props: { command: 'telegram-login', args: '', text: 'unofficial-telegram-cli…: Scan the QR code in the login pane with Telegram on your phone.', isErrored: false },
    }) as never

  await $.command.run({ command: 'telegram-login' })
  const output = await $.ui.mount(row('r1'))
  expect(await output.find({ type: 'Text', text: /^Scan the QR code/ })).toBeTruthy()

  const pane = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await $.ui.press({ plugin: 'unofficial-telegram-client', key: 'to-phone' })
  await $.ui.input({ plugin: 'unofficial-telegram-client', key: 'phone', text: '+999 66 012345' })
  await $.ui.input({ plugin: 'unofficial-telegram-client', key: 'code', text: '12345' })
  await pane.unmount()

  expect(await output.find({ type: 'Text', text: 'Logged in to Telegram as Test User (@tester).' })).toBeTruthy()
  await output.unmount()
  expect(lines).toEqual([])
})

test("the commands' rows show the Telegram label instead of the plugin's name", async ($, on) => {
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>engine</Text>
  })
  const row = (command: string, text: string) =>
    ({
      plugin: 'unofficial-telegram-client',
      component: 'CommandOutput',
      requestId: 'c1',
      surface: 'desktop',
      props: { command, args: '', text, isErrored: false },
    }) as never

  for (const prefix of ['unofficial-telegram-client: ', 'unofficial-telegram-cli…: ']) {
    const ours = await $.ui.mount(row('telegram-logout', `${prefix}Logged out of Telegram account @nayjest.`))
    const texts = (await ours.findAll({ type: 'Text' })).map((t) => t.text)
    expect(texts).toEqual(['Telegram', 'Logged out of Telegram account @nayjest.'])
    await ours.unmount()
  }

  const other = await $.ui.mount(row('help', 'Help text'))
  expect((await other.find({ type: 'Text' }))?.text).toBe('engine')
  await other.unmount()
})

test('in the terminal the server says where its channel is, and the steps go there', async ($, on) => {
  mock.clock(on)
  noHostSession(on)
  // Absolute on every platform; on Windows the engine adds a drive letter (see desktopSession).
  const file = '/Users/me/.unofficial-telegram-client/pane/pid-4242.json'
  const mcpCalls: unknown[] = []
  on('mcp.connect', () => ({ value: { isConnected: true, server: SERVER } }) as never)
  on('mcp.call', (_, e) => {
    mcpCalls.push(e.args)
    return { value: { content: [{ type: 'text', text: JSON.stringify({ channel_file: file }) }], isError: false } } as never
  })
  on('fs.read', (_, e) => {
    if (e.path.replaceAll('\\', '/').replace(/^[A-Za-z]:/, '') !== file) throw new Error(`unexpected read: ${e.path}`)
    return { value: JSON.stringify({ port: 4568, token: 'tok', pid: 4242 }) } as never
  })
  const urls: string[] = []
  on('http.fetch', (_, e) => {
    urls.push(e.url)
    return { value: { status: 200, ok: true, headers: {}, text: JSON.stringify({ isError: false, text: JSON.stringify({ stage: 'qr', qr: QR }) }) } } as never
  })
  on('ui.open', () => ({ value: { isPlaced: true } }) as never)

  await $.command.run({ command: 'telegram-login' })

  expect(mcpCalls).toEqual([{ action: 'channel' }])
  expect(urls).toEqual(['http://127.0.0.1:4568/login_pane'])
})
