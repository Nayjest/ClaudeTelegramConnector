# Changelog

## 0.6.0

- README rewritten: shorter, with install steps that work before the directory listing (the old `/plugin install … --marketplace` form doesn't exist).
- Fixed: a send, file or reaction that failed after you opened another chat showed its error in that chat; a failed send now says so in a toast naming the chat it was for.
- Fixed: `open_in_telegram_pane` told Claude the chat was open when it couldn't be opened; Claude now reads why.
- Fixed: after logging in to another account, the pane could show the last account's profiles (for up to two minutes) and message photos.
- **New-message notes**: when someone writes to you or mentions you, a note shows in the window and the band shows the chat with **Open**. Settings → New messages: Mentions & personal (default), All, or Off. It uses the existing once-a-minute count, and Claude never sees the messages.
- **Send a file** from the pane: 📎 beside the composer takes a file's path, shows its name and size, and sends it with an optional caption when you press Send file. Same rules as Claude's `send_file`, up to 50 MB.
- **Reactions** in the pane: each message shows its reactions with counts, yours highlighted. Press one to react, or yours to take it off; ⋯ offers 👍 ❤️ 😂 😮 😢 🔥 👏. Same rules as Claude's `react`.
- **Folders** in the Chats tab: your Telegram folders and the archive as filters, or a picker when there are many.
- Fixed: Claude's `send_file` failed with "Unsupported file ID version" for every path; local files now upload.

## 0.5.0

- **Send from the pane**: a composer in an open chat sends what you type, as you, with Reply from a message's ⋯. It's held to the same rules as Claude's sends: read-write access, allowed chats, the send limit, 4096 characters. **✨** suggests three replies in the chat's language and tone (Claude Haiku, from the last 15 messages, not added to the conversation); one you choose goes into the composer, and nothing is sent until you press Send.
- **Profiles** in the dashboard: press a sender's name in a chat to see their photo, @username, bio, phone (where shared), groups in common and last seen, with Open chat and Ask Claude.
- **Group and channel info**: ⓘ in a chat shows its description, link, members and online, admins where visible, your role and mute state, and the pinned message.
- **Copy** from the pane: ⋯ on a message offers Copy, Copy link and Reply with Claude, since the pane's text can't be selected.
- **`open_in_telegram_pane`**: ask Claude to show you a chat, and it opens in the Telegram pane. Claude reads only that it opened, nothing of the chat.
- **Your own Telegram app id** in Settings → Advanced: api_id and api_hash, set together, applied from the next session. The api_hash is never shown again (only its last 4 characters) and never reaches Claude.
- The pane's title has a paper-plane mark: ✈ Telegram.

## 0.4.0

- **Chats tab** in the dashboard: browse all your chats, filtered by All, Unread, Personal, Groups or Channels, and read one in the pane, its messages by day with photos and Load older. Reading costs no tokens, since Claude doesn't see the pane, and marks nothing as read.
- **Search** in the dashboard is a real search field: it filters the chats as you type, and Enter searches Telegram for chats by name and messages across chats. Results open in the pane; **Ask Claude to search** hands the words to Claude instead.
- **Chat photos** as avatars, with a mark for groups, channels and bots, and muted chats greyed. Photos are fetched only for the chats listed, two at a time, shrunk to a few KB and kept in memory.
- The Overview keeps asking Claude (Catch up on all, Ask about Telegram…) apart from navigation (All chats, Saved Messages, the unread chats, which open in the pane). A chat's own buttons sit under **Ask Claude** in the chat.
- A button whose work fails says why in a toast.

## 0.3.0

### Added

- `.claude-plugin/marketplace.json`: install straight from this repository with `/plugin install unofficial-telegram-client --marketplace Nayjest/ClaudeTelegramConnector`.
- **Dashboard** in Claude Code (`/telegram-dashboard`, or **☰ Open** on the band): your account and access level; unread, chat and mention counts; Catch up on all, Search and Saved Messages; and the first eight unread chats with their last message. Press a chat for Catch up, Draft reply or Mark read. Buttons name a chat to Claude by @username or id, never by its title. A button that asks Claude confirms it ("Asked Claude.") and ignores a repeat press within 15 s, so one question isn't queued several times.
- **Settings tab** (`/telegram-settings`): access level, allowed chats, limits, download folder and where the at-a-glance line shows. Each field is checked as you type, and a Save bar above the form, shown once something changed, applies it at once, with no new session; a changed access level adds or removes Claude's tools. Claude has no tool that changes settings.
- **At a glance**: a band above the prompt reads "Telegram · @you · 12 unread in 3 chats", with a mentions badge, Catch up, **☰ Open** (dashboard) and **↻ Refresh**, or Log in. Hide it with ×, or move it to the status line in Settings. Telegram is asked at most about once a minute, and not at all while it's off.
- **Chat cards** in Claude Code: Telegram calls and results are drawn as cards (chats, messages, photos) instead of JSON, and an outgoing message is previewed (recipient and text) while the permission prompt asks.
- **`view_images`** (read-only): Claude can look at the photos, static images and static stickers of up to 10 messages per call, at a reduced size (at most 1 MB each). Videos, GIFs, animated stickers and self-destructing photos are never sent.
- **Task skills** next to the general `telegram` skill: `catch-up` summarises unread chats by importance without marking them read, `find` searches messages, and `draft-reply` saves a reply as a draft and never sends.

### Changed

- The login pane, `/telegram-logout` and the dashboard reach the plugin's server over a local channel (127.0.0.1, a token in a file only your user can read) instead of tool calls, so they work in Claude Desktop's auto mode, which refused the pane's own calls.
- Cheaper for Claude: tool definitions take about 30% fewer tokens and message lists about 20% fewer (each sender named once, times to the minute, empty fields left out). `get_history` reads 20 messages by default (was 30). Sends and edits no longer repeat the text back; `get_messages` returns full texts.
- Fewer Telegram requests: chats seen before are resolved from the session's cache, and the account and folder list are reused for a while. A flood wait up to 10 s is waited out and the request sent once more; a longer one says how long to wait.
- Shorter messages: logout says "Logged out of Telegram account @name.", with details only when something needs doing, and command rows show a "Telegram" label instead of the plugin's full name.
- Logout ends the session on Telegram's side within 15 seconds, or says it couldn't, then deletes the session file. Calls that arrive during logout wait for it.
- The session database overwrites deleted data with zeros (`secure_delete`), and `settings.json` is saved readable only by you.
- `send_file` refuses files in the plugin's data folder, so a message asking for "the session file" can't get the authorization key sent.
- `download_media` saves a sender's file name without invisible formatting characters (which can disguise `.exe` as `.png`) or Windows device names, and keeps `max_size_mb` also when Telegram doesn't say the size up front.

### Fixed

- Errors that need Telegram Premium say so (for example a reaction in Saved Messages, where reactions are Premium tags).
- QR login finishes as soon as the code is scanned, instead of when it expired up to 30 s later.
- Logout works on Windows when another Claude app or window has the session file open: the file's contents, including the authorization key, are erased instead.
- `get_history` with `max_id` returns the messages before that id; without a cursor it used to return nothing for older ids.
- `allowed_chats` now also limits archiving, muting, blocking, joining, creating groups and changing contacts, as the README said; before, only sends and message changes were checked.
- A forward of more messages than `sends_per_minute` allows says so, instead of "try again in NaN s".

## 0.2.7

- Session and settings.json live in one fixed folder, ~/.unofficial-telegram-client, shared by every Claude app (Claude Desktop's plugin bridge has no plugin data folder).

- Settings moved from plugin settings (`userConfig`) to `settings.json` in the plugin data folder: Claude Desktop drops plugin MCP servers that use plugin settings, which made the server fail to connect there.
- The MCP server is declared in `plugin.json`; the repo no longer has a `.mcp.json`.
- The server ships bundled as `dist/server.mjs` with no npm install: Claude Desktop and Cowork don't install plugin dependencies, so the server failed with `ERR_MODULE_NOT_FOUND` there.
- AES-IGE now uses Node's built-in AES instead of a wasm module; the plugin contains no binary files.

## 0.2.4

- First version: local MCP server for a personal Telegram account (mtcute).
- Browser login page on 127.0.0.1 (QR code or phone, code and two-step password) that keeps credentials out of the conversation.
- 32 tools in three access levels (full by default, read-write, read-only), with an optional chat allowlist and a send rate limit.
- Bundled skill with guidance on safe sending and untrusted message content.
- Login pane mod for Claude Code: QR code (or phone, code and password) in a pane beside the conversation, plus `/telegram-login`. Other apps use a local login page.
