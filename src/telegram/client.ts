// Owns the single mtcute client of this server process: lazy start,
// authorization state, logout and the send rate limiter.

import { existsSync } from 'node:fs'

import { networkMiddlewares, tl } from '@mtcute/core'
import { TelegramClient } from '@mtcute/core/client.js'
import type { User } from '@mtcute/core'

import type { Config } from '../config.ts'
import { VERSION } from '../version.ts'
import { NodeCryptoProvider, NodePlatform, tcpTransport } from './platform.ts'
import { removeSession, SessionStorage } from './storage.ts'
import type { SessionRemoval } from './storage.ts'

export class NotLoggedInError extends Error {
  constructor() {
    super('Not logged in to Telegram. Call the `login` tool; the user logs in by scanning a QR code with Telegram on their phone.')
  }
}

/** The longest flood wait a request waits out before failing. */
export const FLOOD_WAIT_MS = 10_000

/** How long the account's own profile (getMe) is reused before asking Telegram again. */
const ME_TTL_MS = 5 * 60_000

export interface LogoutResult {
  /** The session on Telegram's side. `unreachable`: Telegram didn't confirm, so it may still be listed under Devices. */
  telegram: 'ended' | 'already_ended' | 'not_logged_in' | 'unreachable'
  telegramError?: string
  /** The session file on this computer. `failed`: neither deleted nor erased, see localError. */
  local: SessionRemoval | 'failed'
  localError?: string
}


export class TelegramService {
  readonly config: Config
  /** How long logout waits for Telegram before removing the local session anyway. */
  readonly logoutTimeoutMs: number
  #client: TelegramClient | null = null
  #connecting: TelegramClient | null = null
  #starting: Promise<TelegramClient> | null = null
  #loggingOut: Promise<LogoutResult> | null = null
  #sendTimes: number[] = []
  #me: { userId: number; user: User; at: number } | null = null
  /** The open client takes the account's update stream, for a QR login (see loginClient). */
  #updatesForLogin = false

  constructor(config: Config, { logoutTimeoutMs = 15_000 } = {}) {
    this.config = config
    this.logoutTimeoutMs = logoutTimeoutMs
  }

