// State contract of the plugin's mod: the login pane (hooks/login-pane.tsx), the dashboard pane
// (hooks/dashboard.tsx) with its Chats tab (hooks/chats-tab.tsx) and Settings tab (hooks/settings-pane.tsx), and the
// status band (hooks/status.tsx).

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
  muted?: true
  /** A public chat that search found and the person hasn't joined. */
  public?: true
  /** The chat has a profile photo, which /picture fetches. */
  photo?: true
  /** `at`: when it was sent, in ms (absent from a server before 0.6.0). */
  last?: { from?: string; text: string; when: string; at?: number }
}

/** A reaction under a message: its emoji (✦ for a custom one), how many chose it, and whether the person did. */
export type ReactionItem = { emoji: string; count: number; mine?: true }

/** One of the person's Telegram folders, as the server's /folders answers it. */
export type FolderItem = { id: number; title: string; emoji?: string }

/** One message of an open chat, as the server's /history answers it (src/telegram/browse.ts). */
export type MessageItem = {
  id: number
  from?: string
  /** The sender, whose profile the pane can show. */
  from_id?: number
  outgoing?: true
  time: string
  /** `Today`, `Yesterday`, `Mon 27 Oct`. */
  day: string
  text?: string
  media?: string
  service?: string
  /** A photo /picture can fetch a small copy of. */
  photo?: true
  reactions?: ReactionItem[]
}

/** A chat as a header names it. */
export type ChatHeader = Pick<ChatPreview, 'id' | 'title' | 'username' | 'type' | 'photo'>

/** A message search found, with its chat. */
export type FoundMessage = MessageItem & { chat: ChatHeader; when: string }

/** A kind of chat, the archive, or one of the person's folders by id. */
export type ChatFilter = 'all' | 'unread' | 'personal' | 'groups' | 'channels' | 'archive' | `folder:${number}`

/** The Chats tab: the list with its filter, and the search field with its results. */
export type ChatsView = {
  filter: ChatFilter
  items: ChatPreview[]
  /** The person's folders, once asked for; empty with none. */
  folders?: FolderItem[]
  /** The cursor of the next page; absent at the end. */
  next?: string
  isLoading?: boolean
  error?: string
  /** What the search field holds; it filters the list as it is typed. */
  query: string
  /** What Enter in the search field found across Telegram. */
  found?: { query: string; chats: ChatPreview[]; messages: FoundMessage[] }
  isSearching?: boolean
  searchError?: string
  /** Bumped to clear the search field. */
  field?: number
}

/** The chat open in the Chats tab, read in the pane and not by Claude. */
export type OpenChat = {
  chat: ChatHeader
  messages: MessageItem[]
  /** The id to load older messages before; absent at the chat's start. */
  older?: number
  isLoading?: boolean
  error?: string
  /** A message the search opened the chat at. */
  focus?: number
  /** Unread messages, as the list showed them; Mark read shows while there are any. */
  unread?: number
  isMarking?: boolean
  /** Saved Messages, asked for as `me` until its id is known. */
  isSaved?: true
  /** A chat Claude named (open_in_telegram_pane), asked for by this reference until its id is known. */
  ref?: string
  /** The message whose actions (Copy, Copy link, Reply, Reply with Claude) are open. */
  selected?: number
  /** What the composer holds, the message it replies to, and how the last send went. */
  draft?: string
  replyTo?: { id: number; from?: string; text: string }
  isSending?: boolean
  sendError?: string
  /** Bumped to draw the composer afresh: empty after a send, or holding a chosen suggestion. */
  composeField?: number
  /** A reaction being set; its failure, shown under the message. */
  reacting?: number
  reactError?: { id: number; text: string }
  /** 📎: the path being typed, then the file the server checked, waiting for the person to confirm it. */
  attach?: AttachView
}

/** A file to send from the pane: typed, checked by the server (/file), confirmed, sent. */
export type AttachView = {
  path: string
  file?: { path: string; name: string; size: number; kind: 'photo' | 'video' | 'file' }
  caption?: string
  isChecking?: boolean
  isSending?: boolean
  error?: string
  /** Bumped to draw the path field afresh. */
  field?: number
}

/** The suggested replies dialog: three variants a model wrote from the chat's recent messages. */
export type RepliesView = { chat: number; title: string; isLoading?: boolean; variants?: string[]; error?: string }

/** A person's profile, as the server's /profile answers it (src/telegram/details.ts). */
export type Profile = {
  id: number
  name: string
  username?: string
  bio?: string
  phone?: string
  mutual?: number
  seen?: string
  bot?: true
  contact?: true
  photo?: true
}

/** A group's or channel's details, as the server's /chat_info answers them (src/telegram/details.ts). */
export type ChatInfo = {
  id: number
  title: string
  type: 'group' | 'channel'
  username?: string
  link?: string
  description?: string
  members?: number
  online?: number
  admins?: string[]
  role: 'owner' | 'admin' | 'member'
  muted?: true
  forum?: true
  pinned?: { id: number; from?: string; text: string }
  photo?: true
}

/** A profile or a chat's details shown over the Chats tab, while it loads and once it has. */
export type DetailsView =
  | { kind: 'profile'; id: number; name?: string; profile?: Profile; isLoading?: boolean; error?: string }
  | { kind: 'chat'; chat: ChatHeader; info?: ChatInfo; isLoading?: boolean; error?: string }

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
  /** Which Telegram app id the plugin uses; the api_hash is never sent whole. */
  app?: { custom: boolean; api_id?: number; hash_end?: string; from_env?: string; pending?: true }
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
  /**
   * The Advanced section's own small form for the person's Telegram app id. What is typed stays in this
   * session's state until saved, and is cleared then; the server never sends an api_hash back.
   */
  app?: { isEditing?: boolean; id?: string; hash?: string; field?: number; isBusy?: boolean; error?: string; note?: string }
}

/** The dashboard pane: which tab shows, the chat whose actions are open, and what is running. */
export type DashboardPane = {
  tab: 'overview' | 'chats' | 'settings'
  /** The chat being marked as read. */
  marking?: number
  isRefreshing?: boolean
  /** Log out was pressed once and waits for its confirmation. */
  isConfirmingLogout?: boolean
  error?: string
}

/** Where the at-a-glance line shows: the band above the prompt, the status line, or nowhere. */
export type Glance = 'band' | 'line' | 'off'

/** Which new messages raise a note: none, mentions and personal chats, or any chat that isn't muted. */
export type NotifyMode = 'off' | 'mentions' | 'all'

/** The newest message a note was raised for; the band shows it with Open until it is read or dismissed. */
export type NewsItem = { chat: ChatHeader; from?: string; text: string; unread: number; more: number }

declare module 'claude-code' {
  interface PluginState {
    'unofficial-telegram-client': {
      login: Shaped<LoginView | null>
      settings: Shaped<SettingsPane | null>
      summary: Shaped<TelegramSummary | null>
      dashboard: Shaped<DashboardPane>
      chats: Shaped<ChatsView>
      chat: Shaped<OpenChat | null>
      details: Shaped<DetailsView | null>
      replies: Shaped<RepliesView | null>
      /** Bumped when a fetched picture arrives (hooks/pictures.ts keeps them), so the panes redraw. */
      pictures: number
      glance: Glance
      notify: NotifyMode
      news: Shaped<NewsItem | null>
    }
  }
}
