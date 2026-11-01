// Tests for the chat cards (claude plugin test .): each card drawn on every surface that shows tool rows.

import { expect, test } from 'claude-code/testing'

const P = 'mcp__plugin_unofficial-telegram-client_telegram__'
const SURFACES = ['terminal', 'desktop', 'vscode'] as const

// As get_history returns it: senders by id, named once in `peers`; a media kind alone as a string.
const history = {
  chat: { id: 42, name: 'Project X', type: 'supergroup' },
  messages: [
    { id: 11, date: '2026-10-31T10:05Z', from: 2, text: 'Shipping today?', reply_to: 10, reactions: { '👍': 3 } },
    { id: 10, date: '2026-10-31T10:00Z', from: 1, outgoing: true, text: 'Build is green', media: 'photo' },
  ],
  peers: { '1': { name: 'Me', type: 'user' }, '2': { name: 'Anna', username: 'anna', type: 'user' } },
  next_cursor: 'abc',
}

function result(tool: string, output: unknown, extra: Record<string, unknown> = {}) {
  return {
    plugin: 'unofficial-telegram-client',
    component: 'ToolResult',
    requestId: 't1',
    props: { tool_use_id: 't1', tool: P + tool, output, isErrored: false, ...extra },
  } as const
}

function call(tool: string, input: Record<string, unknown>) {
  return {
    plugin: 'unofficial-telegram-client',
    component: 'ToolUse',
    requestId: 't1',
    props: { tool_use_id: 't1', tool: P + tool, input, isRunning: true, isErrored: false, isInterrupted: false },
  } as const
}

/** Every shape the MCP result may arrive in: JSON text, content blocks, or a result object. */
const SHAPES = [
  (j: unknown) => JSON.stringify(j),
  (j: unknown) => [{ type: 'text', text: JSON.stringify(j) }],
  (j: unknown) => ({ content: [{ type: 'text', text: JSON.stringify(j) }], isError: false }),
]

test('history is drawn as chat messages, oldest first, on every surface and result shape', async ($) => {
  for (const surface of SURFACES) {
    for (const shape of SHAPES) {
      const ui = await $.ui.mount({ ...result('get_history', shape(history)), surface } as never)
      const texts = (await ui.findAll({ type: 'Text' })).map((t) => t.text)
      expect(texts.some((t) => /Project X · 2 messages · more available/.test(t))).toBe(true)
      const you = texts.findIndex((t) => t === 'You')
      const anna = texts.findIndex((t) => t === 'Anna')
      expect(you).toBeGreaterThan(-1)
      expect(anna).toBeGreaterThan(you)
      expect(texts).toContain('Shipping today?')
      expect(texts.some((t) => /🖼 Photo/.test(t))).toBe(true)
      expect(texts.some((t) => /↩ #10/.test(t))).toBe(true)
      expect(texts).toContain('👍 3')
      await ui.unmount()
    }
  }
})

test('results from before the peers map, with each sender inline, still draw', async ($) => {
  const older = {
    chat: { id: 42, name: 'Project X', type: 'supergroup' },
    messages: [{ id: 11, date: '2026-10-31T10:05:00.000Z', from: { id: 2, name: 'Anna' }, text: 'Shipping today?', media: { type: 'photo', width: 800 }, reactions: [{ reaction: '🔥', count: 2 }] }],
  }
  const ui = await $.ui.mount({ ...result('get_history', JSON.stringify(older)), surface: 'desktop' } as never)
  const texts = (await ui.findAll({ type: 'Text' })).map((t) => t.text)
  expect(texts).toContain('Anna')
  expect(texts.some((t) => /🖼 Photo/.test(t))).toBe(true)
  expect(texts).toContain('🔥 2')
  await ui.unmount()
})

test("search across chats names each message's chat, and a channel's posts its channel", async ($) => {
  const found = {
    total: 2,
    messages: [
      { id: 7, chat: -100, date: '2026-10-31T10:05Z', text: 'Node 26 is out', media: { type: 'document', file_name: 'notes.pdf', file_size: 2048 } },
      { id: 5, chat: 101, date: '2026-10-30T10:05Z', from: 101, text: 'The invoice is attached' },
    ],
    peers: { '-100': { name: 'Tech Digest', type: 'channel' }, '101': { name: 'Anna', type: 'user' } },
  }
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...result('search_messages', JSON.stringify(found)), surface } as never)
    const texts = (await ui.findAll({ type: 'Text' })).map((t) => t.text)
    expect(texts.some((t) => /2 of 2 messages/.test(t))).toBe(true)
    expect(texts).toContain('Tech Digest')
    expect(texts.some((t) => /in Tech Digest/.test(t))).toBe(true)
    expect(texts.some((t) => /in Anna/.test(t))).toBe(true)
    expect(texts.some((t) => /📄 File: notes.pdf · 2 KB/.test(t))).toBe(true)
    await ui.unmount()
  }
})

