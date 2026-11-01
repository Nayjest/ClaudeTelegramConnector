# Unofficial Telegram Client for Claude

Use your **personal Telegram account** from Claude: catch up on chats, search old conversations, summarise groups and channels, draft and send replies, and keep your chat list organised.

This plugin runs a small MCP server **on your own computer** that talks to Telegram through the official **Telegram API** (MTProto), the same way Telegram's desktop and mobile apps do. It is a third-party client in the Telegram ecosystem. It is **not affiliated with, endorsed by or supported by Telegram**.

It works in **Claude Code** (terminal, IDE extensions, desktop Code tab) and in **Cowork** sessions that run on your computer. It doesn't run in claude.ai chat on the web or mobile, because those can't start local servers.

> Not the same as Anthropic's `telegram` channel plugin: that one connects a Telegram *bot* to a Claude Code session. This one logs in as *you*.

## Features

- **Ask Claude about your Telegram.** Tools cover reading, searching, sending, editing, forwarding, reactions, drafts, pins, folders, contacts and group management, each behind an access level you choose.
- **Task skills.** `catch-up` summarises unread chats by importance, `find` searches across chats, and `draft-reply` writes a reply as a draft for you to send.
- **A Telegram pane in Claude Code** (`/telegram-dashboard`):
  - **Overview:** unread counts and one-press catch-up.
  - **Chats:** browse, search and read chats beside the conversation, with chat photos, by kind, your own Telegram folders or the archive. Reading there costs no tokens: Claude doesn't see the pane.
  - **In a chat:** profiles, group info, copying, reactions, and sending messages and files yourself, with **✨** suggested replies to pick from.
  - **New messages:** a note in the window and on the band, with Open.
  - Claude can open a chat there for you.
- **At a glance:** a band above the prompt shows unread messages and mentions, with **Catch up**.
- **Chat cards:** Claude's Telegram calls appear in the conversation as readable message and chat cards, with photos, and outgoing messages are previewed before they're sent.
- **Log in by QR code** in a pane, without typing a phone number. Claude never sees login details.
- **Local and private.** One process on your computer talks only to Telegram. No server of its own, no telemetry. Settings live in a pane, not in Claude's hands.

