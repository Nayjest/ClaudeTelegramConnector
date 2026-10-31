# Changelog

## 0.2.8 (unreleased)

- Telegram dashboard in Claude Code (`/telegram-dashboard`, or **☰ Open** on the band): your account and access level, unread, chat and mention counts, Catch up on all, Search and Saved Messages, and the first eight unread chats with their last message. Press a chat for Catch up, Draft reply (fills the prompt box) and Mark read. Buttons name a chat to Claude by @username or id, never by its title. The unread chats come from the same request as the count, so the dashboard asks Telegram for nothing more.
- `/telegram-settings` is the dashboard's Settings tab, redesigned: sections, the access level as three choices with the chosen one explained, allowed chats as removable chips, a check under each field before saving, and one Save bar that appears once something changed. Paths show your home folder as `~`.
- The band gains a mentions badge, **☰ Open** (dashboard) and **↻ Refresh**. The panes, band and command rows share one look: the "Telegram" label in the theme's blue, section captions, count badges and avatars on the desktop, and key hints on the terminal.
- Cheaper for Claude: the tool definitions take about 30% fewer tokens (shorter descriptions and schemas, and no `$schema` URLs, integer bounds or repeated titles in tools/list), and message lists about 20% fewer: each sender is named once in `peers` with `from` as its id, times are to the minute, a photo is just `"photo"`, and empty fields are left out. `get_history` reads 20 messages by default (was 30). Sends and edits no longer repeat the text back. `get_messages` returns full texts, also those cut short in a list.
- Fewer Telegram requests: chats seen before are resolved from the session's cache, so `get_history` and `get_chat` make one request instead of two; the account is asked for once every 5 minutes, and the folder list once a minute. A flood wait up to 10 s is waited out and the request sent once more (mtcute retried up to 5 times); a longer one says how long to wait instead.
- `node scripts/measure-tokens.ts` measures what the plugin costs in context (tools, instructions, skills, typical results).
- `/telegram-settings` in Claude Code: a pane with the logged-in account (Log in, Log out) and the settings as a form: access level, allowed chats, download folder, send limit and message text length. Save checks the values by the same rules as at startup, writes `settings.json` (keeping its other keys) and applies it at once, with no new session; a changed access level adds or removes Claude's tools. Settings are saved only over the mod's local channel: there is no tool for Claude to change them.
- At a glance in Claude Code: a band above the prompt reads "Telegram · @you · 12 unread in 3 chats", with Catch up and, when logged out, Log in. Hide turns it off; `/telegram-settings` turns it on again or moves it to the status line. "Unread" counts unread messages in the 100 most recent chats, without archived or muted ones. The server asks Telegram at most about once a minute.
- The mod's local channel to the server now runs in the terminal too; there the mod asks the server where its file is.
- `max_text_length` is documented in the README.
- Three task skills next to the general `telegram` skill: `catch-up` summarises unread chats by importance without marking them read, `find` searches messages across chats or in one chat, and `draft-reply` saves a reply as a draft and never sends. In Claude Code they also run as `/unofficial-telegram-client:<name>`.
- Eval suite for the skills (`claude plugin eval .`), with mocked Telegram tools and canned chats.
- New `view_images` tool (read-only): Claude can look at the photos, static images and static stickers of up to 10 messages per call, returned as image content at a reduced size (small 320 px, medium 800 px by default, large 1280 px), at most 1 MB each and 5 MB per call. Videos, GIFs, animated stickers and self-destructing photos are not shown. The chat cards draw the images on the desktop and in VS Code; the terminal draws PNG images and a line per photo (JPEG) otherwise. PRIVACY.md and the README say that viewed images go to Claude.
- Chat cards in Claude Code (terminal, Desktop, VS Code): Telegram calls and results are drawn as cards instead of raw JSON, folded runs of Telegram calls are unfolded, and outgoing messages are previewed (recipient and text) while the permission prompt asks. In the desktop app, which keeps such runs under its own toggle, each call opened from the run shows its result card.
- Logout no longer fails on Windows when another Claude app or window has the session file open. It ends the session on Telegram's side (within 15 seconds, or says it couldn't), then deletes the session file, or erases its contents, including the authorization key, when the file can't be deleted. The result says what happened on each side. Calls that arrive during logout wait for it instead of reopening the file.
- `/telegram-logout` in Claude Code logs out without asking Claude, also in auto mode, whose classifier refused the command's call for lacking a chat request.
- QR login finishes as soon as the code is scanned. Telegram reports the scan as an update, and the plugin had the update stream off, so the login only went through when the code expired, up to 30 s later. Until someone is logged in, the client now takes the stream (and drops it unread); after the login it is off again.
- Shorter messages: logout says "Logged out of Telegram account @name." (details only when something needs doing), the `/telegram-login` line turns into "Logged in to Telegram as …" once the login is done, and the rows of `/telegram-login` and `/telegram-logout` show a "Telegram" label instead of the plugin's full name.
- The login pane and `/telegram-logout` work in Claude Desktop's auto mode. There the classifier refused every call the pane made, even approved ones, so the pane now reaches the server over a local channel (127.0.0.1, random port, a token in a file only your user can read) instead of MCP tool calls.
- The session database zeroes deleted rows (`secure_delete`).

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