test('chat list shows names, types, unread counts and the last message', async ($) => {
  const chats = {
    chats: [
      { id: 1, name: 'Family', type: 'group', unread: 3, last_message: { date: '2026-10-31T09:00Z', from: 'Mom', text: 'Dinner at 7' } },
      { id: 3, name: 'Anna', type: 'user', last_message: { date: '2026-10-31T08:00Z', outgoing: true, text: 'See you' } },
      { id: 2, name: 'Saved Messages', type: 'user' },
    ],
  }
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...result('list_dialogs', JSON.stringify(chats)), surface } as never)
    const texts = (await ui.findAll({ type: 'Text' })).map((t) => t.text)
    expect(texts).toContain('Family')
    expect(texts).toContain('● 3 unread')
    expect(texts.some((t) => /Mom: Dinner at 7/.test(t))).toBe(true)
    expect(texts.some((t) => /You: See you/.test(t))).toBe(true)
    await ui.unmount()
  }
})

test('a message about to be sent is previewed with recipient and text', async ($) => {
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...call('send_message', { chat: '@anna', text: 'On my way', silent: true }), surface } as never)
    const texts = (await ui.findAll({ type: 'Text' })).map((t) => t.text)
    expect(texts).toContain('Send message')
    expect(texts.some((t) => /@anna/.test(t))).toBe(true)
    expect(texts).toContain('On my way')
    expect(texts.some((t) => /silent/.test(t))).toBe(true)
    await ui.unmount()
  }
})

test('read calls get a one-line summary', async ($) => {
  const ui = await $.ui.mount({ ...call('search_messages', { query: 'invoice', chat: 'me' }), surface: 'desktop' } as never)
  const texts = (await ui.findAll({ type: 'Text' })).map((t) => t.text)
  expect(texts).toContain('Search messages')
  expect(texts.some((t) => /"invoice" in Saved Messages/.test(t))).toBe(true)
  await ui.unmount()
})

test('status shows who is logged in', async ($) => {
  const status = { logged_in: true, account: { id: 1, name: 'Nayjest', username: 'nayjest' }, access_level: 'full' }
  const ui = await $.ui.mount({ ...result('status', JSON.stringify(status)), surface: 'terminal' } as never)
  const texts = (await ui.findAll({ type: 'Text' })).map((t) => t.text)
  expect(texts.some((t) => /Logged in as/.test(t) && /@nayjest/.test(t))).toBe(true)
  await ui.unmount()
})

test("other tools, errors, expanded views and unknown results keep Claude Code's own drawing", async ($, on) => {
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>engine</Text>
  })
  const cases = [
    { ...result('get_history', JSON.stringify(history)), props: { ...result('get_history', '').props, tool: 'Bash', output: 'x' } },
    result('get_history', 'Telegram could not find that chat', { isErrored: true }),
    result('get_history', JSON.stringify(history), { isExpanded: true }),
    result('list_folders', JSON.stringify({ folders: [] })),
    result('get_history', 'not json'),
  ]
  for (const target of cases) {
    const ui = await $.ui.mount({ ...target, surface: 'desktop' } as never)
    expect((await ui.find({ type: 'Text' }))?.text).toBe('engine')
    await ui.unmount()
  }
})

test('runs of Telegram calls are unfolded into cards; mixed runs stay folded', async ($, on) => {
  const seen: boolean[] = []
  on('ui.render', { component: 'ToolGroup' }, ($, e) => {
    seen.push(e.props.isExpanded)
    const { Text } = $.ui.resolve(e)
    return <Text>group</Text>
  })
  const group = (tools: string[]) =>
    ({
      plugin: 'unofficial-telegram-client',
      component: 'ToolGroup',
      requestId: 'g1',
      surface: 'desktop',
      props: {
        calls: tools.map((tool, i) => ({ tool_use_id: `t${i}`, tool, input: {}, isRunning: false, isErrored: false, isInterrupted: false })),
        isActive: false,
        isExpanded: false,
        isCallsOnly: true,
      },
    }) as never
  await (await $.ui.mount(group([P + 'status', P + 'list_dialogs']))).unmount()
  await (await $.ui.mount(group([P + 'status', 'Read']))).unmount()
  await (await $.ui.mount(group(['ToolSearch', P + 'status', P + 'get_history']))).unmount()
  await (await $.ui.mount(group(['ToolSearch']))).unmount()
  expect(seen).toEqual([true, false, true, false])
})