  /** Returns a connected client, creating it on first use. Does not require login. */
  async client(): Promise<TelegramClient> {
    // A request that arrives during logout waits for it, so it can't reopen the session file being removed.
    if (this.#loggingOut) await this.#loggingOut.catch(() => {})
    return this.#open()
  }

  #open(): Promise<TelegramClient> {
    if (this.#client) return Promise.resolve(this.#client)
    this.#starting ??= this.#create().catch((e: unknown) => {
      this.#starting = null
      throw e
    })
    return this.#starting
  }

  async #create(): Promise<TelegramClient> {
    const { config } = this
    const client = new TelegramClient({
      apiId: config.apiId,
      apiHash: config.apiHash,
      storage: new SessionStorage(config.sessionFile),
      crypto: new NodeCryptoProvider(),
      transport: tcpTransport,
      platform: new NodePlatform(config.logLevel),
      testMode: config.testServers,
      // We only answer requests; we never listen to the account's live update stream, except during a
      // QR login, and then the updates are dropped unread (`updates: false`: no update handling).
      disableUpdates: !this.#updatesForLogin,
      updates: false,
      initConnectionOptions: { appVersion: VERSION },
      // A flood wait of up to 10 s is waited out and the request sent once more; a longer one, or a
      // second one, is returned to Claude as an error (explainError) instead of holding the call.
      network: { middlewares: networkMiddlewares.basic({ floodWaiter: { maxWait: FLOOD_WAIT_MS, maxRetries: 1 } }) },
    })
    this.#connecting = client
    try {
      await client.connect()
    } finally {
      // close() clears #connecting when it destroys a client that was still connecting.
      if (this.#connecting !== client) throw new Error('The Telegram client was closed while connecting.')
      this.#connecting = null
    }
    this.#client = client
    return client
  }

  /**
   * A client for logging in. Telegram tells the app that its QR code was scanned through an update;
   * with the update stream off, the login only went through when the code expired, up to 30 s later.
   * So until someone is logged in, the client takes the stream. loginDone() turns it off again.
   */
  async loginClient(): Promise<TelegramClient> {
    const client = await this.client()
    if (this.#updatesForLogin || (await client.storage.self.fetch())) return client
    await this.close()
    this.#updatesForLogin = true
    return this.#open()
  }

  /**
   * After a login: the next request opens a client without the update stream. The login client
   * is closed a little later, so requests already running on it can finish.
   */
  loginDone(): void {
    if (!this.#updatesForLogin) return
    this.#updatesForLogin = false
    const client = this.#client
    this.#client = null
    this.#starting = null
    setTimeout(() => void client?.destroy().catch(() => {}), 10_000).unref()
  }

  /** False when no account can be logged in: no client is open and there is no session file. No network call. */
  hasSession(): boolean {
    return Boolean(this.#client || this.#starting) || existsSync(this.config.sessionFile)
  }

  /** Current account, or null when not logged in. Uses cached state, no network call. */
  async self(): Promise<{ userId: number } | null> {
    const client = await this.client()
    return client.storage.self.fetch()
  }

  /** Returns a client that is logged in, or throws a NotLoggedInError. */
  async authorized(): Promise<TelegramClient> {
    const client = await this.client()
    if (!(await client.storage.self.fetch())) throw new NotLoggedInError()
    return client
  }

  /** The logged-in account, asked of Telegram at most every 5 minutes (status and the pane ask often). */
  async me(): Promise<User> {
    const client = await this.authorized()
    const self = await client.storage.self.fetch()
    const cached = this.#me
    if (cached && cached.userId === self?.userId && Date.now() - cached.at < ME_TTL_MS) return cached.user
    const user = await client.getMe()
    this.#me = { userId: user.id, user, at: Date.now() }
    return user
  }

  /**
   * Logs out: ends the session on Telegram's side, then removes the local
   * session file. The local part runs even when Telegram can't be reached, so
   * after logout this computer has no access to the account; the result says
   * what happened on each side. Concurrent calls share one logout.
   */
  logout(): Promise<LogoutResult> {
    this.#loggingOut ??= this.#logout().finally(() => {
      this.#loggingOut = null
    })
    return this.#loggingOut
  }

  async #logout(): Promise<LogoutResult> {
    const remote = await this.#endRemoteSession()
    await this.close().catch((e: unknown) => console.error('logout: closing the client failed:', e))
    try {
      return { ...remote, local: await removeSession(this.config.sessionFile) }
    } catch (e) {
      return { ...remote, local: 'failed', localError: e instanceof Error ? e.message : String(e) }
    }
  }

  /** Never throws: whatever happens here, the local session is removed afterwards. */
  async #endRemoteSession(): Promise<Pick<LogoutResult, 'telegram' | 'telegramError'>> {
    if (!this.#client && !this.#starting && !existsSync(this.config.sessionFile)) return { telegram: 'not_logged_in' }
    let timer: NodeJS.Timeout | undefined
    const timeout = new Promise<never>((_, reject) => {
      const ms = this.logoutTimeoutMs
      timer = setTimeout(() => reject(new Error(`Telegram did not answer within ${ms / 1000} s.`)), ms)
    })
    try {
      return await Promise.race([
        (async () => {
          const client = await this.#open()
          if (!(await client.storage.self.fetch())) return { telegram: 'not_logged_in' as const }
          await client.logOut()
          return { telegram: 'ended' as const }
        })(),
        timeout,
      ])
    } catch (e) {
      // 401 errors (AUTH_KEY_UNREGISTERED, SESSION_REVOKED, ...) mean the session was already ended, e.g. from the phone.
      if (tl.RpcError.is(e) && e.code === 401) return { telegram: 'already_ended' }
      return { telegram: 'unreachable', telegramError: e instanceof Error ? e.message : String(e) }
    } finally {
      clearTimeout(timer)
    }
  }

  /** Throws when the account sent more messages in the last minute than the configured limit. */
  checkSendRate(count = 1): void {
    const now = Date.now()
    this.#sendTimes = this.#sendTimes.filter((t) => now - t < 60_000)
    const limit = this.config.sendsPerMinute
    if (count > limit) throw new Error(`At most ${limit} messages a minute (sends_per_minute): send fewer at once.`)
    if (this.#sendTimes.length + count > limit) {
      // The slot that frees first is the oldest send's, or the count's-th oldest for a batch.
      const freeAt = this.#sendTimes[this.#sendTimes.length + count - limit - 1]!
      const waitSec = Math.ceil((60_000 - (now - freeAt)) / 1000)
      throw new Error(`Send limit reached (${limit} a minute, sends_per_minute). Try again in ${waitSec} s.`)
    }
    for (let i = 0; i < count; i++) this.#sendTimes.push(now)
  }

  /** Disconnects and closes the session database, including a client that is still connecting. */
  async close(): Promise<void> {
    const clients = [this.#client, this.#connecting]
    this.#client = null
    this.#connecting = null
    this.#starting = null
    this.#updatesForLogin = false
    this.#me = null
    await Promise.all(clients.map((client) => client?.destroy()))
  }
}
