// Owns the single mtcute client of this server process: lazy start,
// authorization state, logout and the send rate limiter.

import { TelegramClient } from '@mtcute/core/client.js'
import type { User } from '@mtcute/core'

import type { Config } from '../config.ts'
import { VERSION } from '../version.ts'
import { NodeCryptoProvider, NodePlatform, tcpTransport } from './platform.ts'
import { deleteSessionFiles, SessionStorage } from './storage.ts'

export class NotLoggedInError extends Error {
  constructor() {
    super('Not logged in to Telegram. Call the `login` tool; the user logs in by scanning a QR code with Telegram on their phone.')
  }
}

export class TelegramService {
  readonly config: Config
  #client: TelegramClient | null = null
  #starting: Promise<TelegramClient> | null = null
  #sendTimes: number[] = []

  constructor(config: Config) {
    this.config = config
  }

  /** Returns a connected client, creating it on first use. Does not require login. */
  async client(): Promise<TelegramClient> {
    if (this.#client) return this.#client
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
      // We only answer requests; we never listen to the account's live update stream.
      disableUpdates: true,
      initConnectionOptions: { appVersion: VERSION },
    })
    await client.connect()
    this.#client = client
    return client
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

  async me(): Promise<User> {
    return (await this.authorized()).getMe()
  }

  /** Logs out on Telegram's side (ends the session) and deletes the local session file. */
  async logout(): Promise<void> {
    const client = await this.client()
    try {
      if (await client.storage.self.fetch()) await client.logOut()
    } finally {
      await this.close()
      deleteSessionFiles(this.config.sessionFile)
    }
  }

  /** Throws when the account sent more messages in the last minute than the configured limit. */
  checkSendRate(count = 1): void {
    const now = Date.now()
    this.#sendTimes = this.#sendTimes.filter((t) => now - t < 60_000)
    if (this.#sendTimes.length + count > this.config.sendsPerMinute) {
      const waitSec = Math.ceil((60_000 - (now - this.#sendTimes[0]!)) / 1000)
      throw new Error(
        `Send limit reached (${this.config.sendsPerMinute} per minute, set by sends_per_minute). Try again in ${waitSec}s. The limit protects the account from Telegram's anti-spam restrictions.`,
      )
    }
    for (let i = 0; i < count; i++) this.#sendTimes.push(now)
  }

  async close(): Promise<void> {
    const client = this.#client
    this.#client = null
    this.#starting = null
    await client?.destroy()
  }
}