test('a row the desktop opens from a folded group shows its result; a standalone row leaves it to ToolResult', async ($, on) => {
  on('ui.render', { component: 'ToolGroup' }, ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>group</Text>
  })
  const done = (id: string) => ({
    plugin: 'unofficial-telegram-client',
    component: 'ToolUse',
    requestId: id,
    surface: 'desktop',
    props: { tool_use_id: id, tool: P + 'get_history', input: { chat: 'me' }, isRunning: false, isErrored: false, isInterrupted: false, output: JSON.stringify(history) },
  }) as never
  const group = await $.ui.mount({
    plugin: 'unofficial-telegram-client',
    component: 'ToolGroup',
    requestId: 'g1',
    surface: 'desktop',
    props: {
      calls: [{ tool_use_id: 'in-group', tool: P + 'get_history', input: { chat: 'me' }, isRunning: false, isErrored: false, isInterrupted: false }],
      isActive: false,
      isExpanded: false,
      isCallsOnly: false,
    },
  } as never)
  await group.unmount()
  for (const [id, inline] of [['in-group', true], ['alone', false]] as const) {
    const ui = await $.ui.mount(done(id))
    const texts = (await ui.findAll({ type: 'Text' })).map((t) => t.text)
    expect(texts).toContain('Read history')
    expect(texts.includes('Shipping today?')).toBe(inline)
    await ui.unmount()
  }
})

test('an unfolded row shows its result inline under the call', async ($) => {
  const ui = await $.ui.mount({
    ...call('get_history', { chat: 'me' }),
    props: { ...call('get_history', { chat: 'me' }).props, isRunning: false, isExpanded: true, output: JSON.stringify(history) },
    surface: 'desktop',
  } as never)
  const texts = (await ui.findAll({ type: 'Text' })).map((t) => t.text)
  expect(texts).toContain('Read history')
  expect(texts).toContain('Shipping today?')
  expect(texts.some((t) => /^Saved Messages · 2 messages/.test(t))).toBe(true)
  await ui.unmount()
})

// A 1×1 PNG and a few bytes standing for a JPEG; the cards never decode them.
const PNG_1PX = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg=='
const JPEG_DATA = '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAP'
const viewed = {
  images: [
    { message_id: 5, kind: 'photo', width: 800, height: 600, mime_type: 'image/jpeg', size_bytes: 81_920, caption: 'Our new office' },
    { message_id: 6, kind: 'image file', width: 400, height: 200, mime_type: 'image/png', size_bytes: 70 },
  ],
  skipped: [{ message_id: 7, reason: 'video; only photos and static images can be shown. download_media saves it.' }],
  note: 'The images follow, in the order of `images`.',
}

/** The result as Claude Code holds it (API image blocks, with or without its own note after each image) and as MCP sends it. */
const IMAGE_SHAPES = [
  () => [
    { type: 'text', text: JSON.stringify(viewed) },
    { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: JPEG_DATA } },
    { type: 'image', source: { type: 'base64', media_type: 'image/png', data: PNG_1PX } },
  ],
  // As the desktop app's engine (2.1.309) stored a real result: a text block after the image.
  () => [
    { type: 'text', text: JSON.stringify(viewed) },
    { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: JPEG_DATA } },
    { type: 'text', text: '[Image: source: C:\\Users\\me\\.claude\\projects\\p\\s\\tool-results\\blob-1.jpg]' },
    { type: 'image', source: { type: 'base64', media_type: 'image/png', data: PNG_1PX } },
    { type: 'text', text: '[Image: source: C:\\Users\\me\\.claude\\projects\\p\\s\\tool-results\\blob-2.png]' },
  ],
  () => ({
    content: [
      { type: 'text', text: JSON.stringify(viewed) },
      { type: 'image', mimeType: 'image/jpeg', data: JPEG_DATA },
      { type: 'image', mimeType: 'image/png', data: PNG_1PX },
    ],
    isError: false,
  }),
]

