// State contract of the plugin's mod: the login pane (hooks/login-pane.tsx), the
// /telegram-settings pane (hooks/settings-pane.tsx) and the status band (hooks/status.tsx).

/** What the login pane shows: the plugin's login_pane tool result, plus whether a step is running. */
export type LoginView = {
  stage: 'qr' | 'phone' | 'code' | 'password' | 'done' | 'expired'
  qr?: { svg: string; rows: string[] }
  codeSentVia?: string
  passwordHint?: string
  error?: string
  account?: string
  isBusy?: boolean
}

/** The account and unread count, as the server's /summary answers them (src/telegram/summary.ts). */
export type TelegramSummary = {
  isLoggedIn: boolean
  /** `@username`, or the name where the account has none. */
  account?: string
  /** Unread messages in the 100 most recent chats of the main list that aren't muted. */
  unreadMessages?: number
  unreadChats?: number
  /** The last refresh failed; the counts are older. */
  isStale?: boolean
}

/** The settings the /telegram-settings pane edits, as the server's /settings answers them (src/tools/settings.ts). */
export type SettingsValues = {
  access_level: string
  allowed_chats: string[]
  download_dir: string
  sends_per_minute: number
  max_text_length: number
}

export type SettingsView = {
  settings_file: string
  values: SettingsValues
  access_levels: string[]
  limits: Record<'sends_per_minute' | 'max_text_length', { min: number; max: number; default: number }>
  /** Settings an environment variable sets, by the variable's name. */
  overridden: Partial<Record<keyof SettingsValues, string>>
}

/** The form as the person is editing it: text fields hold what they typed. */
export type SettingsDraft = {
  access_level: string
  allowed_chats: string[]
  download_dir: string
  sends_per_minute: string
  max_text_length: string
}

export type SettingsPane = {
  loaded: SettingsView | null
  draft: SettingsDraft | null
  isBusy?: boolean
  error?: string
  /** What the last save or logout did. */
  note?: string
}

/** Where the at-a-glance line shows: the band above the prompt, the status line, or nowhere. */
export type Glance = 'band' | 'line' | 'off'

declare module 'claude-code' {
  interface PluginState {
    'unofficial-telegram-client': {
      login: Shaped<LoginView | null>
      settings: Shaped<SettingsPane | null>
      summary: Shaped<TelegramSummary | null>
      glance: Glance
    }
  }
}
