import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, it } from 'node:test'

import { Long } from '@mtcute/core'

import { decryptAppId, encryptAppId } from '../src/app-id.ts'
import { loadConfig, tierAllows } from '../src/config.ts'
import { decodeCursor, encodeCursor } from '../src/cursor.ts'
import { compact, truncate } from '../src/format.ts'
import { aesIge } from '../src/telegram/platform.ts'
import { authTools } from '../src/tools/auth.ts'
import { fullTools } from '../src/tools/full.ts'
import { readTools, safeFileName } from '../src/tools/read.ts'
import { parseChat, registerTools } from '../src/tools/registry.ts'
import type { ToolContext } from '../src/tools/registry.ts'
import { TelegramService } from '../src/telegram/client.ts'
import type { Config } from '../src/config.ts'
import { inDataDir, writeTools } from '../src/tools/write.ts'

// Obviously fake app id, built at runtime so it can't be mistaken for a real credential.
const VALID = { TG_API_ID: '12345', TG_API_HASH: 'ab'.repeat(16) }

function withEnv<T>(vars: Record<string, string>, fn: () => T): T {
  const saved = { ...process.env }
  for (const key of Object.keys(process.env)) if (key.startsWith('TG_')) delete process.env[key]
  Object.assign(process.env, vars)
  try {
    return fn()
  } finally {
    process.env = saved
  }
}

describe('cursor', () => {
  it('round-trips offsets with Longs and bytes', () => {
    const offset = {
      id: 42,
      peer: { _: 'inputPeerChannel', channelId: 7, accessHash: Long.fromString('-9007199254740993') },
      bytes: new Uint8Array([1, 2, 255]),
    }
    const back = decodeCursor<typeof offset>(encodeCursor(offset))!
    assert.equal(back.id, 42)
    assert.ok(Long.isLong(back.peer.accessHash))
    assert.equal(back.peer.accessHash.toString(), '-9007199254740993')
    assert.deepEqual([...back.bytes], [1, 2, 255])
  })

  it('treats a missing offset as no cursor and rejects garbage', () => {
    assert.equal(encodeCursor(undefined), undefined)
    assert.equal(decodeCursor(undefined), undefined)
    assert.throws(() => decodeCursor('%%%'), /Invalid cursor/)
  })
})

describe('built-in app id', () => {
  it('round-trips and never contains the plain hash', () => {
    const encoded = encryptAppId(123456, VALID.TG_API_HASH)
    assert.ok(!encoded.includes(VALID.TG_API_HASH))
    assert.deepEqual(decryptAppId(encoded), { apiId: 123456, apiHash: VALID.TG_API_HASH })
  })

  it('rejects empty or corrupted values', () => {
    assert.equal(decryptAppId(''), null)
    assert.equal(decryptAppId('bm90LWFuLWlk'), null)
    const encrypted = encryptAppId(123456, VALID.TG_API_HASH)
    const tampered = `${encrypted.slice(0, -2)}${encrypted.endsWith('AA') ? 'BB' : 'AA'}`
    assert.equal(decryptAppId(tampered), null)
  })

  it('ships a built-in id that decrypts', () => {
    assert.ok(decryptAppId(), 'src/app-id.ts should hold a valid encrypted app id')
  })
})

describe('AES-IGE', () => {
  // Known answer produced by mtcute's own wasm implementation, which this replaces.
  const key = new Uint8Array(32).map((_, i) => i)
  const iv = new Uint8Array(32).map((_, i) => 255 - i)
  const data = new Uint8Array(48).map((_, i) => (i * 7) & 255)
  const expected = '5cff1e5895f610e3408cb47a82a158e51fd8ea9f0b0791d1e2a9683ee2c2d03991d41b104fc1f128e84ebbb93b17adab'

  it('matches the MTProto reference output and decrypts back', () => {
    const encrypted = aesIge(key, iv, data, true)
    assert.equal(Buffer.from(encrypted).toString('hex'), expected)
    assert.deepEqual([...aesIge(key, iv, encrypted, false)], [...data])
  })

  it('rejects data that is not whole blocks', () => {
    assert.throws(() => aesIge(key, iv, new Uint8Array(15), true), /multiple of 16/)
  })
})

