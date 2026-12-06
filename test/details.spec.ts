// A person's profile and a chat's details (telegram/details.ts), the custom app id in the Settings tab
// (config.ts, tools/settings.ts), and open_in_telegram_pane where no mod answers it (tools/pane.ts).

import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, it } from 'node:test'

import { checkSettingsChange, loadConfig } from '../src/config.ts'
import { paneRequest } from '../src/tools/auth.ts'
import { paneTools } from '../src/tools/pane.ts'
import type { ToolContext } from '../src/tools/registry.ts'

const root = mkdtempSync(join(tmpdir(), 'tg-details-'))
after(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }))
let dirs = 0

// Obviously fake app ids, built at runtime so they can't be mistaken for real credentials.
const ENV_APP = { TG_API_ID: '12345', TG_API_HASH: 'ab'.repeat(16) }
const OWN_HASH = 'cd'.repeat(14) + 'beef'

/** Runs fn with a fresh data folder holding `file` as settings.json, with `vars` as the TG_* environment. */
async function withData<T>(file: Record<string, unknown> | undefined, fn: (dataDir: string) => Promise<T> | T, vars: Record<string, string>): Promise<T> {
  const dataDir = join(root, String(dirs++))
  mkdirSync(dataDir, { recursive: true })
  if (file) writeFileSync(join(dataDir, 'settings.json'), JSON.stringify(file))
  const saved = { ...process.env }
  for (const key of Object.keys(process.env)) if (key.startsWith('TG_')) delete process.env[key]
  Object.assign(process.env, { TG_DATA_DIR: dataDir }, vars)
  try {
    return await fn(dataDir)
  } finally {
    process.env = saved
  }
}

function fakeTelegram() {
  const calls = { fullUser: 0, fullChat: 0, admins: 0, messages: 0 }
  const client = {
    getFullUser: async (id: number) => {
      calls.fullUser++
      return {
        id,
        displayName: 'Alice Smith',
        username: 'alice',
        bio: 'Designer in Valencia',
        phoneNumber: '34600000000',
        commonChatsCount: 3,
        status: 'online',
        lastOnline: null,
        isBot: false,
        isContact: true,
        photo: { small: { obj: { photoId: 1 } } },
      }
    },
    getFullChat: async (id: number) => {
      calls.fullChat++
      return {
        id,
        displayName: 'Design Team',
        chatType: 'supergroup',
        username: null,
        inviteLink: { link: 'https://t.me/+abcdef' },
        bio: 'Where we argue about fonts',
        membersCount: 42,
        onlineCount: 5,
        isCreator: false,
        isAdmin: true,
        isForum: false,
        notificationsSettings: { muteUntil: Math.floor(Date.now() / 1000) + 3600 },
        pinnedMsgId: 7,
        photo: null,
      }
    },
    getChatMembers: async () => (calls.admins++, [{ user: { displayName: 'Alex' } }, { user: { displayName: 'Priya' } }]),
    getMessages: async () => (calls.messages++, [{ id: 7, text: 'Read the brief first', media: null, sender: { displayName: 'Alex' } }]),
  }
  const tg = { hasSession: () => true, self: async () => ({ userId: 1 }), authorized: async () => client }
  return { ctx: { tg } as unknown as ToolContext, calls }
}

const json = async (ctx: ToolContext, path: string, body: Record<string, unknown>) => {
  const res = await paneRequest(ctx, path, body)
  assert.equal(res?.isError, false, res?.text)
  return JSON.parse(res!.text) as Record<string, any>
}

describe('profile and chat details', () => {
  it("shows a person's profile, kept two minutes", async () => {
    const { ctx, calls } = fakeTelegram()
    const p = await json(ctx, '/profile', { user: 101 })
    assert.deepEqual(p, {
      id: 101,
      name: 'Alice Smith',
      username: 'alice',
      bio: 'Designer in Valencia',
      phone: '+34600000000',
      mutual: 3,
      seen: 'online',
      contact: true,
      photo: true,
    })
    await json(ctx, '/profile', { user: 101 })
    assert.equal(calls.fullUser, 1)
    assert.equal((await paneRequest(ctx, '/profile', { user: '@alice' }))?.isError, true)
  })

  it("shows a group's details: link, members, admins, your role, mute and the pinned message", async () => {
    const { ctx, calls } = fakeTelegram()
    const info = await json(ctx, '/chat_info', { chat: -1002 })
    assert.deepEqual(info, {
      id: -1002,
      title: 'Design Team',
      type: 'group',
      role: 'admin',
      link: 'https://t.me/+abcdef',
      description: 'Where we argue about fonts',
      members: 42,
      online: 5,
      muted: true,
      admins: ['Alex', 'Priya'],
      pinned: { id: 7, text: 'Read the brief first', from: 'Alex' },
    })
    await json(ctx, '/chat_info', { chat: -1002 })
    assert.deepEqual(calls, { fullUser: 0, fullChat: 1, admins: 1, messages: 1 })
  })

  it("asks again after a new login: one account's view of a person isn't shown to the next", async () => {
    const before = fakeTelegram()
    await json(before.ctx, '/profile', { user: 202 })
    // A login opens a new client, as one to another account does.
    const later = fakeTelegram()
    await json(later.ctx, '/profile', { user: 202 })
    await json(later.ctx, '/chat_info', { chat: -2002 })
    assert.equal(later.calls.fullUser, 1)
    assert.equal(later.calls.fullChat, 1)
  })
})

