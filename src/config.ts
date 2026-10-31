// Runtime configuration, read from environment variables that the plugin
// manifest fills from the user's plugin settings (`userConfig`).

import { homedir } from 'node:os'
import { join } from 'node:path'

/**
 * Public application identifiers of this connector, registered at
 * https://my.telegram.org. They identify the *app* to Telegram, the same way
 * the official open-source Telegram clients ship theirs in source code. They
 * are not user credentials and grant no access to any account: every user
 * still logs in to their own account with their phone and login code.
 *
 * Users can override them with their own `api_id`/`api_hash` in the plugin
 * settings.
 */
export const public_api_id = 0
export const public_api_hash = ''

export const ACCESS_LEVELS = ['read-only', 'read-write', 'full'] as const
export type AccessLevel = (typeof ACCESS_LEVELS)[number]

export interface Config {
  apiId: number
  apiHash: string
  usingPublicApiId: boolean
  accessLevel: AccessLevel
  /** Chats that write tools may act on; empty means any chat. */
  allowedChats: string[]
  testServers: boolean
  dataDir: string
  sessionFile: string
  downloadDir: string
  maxTextLength: number
  sendsPerMinute: number
  logLevel: number
}

export class ConfigError extends Error {}

function env(name: string): string {
  const value = process.env[name]?.trim() ?? ''
  // An option the user never set can arrive as a literal placeholder.
  return value.startsWith('${') ? '' : value
}

function parseBoolean(value: string): boolean {
  return ['1', 'true', 'yes', 'on'].includes(value.toLowerCase())
}

function parseIntOr(value: string, fallback: number, min: number, max: number): number {
  const n = Number.parseInt(value, 10)
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback
}

export function loadConfig(): Config {
  const customId = env('TG_API_ID')
  const customHash = env('TG_API_HASH')
  if ((customId === '') !== (customHash === '')) {
    throw new ConfigError('Set both api_id and api_hash in the plugin settings, or leave both empty to use the built-in app id.')
  }

  const usingPublicApiId = customId === ''
  const apiId = usingPublicApiId ? public_api_id : Number.parseInt(customId, 10)
  const apiHash = usingPublicApiId ? public_api_hash : customHash
  if (!Number.isInteger(apiId) || apiId <= 0 || !/^[0-9a-f]{32}$/i.test(apiHash)) {
    throw new ConfigError(
      usingPublicApiId
        ? 'This build has no built-in Telegram app id. Get your own at https://my.telegram.org (API development tools) and set api_id and api_hash in the plugin settings.'
        : 'api_id must be a positive number and api_hash a 32-character hex string, as shown at https://my.telegram.org.',
    )
  }

  const rawLevel = env('TG_ACCESS_LEVEL') || 'read-only'
  if (!ACCESS_LEVELS.includes(rawLevel as AccessLevel)) {
    throw new ConfigError(`access_level must be one of: ${ACCESS_LEVELS.join(', ')}.`)
  }

  const testServers = parseBoolean(env('TG_TEST_SERVERS'))
  const dataDir = env('TG_DATA_DIR') || env('CLAUDE_PLUGIN_DATA') || join(homedir(), '.unofficial-telegram-client')

  return {
    apiId,
    apiHash,
    usingPublicApiId,
    accessLevel: rawLevel as AccessLevel,
    allowedChats: env('TG_ALLOWED_CHATS')
      .split(/[\s,]+/)
      .map((s) => s.trim())
      .filter(Boolean),
    testServers,
    dataDir,
    // Test-server sessions are kept apart so switching modes never mixes accounts.
    sessionFile: join(dataDir, testServers ? 'session-test.sqlite' : 'session.sqlite'),
    downloadDir: env('TG_DOWNLOAD_DIR') || join(homedir(), 'Downloads', 'Telegram (Claude)'),
    maxTextLength: parseIntOr(env('TG_MAX_TEXT_LENGTH'), 2000, 100, 100_000),
    sendsPerMinute: parseIntOr(env('TG_SENDS_PER_MINUTE'), 20, 1, 120),
    logLevel: parseIntOr(env('TG_LOG_LEVEL'), 1, 0, 5),
  }
}

export function tierAllows(level: AccessLevel, tier: AccessLevel): boolean {
  return ACCESS_LEVELS.indexOf(level) >= ACCESS_LEVELS.indexOf(tier)
}
