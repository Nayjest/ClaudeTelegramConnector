// Runtime configuration.
//
// Settings live in `settings.json` in the plugin's data folder (all optional;
// defaults apply without the file). They are deliberately not passed through
// `${user_config.*}` in the server config: Claude Desktop drops plugin MCP
// servers that reference user configuration, so the server must start with
// none. TG_* environment variables override the file (development, tests).

import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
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

/** The numeric settings: their range and default. A value out of range in the file is clamped to it. */
export const LIMITS = {
  sends_per_minute: { min: 1, max: 120, default: 20 },
  max_text_length: { min: 100, max: 100_000, default: 2000 },
  log_level: { min: 0, max: 5, default: 1 },
} as const

function parseIntOr(value: string, key: keyof typeof LIMITS): number {
  const { min, max, default: fallback } = LIMITS[key]
  const n = Number.parseInt(value, 10)
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback
}

export function loadConfig(): Config {
  // One fixed folder for every surface, so one login and one settings.json serve the CLI, the desktop
  // Code tab, Cowork and Desktop's plugin bridge alike. (CLAUDE_PLUGIN_DATA differs per surface, and
  // Desktop's bridge doesn't set it at all.) TG_DATA_DIR overrides it for development and tests.
  const dataDir = env('TG_DATA_DIR') || join(homedir(), '.unofficial-telegram-client')
  const settingsFile = join(dataDir, 'settings.json')
  return buildConfig(readSettingsFile(settingsFile), dataDir, settingsFile)
}

/** The configuration from the settings file's contents, the environment overriding it. Throws a ConfigError. */
function buildConfig(file: Record<string, unknown>, dataDir: string, settingsFile: string): Config {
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
    maxTextLength: parseIntOr(setting('max_text_length'), 'max_text_length'),
    sendsPerMinute: parseIntOr(setting('sends_per_minute'), 'sends_per_minute'),
    logLevel: parseIntOr(setting('log_level'), 'log_level'),
  }
}

export function tierAllows(level: AccessLevel, tier: AccessLevel): boolean {
  return ACCESS_LEVELS.indexOf(level) >= ACCESS_LEVELS.indexOf(tier)
}

/** The settings the /telegram-settings pane edits. The rest (app id, test servers, log level) stay in the file. */
export const EDITABLE = ['access_level', 'allowed_chats', 'download_dir', 'sends_per_minute', 'max_text_length'] as const
export type EditableKey = (typeof EDITABLE)[number]
/**
 * Your own Telegram app id, set from the Settings tab's Advanced section. Not live: the client is made
 * with it at startup, so a change applies from the next session. Both or neither: null for both is the
 * built-in app. The api_hash is written to settings.json only, and never shown back whole.
 */
export const APP_KEYS = ['api_id', 'api_hash'] as const
export type AppKey = (typeof APP_KEYS)[number]
export type SettingsChange = Partial<Record<EditableKey | AppKey, unknown>>

/** What the Settings tab shows of the app id: which one, and at most the api_hash's last 4 characters. */
export function appIdView(running: Config): { custom: boolean; api_id?: number; hash_end?: string; from_env?: string; pending?: true } {
  const fromEnv = env(SETTINGS.api_id) ? SETTINGS.api_id : env(SETTINGS.api_hash) ? SETTINGS.api_hash : undefined
  if (fromEnv) return { custom: true, api_id: running.apiId, hash_end: running.apiHash.slice(-4), from_env: fromEnv }
  const file = readSettingsFile(running.settingsFile)
  const id = typeof file.api_id === 'number' || typeof file.api_id === 'string' ? Number(file.api_id) : undefined
  const hash = typeof file.api_hash === 'string' ? file.api_hash : undefined
  const custom = Boolean(id && hash)
  // The file and the running server differ until a new session starts.
  const pending = custom ? id !== running.apiId || hash !== running.apiHash : !running.usingPublicApiId
  const view: ReturnType<typeof appIdView> = custom ? { custom, api_id: id, hash_end: hash!.slice(-4) } : { custom }
  if (pending) view.pending = true
  return view
}

/** The fields of a running server's Config that a saved settings.json changes at once. */
export const LIVE_FIELDS = ['accessLevel', 'allowedChats', 'downloadDir', 'sendsPerMinute', 'maxTextLength'] as const

/** The fields that only a restart changes, by their name in settings.json. */
const RESTART_FIELDS = { apiId: 'api_id', apiHash: 'api_hash', testServers: 'use_test_servers', logLevel: 'log_level' } as const

/** Editable settings that an environment variable overrides, so the file's value has no effect. */
export function overriddenSettings(): Partial<Record<EditableKey, string>> {
  const out: Partial<Record<EditableKey, string>> = {}
  for (const key of EDITABLE) if (env(SETTINGS[key])) out[key] = SETTINGS[key]
  return out
}

