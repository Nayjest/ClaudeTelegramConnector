// State contract of the plugin's mod: the login pane (hooks/login-pane.tsx), the dashboard pane
// (hooks/dashboard.tsx) with its Settings tab (hooks/settings-pane.tsx), and the status band (hooks/status.tsx).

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

/** One unread chat the dashboard lists, as the server's /dashboard answers it (src/telegram/dashboard.ts). */
export type ChatPreview = {
  id: number
  title: string
  username?: string
  type: 'user' | 'bot' | 'group' | 'channel'
  unread: number
  mentions?: number
  pinned?: true
  /** Marked unread by hand, with no unread messages. */
  marked?: true
  last?: { from?: string; text: string; when: string }
}

/** The account, unread counts and unread chats, as the server's /dashboard answers them (src/telegram/summary.ts). */
export type TelegramSummary = {
  isLoggedIn: boolean
  /** `@username`, or the name where the account has none. */
  account?: string
  /** Unread messages in the 100 most recent chats of the main list that aren't muted. */
  unreadMessages?: number
  unreadChats?: number
  unreadMentions?: number
  /** The first unread chats in the chat list's order. */
  chats?: ChatPreview[]
  /** When Telegram was last asked, ISO time. */
  checkedAt?: string
  /** The last refresh failed; the counts are older. */
  isStale?: boolean
}

/** The settings the Settings tab edits, as the server's /settings answers them (src/tools/settings.ts). */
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
  /** What the last save did. */
  note?: string
  /** What the allowed-chats field holds, and why it was refused. */
  chatInput?: string
  chatError?: string
  /** Bumped to clear the allowed-chats field once its chat is added. */
  chatField?: number
  /** The download folder is being changed. */
  isEditingFolder?: boolean
}

/** The dashboard pane: which tab shows, the chat whose actions are open, and what is running. */
export type DashboardPane = {
  tab: 'overview' | 'settings'
  selected?: number
  /** The chat being marked as read. */
  marking?: number
  isRefreshing?: boolean
  /** Log out was pressed once and waits for its confirmation. */
  isConfirmingLogout?: boolean
  error?: string
}

/** Where the at-a-glance line shows: the band above the prompt, the status line, or nowhere. */
export type Glance = 'band' | 'line' | 'off'

declare module 'claude-code' {
  interface PluginState {
    'unofficial-telegram-client': {
      login: Shaped<LoginView | null>
      settings: Shaped<SettingsPane | null>
      summary: Shaped<TelegramSummary | null>
      dashboard: Shaped<DashboardPane>
      glance: Glance
    }
  }
}
