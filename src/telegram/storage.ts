// Session storage on Node's built-in `node:sqlite`, so no native module is needed.
//
// The database holds the Telegram authorization key, which grants full access
// to the account. The file is created with owner-only permissions (0600) on
// POSIX systems; on Windows it inherits the user-profile ACL of the data dir.

import { chmodSync, closeSync, existsSync, mkdirSync, openSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { SQLInputValue } from 'node:sqlite'

import { BaseSqliteStorage, BaseSqliteStorageDriver } from '@mtcute/core'
import type { ISqliteDatabase, ISqliteStatement } from '@mtcute/core'

class NodeSqliteDriver extends BaseSqliteStorageDriver {
  readonly filename: string

  constructor(filename: string) {
    super()
    this.filename = filename
  }

  _createDatabase(): ISqliteDatabase {
    ensurePrivateFile(this.filename)
    const db = new DatabaseSync(this.filename)
    db.exec('PRAGMA journal_mode = WAL')
    // Overwrite deleted rows with zeros, so an erased authorization key doesn't linger in free pages.
    db.exec('PRAGMA secure_delete = ON')

    return {
      prepare: <P extends unknown[]>(sql: string): ISqliteStatement<P> => {
        const stmt = db.prepare(sql)
        return {
          run: (...params: P) => {
            stmt.run(...(params as unknown as SQLInputValue[]))
          },
          get: (...params: P) => stmt.get(...(params as unknown as SQLInputValue[])),
          all: (...params: P) => stmt.all(...(params as unknown as SQLInputValue[])),
        }
      },
      exec: (sql: string) => db.exec(sql),
      close: () => db.close(),
      transaction: <F extends (...args: any[]) => any>(fn: F): F =>
        ((...args: Parameters<F>) => {
          db.exec('BEGIN')
          try {
            const result = fn(...args)
            db.exec('COMMIT')
            return result
          } catch (e) {
            db.exec('ROLLBACK')
            throw e
          }
        }) as F,
    }
  }
}

function ensurePrivateFile(filename: string): void {
  mkdirSync(dirname(filename), { recursive: true, mode: 0o700 })
  if (!existsSync(filename)) {
    closeSync(openSync(filename, 'a', 0o600))
  }
  if (process.platform !== 'win32') {
    chmodSync(filename, 0o600)
  }
}

export class SessionStorage extends BaseSqliteStorage {
  constructor(filename: string) {
    super(new NodeSqliteDriver(filename))
  }
}

const SIDE_FILES = ['', '-wal', '-shm', '-journal']

export type SessionRemoval = 'deleted' | 'erased' | 'absent'

/**
 * Removes the session database and its WAL side files. Another process that
 * shares the data folder (a second Claude app or window) can still have the
 * database open, and Windows doesn't delete a file that is in use. Then every
 * row is erased instead, so either way no authorization key stays on disk.
 * Throws only when the file can be neither deleted nor erased.
 */
export async function removeSession(filename: string): Promise<SessionRemoval> {
  if (!SIDE_FILES.some((suffix) => existsSync(filename + suffix))) return 'absent'
  try {
    for (const suffix of SIDE_FILES) {
      // maxRetries (which needs recursive) rides out a handle that is still closing on Windows.
      await rm(filename + suffix, { force: true, recursive: true, maxRetries: 4, retryDelay: 100 })
    }
    return 'deleted'
  } catch (e) {
    if (!existsSync(filename)) throw e
    eraseDatabase(filename)
    return 'erased'
  }
}

/** Deletes every row except the schema version, then folds the WAL back into the zeroed database file. */
function eraseDatabase(filename: string): void {
  const db = new DatabaseSync(filename)
  try {
    db.exec('PRAGMA busy_timeout = 5000')
    db.exec('PRAGMA secure_delete = ON')
    const tables = db
      .prepare("select name from sqlite_master where type = 'table' and name not like 'sqlite_%' and name != 'mtcute_migrations'")
      .all() as { name: string }[]
    db.exec('BEGIN IMMEDIATE')
    for (const { name } of tables) db.exec(`delete from "${name.replaceAll('"', '""')}"`)
    db.exec('COMMIT')
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)')
  } finally {
    db.close()
  }
}