/**
 * Checks a change to settings.json from the /telegram-settings pane: known keys, the right types, numbers in
 * range. A null value removes the key, so its default applies. Returns the change as it will be written.
 */
export function checkSettingsChange(change: unknown): SettingsChange {
  if (!change || typeof change !== 'object' || Array.isArray(change)) throw new ConfigError('Expected an object of settings.')
  const out: SettingsChange = {}
  const fromEnv = overriddenSettings()
  for (const [key, value] of Object.entries(change)) {
    if ((APP_KEYS as readonly string[]).includes(key)) {
      // The values never go into an error message: the api_hash is a credential.
      if (env(SETTINGS[key as AppKey])) throw new ConfigError(`${key} is set by the ${SETTINGS[key as AppKey]} environment variable, so the file's value would have no effect.`)
      if (value === null) out[key as AppKey] = null
      else if (key === 'api_id') {
        const n = typeof value === 'number' ? value : typeof value === 'string' && /^\s*\d{1,10}\s*$/.test(value) ? Number(value) : Number.NaN
        if (!Number.isInteger(n) || n <= 0 || n >= 2 ** 31) throw new ConfigError('api_id must be the number shown at my.telegram.org.')
        out.api_id = n
      } else {
        if (typeof value !== 'string' || !/^[0-9a-f]{32}$/i.test(value.trim())) throw new ConfigError('api_hash must be the 32-character code shown at my.telegram.org.')
        out.api_hash = value.trim().toLowerCase()
      }
      continue
    }
    if (!(EDITABLE as readonly string[]).includes(key)) throw new ConfigError(`${key} can't be changed here.`)
    const k = key as EditableKey
    if (fromEnv[k]) throw new ConfigError(`${k} is set by the ${fromEnv[k]} environment variable, so the file's value would have no effect.`)
    if (value === null) {
      out[k] = null
    } else if (k === 'access_level') {
      if (!ACCESS_LEVELS.includes(value as AccessLevel)) throw new ConfigError(`access_level must be one of: ${ACCESS_LEVELS.join(', ')}.`)
      out[k] = value
    } else if (k === 'allowed_chats') {
      const list: unknown = typeof value === 'string' ? value.split(/[\s,]+/) : value
      if (!Array.isArray(list) || list.length > 500 || list.some((c) => typeof c !== 'string' || c.length > 256)) {
        throw new ConfigError('allowed_chats must be a list of up to 500 chats (@username, t.me link or numeric id).')
      }
      out[k] = [...new Set((list as string[]).map((c) => c.trim()).filter(Boolean))]
    } else if (k === 'download_dir') {
      if (typeof value !== 'string' || value.length > 1024) throw new ConfigError('download_dir must be a folder path.')
      out[k] = value.trim() || null
    } else {
      const { min, max } = LIMITS[k]
      const n = typeof value === 'number' ? value : typeof value === 'string' && /^\s*\d+\s*$/.test(value) ? Number(value) : Number.NaN
      if (!Number.isInteger(n) || n < min || n > max) throw new ConfigError(`${k} must be a whole number from ${min} to ${max}.`)
      out[k] = n
    }
  }
  return out
}

export interface SavedSettings {
  /** The configuration settings.json now gives, read as loadConfig reads it. */
  config: Config
  /** Settings whose value in the file differs from the running server's and applies only after a restart. */
  restartNeeded: string[]
}

/**
 * Writes a checked change into settings.json, keeping every other key the file holds. The merged
 * file must load as loadConfig would load it, or nothing is written (the ConfigError says why).
 */
export function saveSettings(running: Config, change: SettingsChange): SavedSettings {
  const file = readSettingsFile(running.settingsFile)
  for (const [key, value] of Object.entries(change)) {
    if (value === null) delete file[key]
    else file[key] = value
  }
  const config = buildConfig(file, running.dataDir, running.settingsFile)
  mkdirSync(running.dataDir, { recursive: true, mode: 0o700 })
  // Written whole, then renamed over the old file, so a reader never sees half of it.
  const tmp = `${running.settingsFile}.${process.pid}.tmp`
  writeFileSync(tmp, `${JSON.stringify(file, null, 2)}\n`, { mode: 0o600 })
  renameSync(tmp, running.settingsFile)
  const restartNeeded = Object.entries(RESTART_FIELDS)
    .filter(([field]) => config[field as keyof typeof RESTART_FIELDS] !== running[field as keyof typeof RESTART_FIELDS])
    .map(([, name]) => name)
  return { config, restartNeeded }
}