describe('parseChat', () => {
  it('normalises the ways users name chats', () => {
    assert.equal(parseChat('-1001234567890'), -1001234567890)
    assert.equal(parseChat('@durov'), 'durov')
    assert.equal(parseChat('https://t.me/durov'), 'durov')
    assert.equal(parseChat('t.me/telegram/'), 'telegram')
    assert.equal(parseChat('me'), 'me')
  })
})

describe('format helpers', () => {
  it('truncates long text and flags it', () => {
    assert.deepEqual(truncate('abc', 5), { text: 'abc' })
    assert.deepEqual(truncate('abcdef', 3), { text: 'abc…', truncated: true })
  })

  it('drops empty fields', () => {
    assert.deepEqual(compact({ a: 1, b: undefined, c: null, d: false }), { a: 1, d: false })
  })
})

describe('config', () => {
  it('defaults to full access and the plugin data dir', () => {
    const c = withEnv({ ...VALID, TG_DATA_DIR: '/data' }, loadConfig)
    assert.equal(c.accessLevel, 'full')
    assert.equal(c.usingPublicApiId, false)
    assert.match(c.sessionFile, /session\.sqlite$/)
    assert.equal(c.sendsPerMinute, 20)
  })

  it('ignores unset placeholders and keeps test sessions separate', () => {
    const c = withEnv(
      { ...VALID, TG_ACCESS_LEVEL: '${user_config.access_level}', TG_TEST_SERVERS: 'true', TG_ALLOWED_CHATS: '@a, -100123 ,' },
      loadConfig,
    )
    assert.equal(c.accessLevel, 'full')
    assert.match(c.sessionFile, /session-test\.sqlite$/)
    assert.deepEqual(c.allowedChats, ['@a', '-100123'])
  })

  it('rejects half-configured or malformed settings', () => {
    assert.throws(() => withEnv({ TG_API_ID: '1' }, loadConfig), /both api_id and api_hash/)
    assert.throws(() => withEnv({ TG_API_ID: 'x', TG_API_HASH: VALID.TG_API_HASH }, loadConfig), /api_id must be/)
    assert.throws(() => withEnv({ ...VALID, TG_ACCESS_LEVEL: 'root' }, loadConfig), /access_level/)
  })

  it('reads settings.json from the data folder, with environment variables taking precedence', () => {
    const dir = mkdtempSync(join(tmpdir(), 'tg-settings-'))
    try {
      writeFileSync(
        join(dir, 'settings.json'),
        JSON.stringify({ access_level: 'read-only', allowed_chats: ['@a', '-100123'], sends_per_minute: 5, use_test_servers: true }),
      )
      const c = withEnv({ ...VALID, TG_DATA_DIR: dir }, loadConfig)
      assert.equal(c.accessLevel, 'read-only')
      assert.deepEqual(c.allowedChats, ['@a', '-100123'])
      assert.equal(c.sendsPerMinute, 5)
      assert.equal(c.testServers, true)
      assert.equal(c.settingsFile, join(dir, 'settings.json'))
      assert.equal(withEnv({ ...VALID, TG_DATA_DIR: dir, TG_ACCESS_LEVEL: 'full' }, loadConfig).accessLevel, 'full')

      writeFileSync(join(dir, 'settings.json'), '{ not json')
      assert.throws(() => withEnv({ ...VALID, TG_DATA_DIR: dir }, loadConfig), /not a valid JSON object/)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('orders access levels', () => {
    assert.ok(tierAllows('full', 'read-write'))
    assert.ok(tierAllows('read-write', 'read-only'))
    assert.ok(!tierAllows('read-only', 'read-write'))
  })
})

describe('tool registration', () => {
  const all = [...authTools, ...readTools, ...writeTools, ...fullTools]

  interface Registered {
    name: string
    config: { title?: string; description?: string; annotations?: Record<string, unknown> }
  }

  function registered(level: 'read-only' | 'read-write' | 'full'): Registered[] {
    const tools: Registered[] = []
    const server = { registerTool: (name: string, config: Registered['config']) => tools.push({ name, config }), server: { setRequestHandler: () => {} } }
    const ctx = { tg: {}, config: { accessLevel: level, allowedChats: [] }, server } as unknown as ToolContext
    registerTools(ctx, all)
    return tools
  }

  it('offers only the tools of the chosen access level', () => {
    const ro = registered('read-only').map((t) => t.name)
    assert.ok(ro.includes('get_history') && ro.includes('login'))
    assert.ok(!ro.includes('send_message') && !ro.includes('delete_messages'))
    const rw = registered('read-write').map((t) => t.name)
    assert.ok(rw.includes('send_message') && !rw.includes('delete_messages'))
    assert.equal(registered('full').length, all.length)
  })

  it('gives every tool a title, annotations, a description and a valid name', () => {
    for (const { name, config } of registered('full')) {
      assert.match(name, /^[a-z_]{1,64}$/)
      assert.ok(config.title, `${name} has no title`)
      assert.ok(config.description && config.description.length > 30, `${name} needs a description`)
      const a = config.annotations!
      assert.equal(typeof a.readOnlyHint, 'boolean', `${name} readOnlyHint`)
      if (!a.readOnlyHint) assert.equal(typeof a.destructiveHint, 'boolean', `${name} destructiveHint`)
    }
  })

  it('checks allowed_chats on every change that names a chat or user', () => {
    for (const def of [...writeTools, ...fullTools]) {
      const names = Object.keys(def.input)
      if (names.some((n) => ['chat', 'to_chat', 'user', 'users'].includes(n))) assert.ok(def.targets, `${def.name} declares targets`)
    }
  })

  it('marks irreversible tools destructive', () => {
    const tools = new Map(registered('full').map((t) => [t.name, t.config.annotations!]))
    for (const name of ['delete_messages', 'leave_chat', 'block_user', 'delete_contact', 'logout']) {
      assert.equal(tools.get(name)!.destructiveHint, true, name)
    }
  })
})

describe('local files', () => {
  it("never sends a file from the plugin's data folder", async () => {
    const root = mkdtempSync(join(tmpdir(), 'tg-files-'))
    try {
      const data = join(root, '.unofficial-telegram-client')
      mkdirSync(join(data, 'pane'), { recursive: true })
      writeFileSync(join(data, 'session.sqlite'), '')
      writeFileSync(join(data, 'pane', 'pid-1.json'), '')
      writeFileSync(join(root, 'invoice.pdf'), '')
      assert.equal(await inDataDir(join(data, 'session.sqlite'), data), true)
      assert.equal(await inDataDir(join(data, 'pane', '..', 'pane', 'pid-1.json'), data), true)
      assert.equal(await inDataDir(join(root, 'invoice.pdf'), data), false)
      assert.equal(await inDataDir(join(root, '.unofficial-telegram-client-old', 'x'), data), false)
    } finally {
      rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
    }
  })

  it("saves a sender's file name only in a safe form", () => {
    assert.equal(safeFileName('report.pdf'), 'report.pdf')
    assert.equal(safeFileName('../../.ssh/id_rsa'), '.._.._.ssh_id_rsa')
    assert.equal(safeFileName('invoice‮gnp.exe'), 'invoicegnp.exe')
    assert.equal(safeFileName('CON.txt'), '_CON.txt')
    assert.equal(safeFileName('notes. . '), 'notes')
    assert.equal(safeFileName('..'), '')
  })
})

describe('send limit', () => {
  it('counts sends per minute and says when the next one fits', () => {
    const tg = new TelegramService({ sendsPerMinute: 3 } as Config)
    tg.checkSendRate()
    tg.checkSendRate(2)
    assert.throws(() => tg.checkSendRate(), /Send limit reached \(3 a minute.*Try again in 60 s/)
  })

  it('refuses a batch larger than the limit outright, rather than a wait that never helps', () => {
    const tg = new TelegramService({ sendsPerMinute: 5 } as Config)
    assert.throws(() => tg.checkSendRate(20), /At most 5 messages a minute/)
    tg.checkSendRate(5)
  })
})