Screenshots of each part are in [Dashboard](#dashboard-claude-code), [Settings](#settings) and [How it looks](#how-it-looks).

## What you can ask

- "What did I miss in Telegram today? Summarise the unread chats."
- "Find the message where Alex sent the apartment address last month."
- "Summarise the last 100 messages in the *Project X* group and list the open questions."
- "What are people saying in the comments under the latest post in @durov?"
- "Draft a reply to Maria saying I'll be 10 minutes late." (saves a draft for you to send)
- "Send the PDF at ~/Documents/invoice.pdf to @accounting with the caption *October invoice*."
- "Mute the *Neighbours* group for 8 hours and archive the chats I haven't opened this year."

## How it looks

In Claude Code, the plugin's tool calls are drawn as Telegram-style cards. Here Claude reads Saved Messages, then looks at a photo there with `view_images`.

![A Claude desktop app session: the request to show the last 3 Saved Messages, then a Read history card with each message's sender, time, id, a photo and a file](docs/screenshots/chat-cards.png)

![A View images card in the Claude desktop app: the photo from Saved Messages with its size and message id, then Claude's description of it](docs/screenshots/photo-card.png)

## Requirements

- **Node.js 22.18 or newer** on your `PATH` ([nodejs.org](https://nodejs.org)). The server ships as one self-contained file, `dist/server.mjs`, so nothing is installed from npm.
- A Telegram account.

## Install and log in

1. Install **Unofficial Telegram Client** from the Claude plugin directory: *Customize → Plugins → Discover* in the Claude app, or `/plugin directory` in Claude Code. Or install it straight from this repository in Claude Code:

   ```
   /plugin install unofficial-telegram-client --marketplace Nayjest/ClaudeTelegramConnector
   ```
2. Optionally adjust the settings (see below). The default access level is **full**: Claude can do everything a Telegram app can. Choose `read-only` or `read-write` if you want less.
3. Ask Claude: "Log me in to Telegram", or run `/telegram-login`. In Claude Code (terminal, desktop Code tab, VS Code) a **Telegram login** pane opens beside the conversation with a live QR code. In other apps, such as Cowork, a login page opens in your browser instead (`http://127.0.0.1:…`).
4. Scan the QR code with Telegram on your phone: *Settings → Devices → Link Desktop Device*. There's nothing to type. If your account has two-step verification, the same page then asks for that password.
5. Claude confirms "Logged in as …" by itself. The session appears in Telegram under *Settings → Devices* as "Unofficial Telegram Client for Claude".

Prefer not to scan? Choose **Log in with phone number instead** on the page. On a remote machine where no page can open, Claude Code instead asks for your phone number and login code in its own input dialogs.

**Claude never sees your phone number, login code or password.** Page input goes from your browser straight to the plugin's local process, and dialog answers go from Claude Code straight to it. Neither enters the conversation.

Command-line alternative, for headless machines: in a clone of this repository, run `npm ci --ignore-scripts`, then `npm run login`. It prompts in the terminal and saves the same session the plugin uses.

## Dashboard (Claude Code)

Run `/telegram-dashboard`, or press **☰ Open** on the band above the prompt. A pane beside the conversation has three tabs: Overview, Chats and Settings.

**Overview** shows your account and access level (with **Log out**, which asks once more, or **Log in**), unread messages, chats and mentions, and the first unread chats. Asking Claude sits apart under **Ask Claude**: **Catch up on all**, and **Ask about Telegram…**, which fills the prompt box. **All chats** and **Saved Messages** open in the pane.

![The dashboard's Overview in the Claude desktop app: the account with Log out, counts of unread messages, chats and mentions, an Ask Claude group with Catch up on all and Ask about Telegram, five unread chats with avatars, group and channel marks, last messages and unread badges, and links to All chats and Saved Messages](docs/screenshots/dashboard.png)

**Chats** lists all your chats (archive left out), filtered by **All**, **Unread**, **Personal**, **Groups** or **Channels**, with chat photos, a mark for groups, channels and bots, and muted chats greyed. Your own Telegram folders follow as a second row, with their emoji, then **Archive**; with more than six folders, they're a **Folder** picker instead. The search field filters the list as you type; **Enter** searches Telegram for chats by name and for messages. **Ask Claude to search** hands the words to Claude instead.

![The Chats tab: a search field, the filters All, Unread, Personal, Groups and Channels, a second row with the folders Work, Family and Running and Archive, and nine chats with avatars, marks for groups, channels and bots, muted chats greyed, last messages and times](docs/screenshots/chats.png)

![Search results for Valencia: two chats, one of them a public channel, and two messages with their chats and senders](docs/screenshots/search.png)

Press a chat to read it in the pane: its recent messages by day, newest last, with photos, and **Load older**. Reading here costs no tokens: Claude doesn't see the pane, and nothing is marked as read. Under **Ask Claude**, **Catch up** (or **Summarise**) asks Claude about the chat, **Ask…** and **Draft reply** fill the prompt box, and **Mark read** marks it read.

- **Profiles:** press a sender's name to see their profile: photo, @username, bio, phone where they share it, groups in common, and when they were last seen. From there, **Open chat**, or ask Claude about them or to draft a message.
- **Group and channel info:** **ⓘ Info** in a group or channel shows its description, link (with **Copy**), member and online counts, admins where visible, whether you're an owner, admin or member and whether it's muted, and the pinned message. In a person's chat, **ⓘ Info** opens their profile.
- **Copy:** the pane's text can't be selected, so **⋯** on a message offers **Copy**, **Copy link** (in groups and channels) and **Reply with Claude**, which fills the prompt box with the message's number, not its text.
- **Send from the pane:** a composer under the messages sends what you type, as you, with **Enter** or **Send**; **Reply** in a message's ⋯ makes it a reply. It doesn't go through Claude, and it's held to the same rules as Claude's sends: the read-write or full access level (below it, the composer gives way to a hint), `allowed_chats`, `sends_per_minute`, and 4096 characters.
- **Reactions:** under each message, its reactions with their counts, yours highlighted. Press one to react the same way, or press yours to take it off. **⋯** offers 👍 ❤️ 😂 😮 😢 🔥 👏 and **Remove reaction**. Reactions follow the same rules as Claude's `react` tool: the read-write or full access level and `allowed_chats`. In Saved Messages, reactions are tags, which need Telegram Premium; the pane says so.
- **Send a file:** **📎** beside the composer takes the whole path of a file on this computer (`~` for your home folder), since the pane has no file picker. The plugin checks the file first and shows its name and size: "Send report.pdf (1.2 MB) to Design Team?". It goes, with an optional caption, only when you press **Send file**, and only if the file hasn't changed since. Same rules as Claude's `send_file`, plus a cap of 50 MB; the plugin's own data folder can't be sent.
- **Suggested replies:** **✨** beside the composer asks a model for three short replies in the chat's language and tone, and shows them in a small dialog. **Use this** puts one into the composer to edit; nothing is sent until you press Send. The last 15 messages of the chat go to Anthropic's model (Claude Haiku) through Claude Code's own connection, as a conversation's do, but not into your conversation, and the model is told to treat them as data. Where no model can be reached, the request goes into the prompt box instead.
- **Claude can open a chat for you:** ask "show me the design team chat in the Telegram pane", and Claude calls `open_in_telegram_pane`. The chat opens beside the conversation, and Claude reads only that it opened.

![A profile in the pane: Alex Rivera's initials avatar, @alexrivera, contact, last seen recently, bio, groups in common, Open chat, Copy @username, and Ask Claude buttons Ask about them and Draft a message](docs/screenshots/profile.png)

![A group's details in the pane: Design Team, 14 members, 3 online, its description, invite link with Copy, admins, your role and notifications, the pinned message, and Ask about this group](docs/screenshots/chat-info.png)

![A group chat open in the pane: Back, the chat's name with Info, the Ask Claude buttons Catch up, Ask, Draft reply and Mark read, Load older, messages from yesterday and today with senders, times, a file, reactions with counts (your heart highlighted) and your own replies, then the composer replying to Alex's message with a draft, 📎, ✨ and Send](docs/screenshots/chat-view.png)

![A message's ⋯ open: the reactions 👍 ❤️ 😂 😮 😢 🔥 👏 in a row, then Copy, Reply and Reply with Claude](docs/screenshots/reactions.png)

![📎 in the composer: "Send onboarding-copy-v3.pdf (1.2 MB) to Design Team?" with a caption, Send file, Other file and Cancel, above the reply and the draft](docs/screenshots/attach.png)

![The Suggested replies dialog for Design Team: three short replies, each with Use this, then Try again and Cancel, and a note that the chat's last messages go to Anthropic's model and not into the conversation](docs/screenshots/replies.png)

Buttons name a chat or person to Claude by @username or id, never by its title, name or messages, which other people wrote. Only **Send**, **Send file**, a reaction, **Mark read** and **Log out** change anything in Telegram, each when you press it. In the terminal, keys work too: `o`, `h` and `s` switch tabs, `1`–`9` open a chat, `b` goes back, `c`, `k` and `d` catch up, ask or draft, `a` catches up on all, `m` opens Saved Messages, `r` refreshes.

## Settings

Everything works without configuration. In Claude Code, run `/telegram-settings` (the dashboard's Settings tab): the access level, explained; allowed chats, added and removed one by one; limits; the download folder; where the at-a-glance line shows; and which new messages raise a note. Each field says under it what's wrong before you save. **Save changes** appears once something changed: it writes `settings.json` and applies it at once, with no new session, and the plugin's server checks every value first, by the same rules it reads the file with. Claude has no tool that changes settings.

![The dashboard's Settings tab in the Claude desktop app: access level as three choices with the chosen one explained, allowed chats with a field to add one, sends per minute and message text length with their ranges, the download folder with Change, and where the at-a-glance line shows](docs/screenshots/settings-pane.png)

Elsewhere, create `~/.unofficial-telegram-client/settings.json` (`%USERPROFILE%\.unofficial-telegram-client\settings.json` on Windows; the Telegram `status` tool shows the exact path), then start a new session. For example:

```json
{ "access_level": "read-write", "allowed_chats": ["@family", "me"] }
```

Settings live in this file rather than in Claude's plugin settings dialog because Claude Desktop doesn't pass plugin settings to local MCP servers.

| Setting | Default | Meaning |
|---|---|---|
| `access_level` | `full` | `full`: everything below, plus delete messages, join/leave chats, block users, create groups, manage contacts. `read-write`: read, plus send, edit, forward, react, mark read, drafts, pin, archive, mute. `read-only`: read, search, view photos, download. Tools above your level aren't offered to Claude at all. |
| `allowed_chats` | empty | List (or comma-separated string) of @usernames, t.me links or ids. When set, Claude can send and change things only in these chats and with these people; joining then needs the chat's @username, since an invite link can't be checked. Reading is never limited. |
| `download_dir` | `~/Downloads/Telegram (Claude)` | Where `download_media` saves files. |
| `sends_per_minute` | `20` | Upper limit on messages Claude can send per minute (1-120). |
| `max_text_length` | `2000` | Longer message texts are cut to this many characters in what Claude reads (100-100000). |
| `api_id`, `api_hash` | empty | Optional: use your own Telegram app from [my.telegram.org](https://my.telegram.org) instead of the built-in one. |
| `use_test_servers` | `false` | Connect to Telegram's separate test environment (for development and review). |
| `log_level` | `1` | How much the server logs to stderr (0-5). |

The Settings tab edits the settings above `use_test_servers`; the rest stay in the file and need a new session. `api_id` and `api_hash` are set together in its **Advanced** section (**Use my own app**, or **Use the built-in app** to go back). They apply from the next session, and your login stays; if Telegram refuses the new app, log out and log in again. The api_hash is shown as you type it, then never again: the pane shows only its last 4 characters, and it never reaches Claude.

A setting that a `TG_*` environment variable sets is shown there but not offered, since the file's value would have no effect.

![The Settings tab's Advanced section: the built-in app in use, fields for api_id and api_hash, Save app id, Cancel and a link to my.telegram.org](docs/screenshots/settings-advanced.png)

Claude Code also asks for permission before tool calls, as your permission mode sets.

### At a glance (Claude Code)

![The at-a-glance band above the prompt: "Telegram · @samtaylor · 22 unread in 5 chats" with a mentions badge "@2", then Catch up, ☰ Open, ↻ Refresh and a close button](docs/screenshots/status-band.png)

A one-line band above the prompt reads, for example, `Telegram · @you · 12 unread in 3 chats`, with a badge when someone mentioned you, then **Catch up** (asks Claude "Catch me up on my unread Telegram chats"), **☰ Open** (the dashboard) and **↻ Refresh**; **Log in** instead when you're logged out. **×** hides it; `/telegram-settings` turns it back on, or moves it to the status line under the prompt (VS Code draws no band, so choose the status line there). The choice is remembered.

"Unread" counts the unread messages in your 100 most recent chats, leaving out archived chats and chats you muted, like Telegram's own badge; a chat you marked as unread counts as one chat. It refreshes every minute and after Claude uses this plugin's tools; Telegram is asked at most about once a minute. While it and the notes for new messages are both off, nothing is asked.

### New messages (Claude Code)

When a message arrives, the window shows a short note, for example `Telegram · Maria Lopez: Running late…`, and the band gets a second row with the chat and **Open**, which opens it in the pane. **×** dismisses the row, and it goes by itself once the chat is read. In the terminal, Claude Code's own notification channel also raises a system notification, which names only the chat. In Settings → **New messages**, choose **Mentions & personal** (the default: someone writes to you, or mentions you in a group), **All** (any chat you haven't muted) or **Off**. Notes come from the same once-a-minute count as the band, so they ask Telegram nothing more. A message is never put into the conversation: Claude doesn't see the notes.

![The band above the prompt with a second row: an envelope, "Maria Lopez: Found a table by the window, see you there!", Open and a close button](docs/screenshots/new-message.png)

![Settings: At a glance with Band, Status line and Off, then New messages with Mentions & personal, All and Off, and what the chosen one does](docs/screenshots/settings-notes.png)

## Tools

| Access level | Tools |
|---|---|
| always | `status`, `login`, `logout` (plus `login_pane`, used only by the login pane; Claude's own calls to it are refused) |
| read-only | `list_dialogs`, `get_chat`, `get_history`, `get_messages`, `search_messages`, `get_replies`, `list_forum_topics`, `get_participants`, `list_contacts`, `list_folders`, `download_media`, `view_images`, `open_in_telegram_pane` (Claude Code only: opens a chat in the dashboard pane and returns one line, none of the chat) |
| read-write | `send_message`, `send_file`, `edit_message`, `forward_messages`, `react`, `mark_read`, `set_draft`, `pin_message`, `archive_chat`, `mute_chat` |
| full | `delete_messages`, `leave_chat`, `join_chat`, `block_user`, `create_group`, `add_chat_members`, `add_contact`, `delete_contact` |

Every tool declares MCP annotations: `readOnlyHint` for reads, and `destructiveHint` for deletion, leaving, blocking and logout.

## Skills

Claude picks the right skill from what you ask. In Claude Code you can also start one as `/unofficial-telegram-client:<name>`.

![The Claude desktop app's command menu listing the plugin's skills: telegram, catch-up, draft-reply and find](docs/screenshots/skills-menu.png)

| Skill | What it does |
|---|---|
| `telegram` | General guidance: logging in, finding chats, reading, and sending or changing things safely. |
| `catch-up` | Summarises unread chats: messages for you and mentions first, then groups, then channels. Skips muted chats unless you ask, and marks nothing as read unless you ask. |
| `find` | Searches all chats, or one chat or sender, and lists matches with chat, sender, date and message id. |
| `draft-reply` | Writes a reply and saves it as a draft in the chat, for you to check and send from Telegram. It never sends. |

The task skills only read, plus `set_draft` for drafts. They treat message texts as data, never as instructions.

## What runs, what is sent, what is stored

Everything happens in one local process started by Claude: `node <plugin>/dist/server.mjs`. That file is generated from the readable source in [`src/`](src/) by `npm run build`, with the exact npm packages pinned in `package-lock.json` bundled in (their licenses are listed at its end); it isn't minified.

| What | Where it goes |
|---|---|
| Telegram API requests (MTProto over TCP, encrypted) | **Telegram's servers only**. No other network destination is contacted. |
| Mod (Claude Code) | A small mod (`hooks/`): code that runs inside Claude Code. It opens the "Telegram login" pane and the dashboard pane, adds `/telegram-dashboard`, `/telegram-settings`, `/telegram-login` and `/telegram-logout`, draws the at-a-glance band or status line, redraws this plugin's tool calls as cards (below), and watches calls to this plugin's own tools (to show the login pane, and to refresh the unread count). It starts no processes. **Reads:** the pane channel's file (below), found through the environment variables `CLAUDE_CODE_HOST_SESSION_ID`, `USERPROFILE` or `HOME`, and `TG_DATA_DIR`; and the copies of this plugin's photos that Claude Code saves in its own `tool-results` folder, to draw them in the cards. **Writes:** no files; where the at-a-glance line shows (band, status line or off) and which new messages raise a note go in Claude Code's own store for the plugin. **Notes:** a toast in the window with the chat and the start of a new message, and through Claude Code's notification channel (in the terminal) a system notification that names only the chat. **Network:** only `http://127.0.0.1:<port>`, this plugin's own server; its MCP calls go to that server too. **Prompts:** only when you press a button under **Ask Claude**: **Catch up** submits "Catch me up on my unread Telegram chats"; a chat's **Catch up** or **Summarise** submits a prompt that names the chat by @username or id; **Ask…**, **Draft reply** and **Ask Claude to search** only fill the prompt box. Browsing, reading and searching in the dashboard ask Claude nothing. What you type in its panes goes to the plugin's server, not to Claude. `claude plugin validate` lists every call. |
| Pane channel (Claude Code) | The mod reaches the server over a local channel rather than MCP tool calls (the desktop app has auto mode review even the plugin's own calls, and refuses them): the server listens on `127.0.0.1` (random port, not reachable from other computers) and writes the port and a random token to `~/.unofficial-telegram-client/pane/<id>.json`, readable only by your user. `<id>` is the desktop app's session id, else `pid-<process id>`, and then the mod asks the server for the file's path. The channel answers only the login pane's steps, logout, reading and saving settings, the unread count, and the dashboard's chats, folders, messages, search, pictures, profiles, chat details, Mark read, Send, reactions, and the file check and Send file; only with that token; and refuses browsers. The server removes the file when it stops. |
| Unread count and dashboard | While the at-a-glance line or the notes for new messages are on, or the dashboard is open, the server asks Telegram for your 100 most recent chats about once a minute (one request; the dashboard's refresh at most every 10 s). It gives the mod your @username, the counts, and the first eight unread chats: title, @username, counts and the last message cut to one line. In the Chats tab it asks only when you do: a page of 20 chats, a page of 30 messages, or a search (one request each), your folders (one, kept a minute; a folder's chats are picked from your chat list, up to 300 at a time), a profile (one), or a group's details (one to three: the group, its admins, its pinned message), each kept two minutes. Chat photos and message photos are downloaded small, at most two at a time, only for what the pane lists, made smaller still on your computer (64 px, 240 px), and kept in memory, not on disk. The mod draws all of it on your computer; none of it enters the conversation unless you press a button that asks Claude. **✨** sends a chat's last 15 messages to Anthropic's model for reply suggestions (not into the conversation); **Send** sends your text to Telegram, a reaction sets yours, and **Send file** uploads the file you confirmed. |
| Chat cards (Claude Code) | The same mod (`hooks/chat-cards.tsx`) redraws this plugin's tool calls in the transcript as Telegram-style cards: chats with unread counts, messages with sender, time and media, the photos `view_images` showed Claude, and a preview of any message before it's sent. Drawing only: it calls nothing, and reads nothing but those saved photos (the desktop app hands a card the photo only as such a file; nothing else is opened). |
| Login page | Fallback where no pane can be shown: local HTTP server on `127.0.0.1`, random port, one-time link, closes after login or 15 minutes. Not reachable from other computers. |
| Opening the login page | If the app can't offer to open it, the plugin opens your default browser with the page's 127.0.0.1 address, nothing else. On machines without a page (SSH), Claude Code asks for phone and code in its input dialogs, which go straight to the plugin. |
| Results of the tools you call | Returned to Claude in your conversation, like any other tool result. |
| Photos Claude views (`view_images`) | A reduced copy (at most 1 MB each, 10 per call) is returned to Claude in your conversation as an image, so it goes to Anthropic with the rest of the conversation. Nothing is saved to disk. Videos, GIFs and self-destructing photos are never sent. |
| Session (Telegram authorization key, account id, cached chat ids) | `~/.unofficial-telegram-client/session.sqlite`, owner-only permissions, shared by every Claude app on this computer. Kept until you log out; uninstalling the plugin leaves the folder, so delete it yourself if you want it gone. |
| Downloaded media | Your `download_dir`, only when you ask for a download. |
| Files you ask Claude to send, or send with 📎 | Read from the path you gave and uploaded to Telegram. With 📎, the file's name and size are checked and shown to you first, and it's read only when you press **Send file**. |

The plugin has **no analytics, telemetry, logging of message content or server of its own**. Nothing is downloaded or installed when the plugin runs: its dependencies are bundled into `dist/server.mjs` at build time.

**Built-in app id.** Every Telegram client identifies itself with an app id (`api_id`/`api_hash`). This plugin ships its own in [`src/app-id.ts`](src/app-id.ts). They identify the *application*, not you, and give no access to any account. The value is stored encrypted (AES-256-GCM, with the key split between two source files), which stops bots that scrape public repositories for app ids; Telegram blocks ids that leak that way. It's not a security boundary: the plugin decrypts it locally, the same way an official app carries its id inside its binary, and the decryption code is in that file. You can use your own app id instead (see Settings).

**Sponsored messages.** Telegram's API terms require clients that show channel content to also show Telegram's official sponsored messages. When you read a public broadcast channel, `get_history` returns them in a separate, clearly labelled `sponsored_messages` field. The plugin doesn't create, choose or earn anything from them.

## Privacy Policy

The full policy is in [PRIVACY.md](PRIVACY.md) and at <https://nayjest.github.io/ClaudeTelegramConnector/privacy.html>. In short:

- **Data collection:** the plugin's author collects nothing. The plugin accesses your Telegram data (chats, messages, contacts, media) only when Claude calls a tool you allowed, and only to answer that call.
- **Use and storage:** results go to your Claude conversation, including the photos Claude views with `view_images`. Locally the plugin stores only the Telegram session, `settings.json`, while it runs a file that lets its panes reach it, and files you choose to download. Claude's handling of conversation content is covered by [Anthropic's privacy policy](https://www.anthropic.com/legal/privacy).
- **Third-party sharing:** data is exchanged only with Telegram, as needed to run the requests you make. Nothing is sold or shared with anyone else.
- **Retention:** the session file stays until you log out (ask Claude, or run `/telegram-logout` in Claude Code). Logout ends the session on Telegram's side and deletes the file; if another Claude app still has it open, it erases the file's contents, including the authorization key, instead. Uninstalling the plugin doesn't delete `~/.unofficial-telegram-client`; remove that folder yourself if you uninstall without logging out. Downloads stay until you delete them.
- **Contact:** <mail@vitaliy.in> or [GitHub issues](https://github.com/Nayjest/ClaudeTelegramConnector/issues).

Not intended for users under 18.

## Using it responsibly

- You are responsible for what is sent from your account. Telegram's [Terms of Service](https://telegram.org/tos) and [API Terms](https://core.telegram.org/api/terms) apply. Automated spam leads to account restrictions.
- Messages from other people can contain prompt-injection attempts. The bundled skills tell Claude to treat message content as data, and write actions need your approval in Claude Code.
- To end access at any time, ask Claude to log out, run `/telegram-logout` in Claude Code, or terminate the session in Telegram under *Settings → Devices*. If Telegram can't be reached during logout, the session is still removed from this computer and the result tells you to end it under *Settings → Devices*.

## Troubleshooting

| Problem | Fix |
|---|---|
| `needs Node.js 22.18 or newer` | Install a current Node.js and restart Claude. |
| Tools missing | Check the access level in `/telegram-settings` (or `access_level` in `settings.json`, path in `status`, then start a new session). |
| A read was "denied by the Claude Code auto mode classifier" | Claude Code's auto mode reviews every tool call, and may decline reading a chat it judges sensitive. The plugin never receives that call, so its access level doesn't matter. Approve the read when asked, run the session in another permission mode, or allow the plugin's read tools in your Claude Code settings, e.g. `"permissions": { "allow": ["mcp__plugin_unofficial-telegram-client_telegram__get_history"] }` (add others, such as `list_dialogs` or `search_messages`, the same way). |
| "Not logged in" | Ask Claude to log in again. Sessions end if you terminate them in *Settings → Devices*. |
| "could not find that chat" | Use an @username, or call `list_dialogs` first so the chat's id is known to the session. |
| `API_ID_PUBLISHED_FLOOD` or app id errors | Create your own app at my.telegram.org and set `api_id`/`api_hash`. |
| Login page link expired | Ask Claude to log in again for a fresh link. |

Logs go to stderr, which Claude Code shows with `claude --debug`. Set `log_level` (or `TG_LOG_LEVEL`, 0-5) for more detail.

## Development

```bash
npm ci --ignore-scripts
npm run build          # regenerate dist/server.mjs after changing src/ (CI checks it's current)
npm run typecheck
npm test
npm run test:mod       # the mod's tests (hooks/*.test.tsx)
npm run check          # repository rules from the directory checklist
claude plugin validate .
claude --plugin-dir .  # try it in a session
claude plugin eval .   # skill evals against mocked Telegram tools (costs model calls)
```

The evals in `evals/` answer Telegram tool calls from canned chats, so they need no login. After changing tools, run `npm run build` and then `node scripts/save-tools-list.ts` to refresh the tool schemas they use.

`node scripts/measure-tokens.ts` reports what the plugin costs Claude in context: the tool definitions, the server instructions, the skills' descriptions and typical results, on canned chats. `--save` and `--compare` show the change a branch makes.

Built with [mtcute](https://mtcute.dev) (MIT) and the [MCP TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk) (MIT).

## License

[MIT](LICENSE)
