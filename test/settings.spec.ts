// The /telegram-settings pane's settings (config.ts, tools/settings.ts) and the status band's unread summary
// (telegram/summary.ts), as the pane channel serves them.

import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, it } from 'node:test'

import { tl } from '@mtcute/core'

import { checkSettingsChange, ConfigError, loadConfig, saveSettings } from '../src/config.ts'
import { UnreadSummary } from '../src/telegram/summary.ts'
import { authTools, paneRequest } from '../src/tools/auth.ts'
import { readTools } from '../src/tools/read.ts'
import { registerTools } from '../src/tools/registry.ts'
import type { ToolContext } from '../src/tools/registry.ts'
import { saveSettingsChange } from '../src/tools/settings.ts'
import { writeTools } from '../src/tools/write.ts'

const root = mkdtempSync(join(tmpdir(), 'tg-settings-'))
after(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }))
let dirs = 0

// Obviously fake app id, built at runtime so it can't be mistaken for a real credential.
const VALID = { TG_API_ID: '12345', TG_API_HASH: 'ab'.repeat(16) }

/** Runs fn with a fresh data folder holding `file` as settings.json (none when undefined), and only `vars` of TG_*. */
function withData<T>(file: Record<string, unknown> | undefined, fn: (dataDir: string) => T, vars: Record<string, string> = {}): T {
  const dataDir = join(root, String(dirs++))
  rmSync(dataDir, { recursive: true, force: true })
  if (file) {
    mkdirSync(dataDir, { recursive: true })
    writeFileSync(join(dataDir, 'settings.json'), JSON.stringify(file))
  }
  const saved = { ...process.env }
  for (const key of Object.keys(process.env)) if (key.startsWith('TG_')) delete process.env[key]
  Object.assign(process.env, VALID, { TG_DATA_DIR: dataDir }, vars)
  try {
    return fn(dataDir)
  } finally {
    process.env = saved
  }
}

const readFile = (dataDir: string) => JSON.parse(readFileSync(join(dataDir, 'settings.json'), 'utf8')) as Record<string, unknown>