test('viewed images are drawn as pictures on the desktop and in VS Code, with their facts and captions', async ($) => {
  for (const surface of ['desktop', 'vscode'] as const) {
    for (const shape of IMAGE_SHAPES) {
      const ui = await $.ui.mount({ ...result('view_images', shape()), surface } as never)
      const texts = (await ui.findAll({ type: 'Text' })).map((t) => t.text)
      expect(texts.some((t) => /^2 images shown to Claude · 1 not shown/.test(t))).toBe(true)
      expect(texts.some((t) => /🖼 Photo · 800×600 · 80 KB · #5/.test(t))).toBe(true)
      expect(texts).toContain('Our new office')
      expect(texts.some((t) => /#7 not shown: video/.test(t))).toBe(true)
      const svgs = await ui.findAll({ type: 'Svg' })
      expect(svgs).toHaveLength(2)
      expect(String(svgs[0]!.props.source)).toContain(`href="data:image/jpeg;base64,${JPEG_DATA}"`)
      expect(svgs[0]!.props.width).toBe(360)
      expect(svgs[0]!.props.height).toBe(270)
      expect(svgs[1]!.props.alt).toBe('Photo from message #6')
      await ui.unmount()
    }
  }
})

test('the terminal draws PNG images and leaves JPEG photos to their facts line', async ($) => {
  for (const shape of IMAGE_SHAPES) {
    const ui = await $.ui.mount({ ...result('view_images', shape()), surface: 'terminal' } as never)
    expect(await ui.findAll({ type: 'Svg' })).toHaveLength(0)
    const images = await ui.findAll({ type: 'Image' })
    expect(images).toHaveLength(1)
    expect(images[0]!.props.source).toEqual({ png: PNG_1PX })
    expect(images[0]!.props.rows).toBe(10)
    const texts = (await ui.findAll({ type: 'Text' })).map((t) => t.text)
    expect(texts.some((t) => /🖼 Photo · 800×600/.test(t))).toBe(true)
    expect(texts.some((t) => /🖼 Image · 400×200/.test(t))).toBe(true)
    await ui.unmount()
  }
})

test('an image too large for the Svg element keeps its facts line only', async ($) => {
  const big = [
    { type: 'text', text: JSON.stringify({ images: [viewed.images[0]] }) },
    { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'A'.repeat(140_000) } },
  ]
  const ui = await $.ui.mount({ ...result('view_images', big), surface: 'desktop' } as never)
  expect(await ui.findAll({ type: 'Svg' })).toHaveLength(0)
  const texts = (await ui.findAll({ type: 'Text' })).map((t) => t.text)
  expect(texts.some((t) => /^1 image shown to Claude$/.test(t))).toBe(true)
  expect(texts.some((t) => /🖼 Photo · 800×600/.test(t))).toBe(true)
  await ui.unmount()
})

test('nothing but an image type and base64 reaches the Svg markup', async ($) => {
  const bad = [
    { type: 'text', text: JSON.stringify({ images: [viewed.images[0], viewed.images[1]] }) },
    { type: 'image', source: { type: 'base64', media_type: 'image/svg+xml', data: JPEG_DATA } },
    { type: 'image', source: { type: 'base64', media_type: 'image/png', data: '"/><script>x</script>' } },
  ]
  const ui = await $.ui.mount({ ...result('view_images', bad), surface: 'desktop' } as never)
  expect(await ui.findAll({ type: 'Svg' })).toHaveLength(0)
  await ui.unmount()
})

test('in the desktop app a viewed photo is read from the file Claude Code saved it to', async ($, on) => {
  // As the desktop app (engine 2.1.309) hands the row its result: one string, the JSON and Claude Code's notes.
  const saved = 'C:\\Users\\me\\.claude\\projects\\p\\s\\tool-results\\mcp-plugin_unofficial-telegram-client_telegram-blob-1793-abc.jpg'
  const other = 'C:\\Users\\me\\Documents\\secret.jpg'
  const one = { images: [viewed.images[0]], note: viewed.note }
  const reads: string[] = []
  on('fs.stat', (_, e) => ({ value: { kind: 'file', size: 1000, mtimeMs: 0, isLink: false } }) as never)
  on('fs.read', (_, e) => {
    reads.push(e.path)
    return { value: { base64: JPEG_DATA } } as never
  })
  const output = `${JSON.stringify(one)}\n[Image: source: ${saved}]\n[Image: source: ${other}]`
  const ui = await $.ui.mount({ ...result('view_images', output), surface: 'desktop' } as never)
  const texts = (await ui.findAll({ type: 'Text' })).map((t) => t.text)
  expect(texts.some((t) => /^1 image shown to Claude/.test(t))).toBe(true)
  const svgs = await ui.findAll({ type: 'Svg' })
  expect(svgs).toHaveLength(1)
  expect(String(svgs[0]!.props.source)).toContain(`href="data:image/jpeg;base64,${JPEG_DATA}"`)
  // Only the saved photo is read. The engine hands the path over in the platform's own spelling, and
  // elsewhere than Windows a C:\ path is a relative one, so compare the file name.
  expect(reads).toHaveLength(1)
  expect(reads[0]!.replaceAll('\\', '/').endsWith('/tool-results/mcp-plugin_unofficial-telegram-client_telegram-blob-1793-abc.jpg')).toBe(true)
  await ui.unmount()
})