describe('custom app id', () => {
  it('takes an api_id and api_hash pair, or null for the built-in app, and says why it refuses without echoing the value', async () => {
    await withData(undefined, () => {
      assert.deepEqual(checkSettingsChange({ api_id: ' 777 ', api_hash: OWN_HASH.toUpperCase() }), { api_id: 777, api_hash: OWN_HASH })
      assert.deepEqual(checkSettingsChange({ api_id: null, api_hash: null }), { api_id: null, api_hash: null })
      const secret = 'not-a-hash-but-secret'
      assert.throws(
        () => checkSettingsChange({ api_hash: secret }),
        (e: Error) => /api_hash must be the 32-character code/.test(e.message) && !e.message.includes(secret),
      )
      assert.throws(() => checkSettingsChange({ api_id: -5 }), /api_id must be the number/)
      // A 32-bit signed number, as Telegram keeps it.
      assert.deepEqual(checkSettingsChange({ api_id: 2 ** 31 - 1, api_hash: OWN_HASH }), { api_id: 2 ** 31 - 1, api_hash: OWN_HASH })
      assert.throws(() => checkSettingsChange({ api_id: 2 ** 31 }), /api_id must be the number/)
    }, {})
  })

  it('saves the pair to settings.json, applies it from the next session, and never sends the api_hash back', async () => {
    await withData({}, async (dataDir) => {
      const config = loadConfig()
      const ctx = { config, tg: {} } as unknown as ToolContext
      const before = await json(ctx, '/settings', {})
      assert.deepEqual(before.app, { custom: false })

      const res = await paneRequest(ctx, '/settings', { set: { api_id: '777', api_hash: OWN_HASH } })
      assert.equal(res?.isError, false, res?.text)
      assert.ok(!res!.text.includes(OWN_HASH), 'the hash never comes back')
      const saved = JSON.parse(res!.text) as { app: unknown; restart_needed?: string[] }
      assert.deepEqual(saved.app, { custom: true, api_id: 777, hash_end: 'beef', pending: true })
      assert.deepEqual(saved.restart_needed, ['api_id', 'api_hash'])
      const file = JSON.parse(readFileSync(join(dataDir, 'settings.json'), 'utf8')) as Record<string, unknown>
      assert.deepEqual([file.api_id, file.api_hash], [777, OWN_HASH])
      assert.equal(config.usingPublicApiId, true, 'the running server keeps its app until the next session')

      // Only one of the pair is refused: settings.json would not load.
      assert.equal((await paneRequest(ctx, '/settings', { set: { api_hash: null } }))?.isError, true)
      const reset = await json(ctx, '/settings', { set: { api_id: null, api_hash: null } })
      assert.deepEqual(reset.app, { custom: false })
    }, {})
  })

  it('shows an app id an environment variable sets, and refuses changing it', async () => {
    await withData(undefined, async () => {
      const ctx = { config: loadConfig(), tg: {} } as unknown as ToolContext
      const view = await json(ctx, '/settings', {})
      assert.deepEqual(view.app, { custom: true, api_id: 12345, hash_end: 'abab', from_env: 'TG_API_ID' })
      assert.equal((await paneRequest(ctx, '/settings', { set: { api_id: 1 } }))?.isError, true)
    }, ENV_APP)
  })
})

describe('open_in_telegram_pane', () => {
  it('says the pane is in Claude Code only, where no mod answers the call', async () => {
    const tool = paneTools[0]!
    assert.equal(tool.name, 'open_in_telegram_pane')
    assert.equal(tool.tier, 'read-only')
    assert.deepEqual(await tool.run({} as never, { chat: 'me' } as never), { opened: false, note: 'The Telegram pane exists only in Claude Code; nothing was opened.' })
  })
})
