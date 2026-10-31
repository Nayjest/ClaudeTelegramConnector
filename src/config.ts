// Runtime configuration.
//
// Settings live in `settings.json` in the plugin's data folder (all optional;
// defaults apply without the file). They are deliberately not passed through
// `${user_config.*}` in the server config: Claude Desktop drops plugin MCP
// servers that reference user configuration, so the server must start with
// none. TG_* environment variables override the file (development, tests).

import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

import { decryptAppId } from './app-id.ts'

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
  settingsFile: string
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

/** Keys accepted in settings.json, with the environment variable that overrides each. */
export const SETTINGS = {
  access_level: 'TG_ACCESS_LEVEL',
  allowed_chats: 'TG_ALLOWED_CHATS',
  download_dir: 'TG_DOWNLOAD_DIR',
  sends_per_minute: 'TG_SENDS_PER_MINUTE',
  api_id: 'TG_API_ID',
  api_hash: 'TG_API_HASH',
  use_test_servers: 'TG_TEST_SERVERS',
  max_text_length: 'TG_MAX_TEXT_LENGTH',
  log_level: 'TG_LOG_LEVEL',
} as const

function readSettingsFile(file: string): Record<string, unknown> {
  let text: string
  try {
    text = readFileSync(file, 'utf8')
  } catch {
    return {}
  }
  try {
    const parsed: unknown = JSON.parse(text)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, unknown>
  } catch {
    // Reported below.
  }
  throw new ConfigError(`${file} is not a valid JSON object. Fix or delete it to use the defaults.`)
}

function parseBoolean(value: string): boolean {
  return ['1', 'true', 'yes', 'on'].includes(value.toLowerCase())
}

function parseIntOr(value: string, fallback: number, min: number, max: number): number {
  const n = Number.parseInt(value, 10)
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback
}

export function loadConfig(): Config {
  // One fixed folder for every surface, so one login and one settings.json serve the CLI, the desktop
  // Code tab, Cowork and Desktop's plugin bridge alike. (CLAUDE_PLUGIN_DATA differs per surface, and
  // Desktop's bridge doesn't set it at all.) TG_DATA_DIR overrides it for development and tests.
  const dataDir = env('TG_DATA_DIR') || join(homedir(), '.unofficial-telegram-client')
  const settingsFile = join(dataDir, 'settings.json')
  const file = readSettingsFile(settingsFile)
  const setting = (key: keyof typeof SETTINGS): string => {
    const fromEnv = env(SETTINGS[key])
    if (fromEnv) return fromEnv
    const value = file[key]
    if (Array.isArray(value)) return value.join(',')
    return value === undefined || value === null ? '' : String(value).trim()
  }

  const customId = setting('api_id')
  const customHash = setting('api_hash')
  if ((customId === '') !== (customHash === '')) {
    throw new ConfigError(`Set both api_id and api_hash in ${settingsFile}, or leave both out to use the built-in app id.`)
  }

  // The built-in app id (see app-id.ts) unless the user configured their own.
  const usingPublicApiId = customId === ''
  const builtIn = decryptAppId()
  const apiId = usingPublicApiId ? (builtIn?.apiId ?? 0) : Number.parseInt(customId, 10)
  const apiHash = usingPublicApiId ? (builtIn?.apiHash ?? '') : customHash
  if (!Number.isInteger(apiId) || apiId <= 0 || !/^[0-9a-f]{32}$/i.test(apiHash)) {
    throw new ConfigError(
      usingPublicApiId
        ? `This build has no built-in Telegram app id. Get your own at https://my.telegram.org (API development tools) and set api_id and api_hash in ${settingsFile}.`
        : 'api_id must be a positive number and api_hash a 32-character hex string, as shown at https://my.telegram.org.',
    )
  }

  const rawLevel = setting('access_level') || 'full'
  if (!ACCESS_LEVELS.includes(rawLevel as AccessLevel)) {
    throw new ConfigError(`access_level must be one of: ${ACCESS_LEVELS.join(', ')}.`)
  }

  const testServers = parseBoolean(setting('use_test_servers'))

  return {
    apiId,
    apiHash,
    usingPublicApiId,
    accessLevel: rawLevel as AccessLevel,
    allowedChats: setting('allowed_chats')
      .split(/[\s,]+/)
      .map((s) => s.trim())
      .filter(Boolean),
    testServers,
    dataDir,
    settingsFile,
    // Test-server sessions are kept apart so switching modes never mixes accounts.
    sessionFile: join(dataDir, testServers ? 'session-test.sqlite' : 'session.sqlite'),
    downloadDir: setting('download_dir') || join(homedir(), 'Downloads', 'Telegram (Claude)'),
    maxTextLength: parseIntOr(setting('max_text_length'), 2000, 100, 100_000),
    sendsPerMinute: parseIntOr(setting('sends_per_minute'), 20, 1, 120),
    logLevel: parseIntOr(setting('log_level'), 1, 0, 5),
  }
}

export function tierAllows(level: AccessLevel, tier: AccessLevel): boolean {
  return ACCESS_LEVELS.indexOf(level) >= ACCESS_LEVELS.indexOf(tier)
}
