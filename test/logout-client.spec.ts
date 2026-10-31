// TelegramService.logout with a real mtcute client on Telegram's test servers.
// Nobody can log in there, so the account check and the auth.logOut answer are
// stubbed; the client, its session database and the file removal are real.

import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, it } from 'node:test'

import { tl } from '@mtcute/core'
import type { TelegramClient } from '@mtcute/core/client.js'

import { loadConfig } from '../src/config.ts'
import { TelegramService } from '../src/telegram/client.ts'

const dirs: string[] = []
after(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })))

function service(logoutTimeoutMs?: number): TelegramService {
  const dataDir = mkdtempSync(join(tmpdir(), 'tg-logout-client-'))
  dirs.push(dataDir)
  const saved = { ...process.env }
  Object.assign(process.env, { TG_DATA_DIR: dataDir, TG_TEST_SERVERS: 'true', TG_LOG_LEVEL: '0' })
  try {
    return new TelegramService(loadConfig(), { logoutTimeoutMs })
  } finally {
    process.env = saved
  }
}

/** Makes the client look logged in and answer auth.logOut with `logOut`. */
function pretendLoggedIn(client: TelegramClient, logOut: () => Promise<unknown>): void {
  client.storage.self.fetch = async () => ({ userId: 1, isBot: false, isPremium: false, usernames: [] })
  client.logOut = logOut as TelegramClient['logOut']
}

describe('TelegramService.logout against the test servers', { timeout: 60_000 }, () => {
  it('releases its own handle, so the session file is deleted, not just erased', async () => {
    const tg = service()
    await tg.client()
    assert.ok(existsSync(tg.config.sessionFile))
    assert.deepEqual(await tg.logout(), { telegram: 'not_logged_in', local: 'deleted' })
    assert.ok(!existsSync(tg.config.sessionFile))
  })

  it('ends the session on Telegram, then deletes the file', async () => {
    const tg = service()
    let called = false
    pretendLoggedIn(await tg.client(), async () => {
      called = true
      return {}
    })
    assert.deepEqual(await tg.logout(), { telegram: 'ended', local: 'deleted' })
    assert.ok(called)
  })

  it('treats a session already ended elsewhere (401) as logged out', async () => {
    const tg = service()
    pretendLoggedIn(await tg.client(), async () => {
      throw new tl.RpcError(401, 'AUTH_KEY_UNREGISTERED')
    })
    assert.deepEqual(await tg.logout(), { telegram: 'already_ended', local: 'deleted' })
  })

  it('still removes the local session when Telegram fails, and says so', async () => {
    const tg = service()
    pretendLoggedIn(await tg.client(), async () => {
      throw new Error('connection reset')
    })
    assert.deepEqual(await tg.logout(), { telegram: 'unreachable', telegramError: 'connection reset', local: 'deleted' })
    assert.ok(!existsSync(tg.config.sessionFile))
  })

  it('stops waiting for a Telegram that never answers, and still removes the local session', async () => {
    const tg = service(500)
    pretendLoggedIn(await tg.client(), () => new Promise(() => {}))
    assert.deepEqual(await tg.logout(), { telegram: 'unreachable', telegramError: 'Telegram did not answer within 0.5 s.', local: 'deleted' })
    assert.ok(!existsSync(tg.config.sessionFile))
  })

  it('makes requests that arrive during logout wait, so none reopens the file before it is removed', async () => {
    const tg = service()
    const first = await tg.client()
    const events: string[] = []
    pretendLoggedIn(first, () => new Promise((resolve) => setTimeout(() => resolve({}), 300)))
    const logout = tg.logout().then((r) => {
      events.push('logout done')
      return r
    })
    const next = tg.client().then((c) => {
      events.push('next client')
      return c
    })
    const [result, second] = await Promise.all([logout, next])
    assert.deepEqual(result, { telegram: 'ended', local: 'deleted' })
    assert.deepEqual(events, ['logout done', 'next client'])
    assert.notEqual(second, first)
    await tg.close()
  })
})
