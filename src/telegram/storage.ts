// Session storage on Node's built-in `node:sqlite`, so no native module is needed.
//
// The database holds the Telegram authorization key, which grants full access
// to the account. The file is created with owner-only permissions (0600) on
// POSIX systems; on Windows it inherits the user-profile ACL of the data dir.

import { chmodSync, closeSync, existsSync, mkdirSync, openSync, rmSync } from 'node:fs'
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

/** Removes the session database and its WAL side files. */
export function deleteSessionFiles(filename: string): void {
  for (const suffix of ['', '-wal', '-shm', '-journal']) {
    rmSync(filename + suffix, { force: true })
  }
}
