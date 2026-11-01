// Logout: removing the local session, also while another app has it open,
// and how the result is put to Claude. No network access.

import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, it } from 'node:test'
import { DatabaseSync } from 'node:sqlite'

import type { Config } from '../src/config.ts'
import { TelegramService } from '../src/telegram/client.ts'
import { removeSession } from '../src/telegram/storage.ts'
import { logoutSummary } from '../src/tools/auth.ts'

const dirs: string[] = []
after(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })))

function tempFile(): string {
  const dir = mkdtempSync(join(tmpdir(), 'tg-logout-'))
  dirs.push(dir)
  return join(dir, 'session.sqlite')
}

const SECRET = 'not-a-real-auth-key-'.repeat(8)

/** A session database in WAL mode, set up the way the server opens it, holding a recognisable fake key. */
function createSession(filename: string): DatabaseSync {
  const db = new DatabaseSync(filename)
  db.exec('PRAGMA journal_mode = WAL')
  db.exec('PRAGMA secure_delete = ON')
  db.exec('create table mtcute_migrations (repo text not null primary key, version integer not null)')
  db.exec("insert into mtcute_migrations values ('auth_keys', 1)")
  db.exec('create table auth_keys (dc integer primary key, key blob not null)')
  db.prepare('insert into auth_keys values (2, ?)').run(Buffer.from(SECRET))
  return db
}

describe('removeSession', () => {
  it('reports a missing session as absent', async () => {
    assert.equal(await removeSession(tempFile()), 'absent')
  })

  it('deletes the database and its side files', async () => {
    const file = tempFile()
    createSession(file).close()
    assert.equal(await removeSession(file), 'deleted')
    for (const suffix of ['', '-wal', '-shm']) assert.ok(!existsSync(file + suffix), `${suffix || 'db'} left behind`)
  })

  it('leaves no key on disk while another process still has the database open', async () => {
    const file = tempFile()
    const otherApp = createSession(file)
    try {
      const outcome = await removeSession(file)
      // Windows refuses to delete a file in use, so the rows are erased instead; elsewhere the delete succeeds.
      assert.ok(outcome === 'deleted' || outcome === 'erased', outcome)
      if (outcome === 'erased') {
        assert.equal((otherApp.prepare('select count(*) as n from auth_keys').get() as { n: number }).n, 0)
        assert.equal((otherApp.prepare('select count(*) as n from mtcute_migrations').get() as { n: number }).n, 1, 'schema version kept')
        for (const suffix of ['', '-wal']) {
          if (existsSync(file + suffix)) assert.ok(!readFileSync(file + suffix).includes(SECRET), `key bytes still in ${suffix || 'db'}`)
        }
      }
    } finally {
      otherApp.close()
    }
  })
})

describe('TelegramService.logout', () => {
  it('without a session, reports nothing to end and touches no network', async () => {
    const tg = new TelegramService({ sessionFile: tempFile() } as Config)
    assert.deepEqual(await tg.logout(), { telegram: 'not_logged_in', local: 'absent' })
  })

  it('shares one logout between concurrent calls', async () => {
    const tg = new TelegramService({ sessionFile: tempFile() } as Config)
    const [a, b] = [tg.logout(), tg.logout()]
    assert.equal(a, b)
    await a
  })
})

describe('logoutSummary', () => {
  const file = '/data/session.sqlite'

  it('says it in one line, naming the account', () => {
    const r = logoutSummary({ telegram: 'ended', local: 'deleted' }, file, '@nayjest')
    assert.equal(r.logged_in, false)
    assert.equal(r.summary, 'Logged out of Telegram account @nayjest.')
    assert.equal(r.action_needed, undefined)
  })

  it('points to Settings → Devices when Telegram could not confirm', () => {
    const r = logoutSummary({ telegram: 'unreachable', telegramError: 'Telegram did not answer within 15 s.', local: 'deleted' }, file)
    assert.match(r.summary, /^Logged out of Telegram on this computer\./)
    assert.match(r.summary, /did not answer within 15 s/)
    assert.match(r.action_needed!, /Settings → Devices/)
  })

  it('treats an erased file as a plain logout; the field keeps the detail', () => {
    const r = logoutSummary({ telegram: 'ended', local: 'erased' }, file)
    assert.equal(r.summary, 'Logged out of Telegram.')
    assert.equal(r.local_session, 'erased')
  })

  it('says when nobody was logged in', () => {
    assert.equal(logoutSummary({ telegram: 'not_logged_in', local: 'absent' }, file).summary, 'No Telegram account was logged in.')
  })

  it('fails loudly while the session file still grants access', () => {
    assert.throws(
      () => logoutSummary({ telegram: 'ended', local: 'failed', localError: 'EPERM' }, file),
      (e: Error) => e.message.includes(file) && e.message.includes('EPERM') && e.message.includes('still grants access'),
    )
  })
})