describe('settings change', () => {
  it('takes the settings the pane edits, in their types, and normalises the chat list', () => {
    withData(undefined, () => {
      assert.deepEqual(
        checkSettingsChange({ access_level: 'read-only', allowed_chats: ['@a', ' @b ', '@a', ''], sends_per_minute: '30', max_text_length: 500, download_dir: '  ' }),
        { access_level: 'read-only', allowed_chats: ['@a', '@b'], sends_per_minute: 30, max_text_length: 500, download_dir: null },
      )
      assert.deepEqual(checkSettingsChange({ allowed_chats: '@a, @b' }), { allowed_chats: ['@a', '@b'] })
      assert.deepEqual(checkSettingsChange({ sends_per_minute: null }), { sends_per_minute: null })
    })
  })

  it('refuses unknown keys, wrong values and numbers out of range, with a reason', () => {
    withData(undefined, () => {
      assert.throws(() => checkSettingsChange({ log_level: 3 }), /log_level can't be changed here/)
      assert.throws(() => checkSettingsChange({ api_hash: 'ab'.repeat(16) }), /set by the TG_API_HASH environment variable/)
      assert.throws(() => checkSettingsChange({ access_level: 'admin' }), /access_level must be one of: read-only, read-write, full/)
      assert.throws(() => checkSettingsChange({ sends_per_minute: 500 }), /from 1 to 120/)
      assert.throws(() => checkSettingsChange({ sends_per_minute: '2.5' }), /whole number/)
      assert.throws(() => checkSettingsChange({ max_text_length: 50 }), /from 100 to 100000/)
      assert.throws(() => checkSettingsChange({ allowed_chats: [1, 2] }), /allowed_chats must be a list/)
      assert.throws(() => checkSettingsChange({ download_dir: 5 }), /download_dir must be a folder path/)
      assert.throws(() => checkSettingsChange([]), ConfigError)
    })
  })

  it('refuses a setting an environment variable sets, since the file would not count', () => {
    withData(undefined, () => assert.throws(() => checkSettingsChange({ access_level: 'full' }), /set by the TG_ACCESS_LEVEL environment variable/), {
      TG_ACCESS_LEVEL: 'read-only',
    })
  })
})

describe('saving settings', () => {
  it('writes the change and keeps every other key of the file', () => {
    withData({ api_id: 12345, api_hash: 'ab'.repeat(16), log_level: 2, sends_per_minute: 10, custom: 'kept' }, (dataDir) => {
      const running = loadConfig()
      const { config, restartNeeded } = saveSettings(running, checkSettingsChange({ access_level: 'read-write', sends_per_minute: null }))
      assert.deepEqual(readFile(dataDir), { api_id: 12345, api_hash: 'ab'.repeat(16), log_level: 2, custom: 'kept', access_level: 'read-write' })
      assert.equal(config.accessLevel, 'read-write')
      assert.equal(config.sendsPerMinute, 20)
      assert.deepEqual(restartNeeded, [])
      assert.deepEqual(readdirSync(dataDir), ['settings.json'])
    })
  })

  it('creates the file where there was none', () => {
    withData(undefined, (dataDir) => {
      saveSettings(loadConfig(), checkSettingsChange({ allowed_chats: ['@a'] }))
      assert.deepEqual(readFile(dataDir), { allowed_chats: ['@a'] })
    })
  })

  it('writes nothing when the merged file would not load', () => {
    withData({ api_id: 1 }, (dataDir) => {
      const running = { ...loadConfig(), settingsFile: join(dataDir, 'settings.json') }
      // With TG_API_ID/TG_API_HASH gone, the file's lone api_id fails the same check as at startup.
      delete process.env.TG_API_ID
      delete process.env.TG_API_HASH
      assert.throws(() => saveSettings(running, { access_level: 'full' }), /Set both api_id and api_hash/)
      assert.deepEqual(readFile(dataDir), { api_id: 1 })
    })
  })

  it('names what changed in the file by hand and needs a restart', () => {
    withData({}, (dataDir) => {
      const running = loadConfig()
      writeFileSync(join(dataDir, 'settings.json'), JSON.stringify({ log_level: 4, use_test_servers: true }))
      assert.deepEqual(saveSettings(running, { access_level: 'full' }).restartNeeded, ['use_test_servers', 'log_level'])
    })
  })
})

interface FakeTool {
  name: string
  removed: boolean
}

/** A server context whose MCP server records registrations and removals. */
function serverContext(level: 'read-only' | 'read-write' | 'full') {
  const tools: FakeTool[] = []
  const server = {
    registerTool: (name: string) => {
      const tool = { name, removed: false }
      tools.push(tool)
      return { remove: () => (tool.removed = true) }
    },
    server: { setRequestHandler: () => {} },
  }
  const config = { ...loadConfig(), accessLevel: level }
  const ctx = { tg: { config }, config, server } as unknown as ToolContext
  registerTools(ctx, [...authTools, ...readTools, ...writeTools])
  const live = () => tools.filter((t) => !t.removed).map((t) => t.name)
  return { ctx, live }
}

describe('a saved settings.json, applied to the running server', () => {
  it('changes the running config at once, the Telegram service included', () => {
    withData({}, () => {
      const { ctx } = serverContext('full')
      const saved = saveSettingsChange(ctx, { sends_per_minute: 5, allowed_chats: ['@a'], download_dir: '/tmp/tg', max_text_length: 300 })
      assert.equal(saved.saved, true)
      assert.deepEqual(saved.values, { access_level: 'full', allowed_chats: ['@a'], download_dir: '/tmp/tg', sends_per_minute: 5, max_text_length: 300 })
      assert.equal(ctx.config.sendsPerMinute, 5)
      assert.equal((ctx.tg as unknown as { config: typeof ctx.config }).config.sendsPerMinute, 5)
      assert.equal(saved.tools_added, undefined)
    })
  })

  it('adds and removes tools as the access level goes up and down', () => {
    withData({}, () => {
      const { ctx, live } = serverContext('read-only')
      assert.ok(!live().includes('send_message'))

      const up = saveSettingsChange(ctx, { access_level: 'read-write' })
      assert.ok(live().includes('send_message'))
      assert.ok(up.tools_added?.includes('send_message'))

      const down = saveSettingsChange(ctx, { access_level: 'read-only' })
      assert.ok(!live().includes('send_message'))
      assert.ok(down.tools_removed?.includes('send_message'))
      assert.ok(live().includes('get_history') && live().includes('login'))
    })
  })

  it('is reached on the pane channel as /settings, to read and to save', async () => {
    await withData({}, async (dataDir) => {
      const { ctx } = serverContext('full')
      const read = await paneRequest(ctx, '/settings', {})
      assert.equal(read?.isError, false)
      assert.equal(JSON.parse(read!.text).values.access_level, 'full')

      const bad = await paneRequest(ctx, '/settings', { set: { access_level: 'admin' } })
      assert.equal(bad?.isError, true)
      assert.match(bad!.text, /access_level must be one of/)
      assert.equal(existsSync(join(dataDir, 'settings.json')), true) // the {} the test wrote, untouched
      assert.deepEqual(readFile(dataDir), {})

      assert.deepEqual(await paneRequest(ctx, '/settings', { set: ['x'] }), { isError: true, text: 'set must be an object of settings.' })
      const ok = await paneRequest(ctx, '/settings', { set: { access_level: 'read-only' } })
      assert.equal(JSON.parse(ok!.text).values.access_level, 'read-only')
      assert.deepEqual(readFile(dataDir), { access_level: 'read-only' })
    })
  })

  it('answers where the channel file is, for the terminal', async () => {
    const ctx = { channelFile: '/data/pane/pid-1.json' } as ToolContext
    const res = await paneRequest(ctx, '/login_pane', { action: 'channel' })
    assert.deepEqual(JSON.parse(res!.text), { channel_file: '/data/pane/pid-1.json' })
  })
})

/** A dialog as mtcute's iterDialogs yields it, as far as the summary reads it. */
const dialog = (unreadCount: number, opts: { isMuted?: boolean; isManuallyUnread?: boolean } = {}) => ({
  unreadCount,
  isMuted: opts.isMuted ?? false,
  isManuallyUnread: opts.isManuallyUnread ?? false,
})

function fakeTelegram(dialogs: ReturnType<typeof dialog>[], opts: { loggedIn?: boolean; hasSession?: boolean } = {}) {
  const calls = { getMe: 0, iterDialogs: 0, limits: [] as unknown[] }
  let fail: Error | null = null
  const client = {
    getMe: async () => {
      calls.getMe++
      return { username: 'tester', displayName: 'Test User' }
    },
    iterDialogs: async function* (params: { limit?: number; archived?: string }) {
      calls.iterDialogs++
      calls.limits.push(params)
      if (fail) throw fail
      yield* dialogs
    },
  }
  const tg = {
    hasSession: () => opts.hasSession ?? true,
    self: async () => (opts.loggedIn === false ? null : { userId: 1 }),
    authorized: async () => client,
  }
  return { tg: tg as never, calls, failWith: (e: Error | null) => (fail = e) }
}

describe('unread summary', () => {
  it('counts unread messages in chats that are not muted, and chats marked unread', async () => {
    const { tg, calls } = fakeTelegram([dialog(5), dialog(7), dialog(100, { isMuted: true }), dialog(0, { isManuallyUnread: true }), dialog(0)])
    const s = await new UnreadSummary(tg, () => 0).get()
    assert.deepEqual(s, { logged_in: true, account: '@tester', unread_messages: 12, unread_chats: 3, checked_at: new Date(0).toISOString() })
    assert.deepEqual(calls.limits, [{ archived: 'exclude', limit: 100 }])
  })

  it('asks Telegram at most once a minute, sooner (20 s) after a tool call', async () => {
    let now = 0
    const { tg, calls } = fakeTelegram([dialog(1)])
    const summary = new UnreadSummary(tg, () => now)
    await summary.get()
    now = 30_000
    await summary.get()
    assert.equal(calls.iterDialogs, 1)
    now = 60_000
    await summary.get()
    assert.equal(calls.iterDialogs, 2)

    summary.markStale()
    now = 70_000
    await summary.get()
    assert.equal(calls.iterDialogs, 2)
    now = 80_000
    await summary.get()
    assert.equal(calls.iterDialogs, 3)
    assert.equal(calls.getMe, 1)
  })

  it('shares one request between callers that ask at the same time', async () => {
    const { tg, calls } = fakeTelegram([dialog(1)])
    const summary = new UnreadSummary(tg, () => 0)
    await Promise.all([summary.get(), summary.get(), summary.get()])
    assert.equal(calls.iterDialogs, 1)
  })

  it('asks nothing while logged out, and opens no client without a session', async () => {
    const { tg, calls } = fakeTelegram([dialog(1)], { loggedIn: false })
    assert.deepEqual(await new UnreadSummary(tg).get(), { logged_in: false })
    assert.equal(calls.iterDialogs, 0)

    let opened = false
    const none = { hasSession: () => false, self: async () => ((opened = true), null), authorized: async () => ({}) } as never
    assert.deepEqual(await new UnreadSummary(none).get(), { logged_in: false })
    assert.equal(opened, false)
  })

  it('keeps the last count when a refresh fails, and waits out a flood wait', async () => {
    let now = 0
    const { tg, calls, failWith } = fakeTelegram([dialog(4)])
    const summary = new UnreadSummary(tg, () => now)
    await summary.get()

    failWith(tl.RpcError.fromTl({ _: 'rpc_error', errorCode: 420, errorMessage: 'FLOOD_WAIT_300' }))
    now = 60_000
    const stale = await summary.get()
    assert.equal(stale.unread_messages, 4)
    assert.equal(stale.stale, true)

    failWith(null)
    now = 180_000
    await summary.get()
    assert.equal(calls.iterDialogs, 2, 'still in the flood wait')
    now = 361_000
    assert.equal((await summary.get()).stale, undefined)
    assert.equal(calls.iterDialogs, 3)
  })
})
