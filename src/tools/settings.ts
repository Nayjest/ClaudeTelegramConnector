// The /telegram-settings pane's settings: read and saved over the pane channel only.
//
// There is no MCP tool for this on purpose: a tool that writes settings.json
// would let Claude raise its own access level wherever no mod stands in front
// of the tools (Cowork, the Desktop chat, other MCP clients). The channel is
// reached only with the token in this user's data folder.
//
// Validation is config.ts's (checkSettingsChange, then the same load as at
// startup). A saved file applies at once to the running server: the access
// level (tools are added or removed, and the app told the list changed), the
// allowed chats, the download folder, the send limit and the text length. The
// app id (api_id and api_hash, from the Advanced section), test servers and log
// level apply after a restart. The api_hash is never sent back whole.

import { ACCESS_LEVELS, appIdView, checkSettingsChange, LIMITS, LIVE_FIELDS, overriddenSettings, saveSettings } from '../config.ts'
import type { Config } from '../config.ts'
import { applyAccessLevel } from './registry.ts'
import type { ToolContext } from './registry.ts'

/** What the pane draws: the running values of the settings it edits, and what limits each. */
export function settingsView(ctx: ToolContext) {
  const c = ctx.config
  return {
    settings_file: c.settingsFile,
    values: {
      access_level: c.accessLevel,
      allowed_chats: c.allowedChats,
      download_dir: c.downloadDir,
      sends_per_minute: c.sendsPerMinute,
      max_text_length: c.maxTextLength,
    },
    access_levels: ACCESS_LEVELS,
    limits: { sends_per_minute: LIMITS.sends_per_minute, max_text_length: LIMITS.max_text_length },
    /** Settings an environment variable sets, by the variable's name: the pane doesn't offer them. */
    overridden: overriddenSettings(),
    /** Which Telegram app id: the built-in one or the person's own (its api_hash never whole). */
    app: appIdView(c),
  }
}

/** Checks and saves a change from the pane, then applies it to the running server. */
export function saveSettingsChange(ctx: ToolContext, change: unknown) {
  const { config, restartNeeded } = saveSettings(ctx.config, checkSettingsChange(change))
  const levelChanged = config.accessLevel !== ctx.config.accessLevel
  // The same object the Telegram service holds, so the send limit applies there too.
  Object.assign(ctx.config, Object.fromEntries(LIVE_FIELDS.map((field) => [field, config[field]])) as Partial<Config>)
  const tools = levelChanged ? applyAccessLevel(ctx) : { added: [], removed: [] }
  return {
    ...settingsView(ctx),
    saved: true,
    tools_added: tools.added.length ? tools.added : undefined,
    tools_removed: tools.removed.length ? tools.removed : undefined,
    restart_needed: restartNeeded.length ? restartNeeded : undefined,
  }
}
