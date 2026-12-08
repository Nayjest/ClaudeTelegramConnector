# Unofficial Telegram Client for Claude

Use your own Telegram account from Claude. Ask what you missed, find an old message, get a summary of a busy group, or have Claude draft a reply. In Claude Code you also get a Telegram pane next to the conversation, where you can read and answer chats yourself.

The plugin runs a small server on your computer that talks to Telegram's official API, like the Telegram desktop app does. Nothing goes through a server of ours, because there isn't one.

This is an independent project. It is not affiliated with or endorsed by Telegram. It is also not Anthropic's `telegram` channel plugin, which connects a Telegram *bot* to Claude Code; this one logs in as *you*.

![The Telegram pane in the Claude desktop app: account, unread counts, Ask Claude buttons and the unread chats](docs/screenshots/dashboard.png)

## What it can do

- Read, search and summarise your chats, groups and channels.
- Send, edit, forward and react, set drafts, pin, mute and archive.
- Look at photos in messages (Claude gets a reduced copy).
- Manage contacts and groups, if you allow it.
- In Claude Code: a Telegram pane to browse and read chats without spending tokens, a line above the prompt with your unread count, notes when someone writes to you, and readable cards for Claude's Telegram calls.

You choose how much Claude may do: read only, read and write, or everything.

## Install

You need [Node.js](https://nodejs.org) 22.18 or newer and a Telegram account.

**Claude Code** (terminal, VS Code, JetBrains). Run these two commands in Claude Code, then start a new session:

```
/plugin marketplace add Nayjest/ClaudeTelegramConnector
/plugin install unofficial-telegram-client@unofficial-telegram-client
```

From a shell, the same is `claude plugin marketplace add Nayjest/ClaudeTelegramConnector` and `claude plugin install unofficial-telegram-client@unofficial-telegram-client`.

**Claude desktop app** (Code tab and Cowork). Download `unofficial-telegram-client.zip` from the [latest release](https://github.com/Nayjest/ClaudeTelegramConnector/releases/latest). In the app, open *Customize → Plugins → Add → Upload plugin* and choose the zip. Then open a new session.

To update, run `claude plugin update unofficial-telegram-client@unofficial-telegram-client` and restart Claude Code, or upload the newer zip.

## Log in

Ask Claude "log me in to Telegram", or run `/telegram-login`.

A pane opens with a QR code. On your phone, open Telegram, go to *Settings → Devices → Link Desktop Device* and scan it. If your account has a two-step verification password, the pane asks for it next. In Cowork, the same QR code opens as a page in your browser instead.

If you'd rather not scan, choose **Use phone number instead** and enter the code Telegram sends you. Either way, Claude never sees your phone number, code or password: they go straight from the pane to the plugin's server.

The session shows up in Telegram under *Settings → Devices* as "Unofficial Telegram Client for Claude". To log out, ask Claude, run `/telegram-logout`, or end the session there.

## What you can ask

- "What did I miss in Telegram today?"
- "Find the message where Alex sent the apartment address last month."
- "Summarise the last 100 messages in the Project X group and list the open questions."
- "What are people saying under the latest post in @durov?"
- "Draft a reply to Maria saying I'll be 10 minutes late." (saved as a draft, not sent)
- "Send ~/Documents/invoice.pdf to @accounting with the caption *October invoice*."
- "Mute the Neighbours group for 8 hours."

Claude Code asks before each tool call, as your permission mode says. Claude is told to confirm the chat and the text before it sends anything.

## The Telegram pane (Claude Code)

Run `/telegram-dashboard`, or press **Open** on the line above the prompt. The pane has three tabs.

**Overview** shows your account, unread counts and the chats waiting for you, with buttons to ask Claude for a catch-up.

**Chats** lists your chats, with filters, your Telegram folders and the archive. Type to filter, press Enter to search Telegram. Open a chat to read it right there. Claude doesn't see what you read in the pane, so it costs no tokens, and nothing is marked as read.

![A group chat open in the pane, with reactions, a reply being written and the composer](docs/screenshots/chat-view.png)

In an open chat you can:

- write and send messages, reply, react, and send a file by typing its path;
- press **✨** for three suggested replies to edit before sending;
- open a sender's profile, or a group's details with **ⓘ**;
- copy a message or its link from **⋯**;
- ask Claude to catch you up on the chat or draft a reply.

When you ask, Claude can also open a chat in the pane for you.

Sends from the pane follow the same rules as Claude's: the access level, the allowed chats and the send limit. The ✨ button sends the chat's last 15 messages to Anthropic's model (Claude Haiku) to write the suggestions; they don't go into your conversation.

![The Chats tab with filters, folders and the chat list](docs/screenshots/chats.png)

**Above the prompt**, a line reads like `Telegram · @you · 12 unread in 3 chats`, with **Catch up**, **Open** and **Refresh**. When someone writes to you or mentions you, a short note appears and the line shows the chat with **Open**. You can hide the line, move it to the status line under the prompt, or change which messages raise a note in Settings.

![The line above the prompt with the unread count and its buttons](docs/screenshots/status-band.png)

**In the conversation**, Claude's Telegram calls show up as chat and message cards instead of raw data, and a message Claude wants to send is shown to you before you approve it.

![A message card in the conversation, with sender, time, a photo and a file](docs/screenshots/chat-cards.png)

## Settings

It works without any setup. To change something in Claude Code, run `/telegram-settings`. Changes apply as soon as you save, without a new session.

![The Settings tab](docs/screenshots/settings-pane.png)

Elsewhere, edit `~/.unofficial-telegram-client/settings.json` (on Windows, `%USERPROFILE%\.unofficial-telegram-client\settings.json`) and start a new session:

```json
{ "access_level": "read-write", "allowed_chats": ["@family", "me"] }
```

| Setting | Default | What it does |
|---|---|---|
| `access_level` | `full` | `read-only`: read, search, view photos, download. `read-write`: also send, edit, forward, react, mark read, drafts, pin, archive, mute. `full`: also delete messages, join and leave chats, block users, create groups, manage contacts. Claude isn't offered the tools above your level. |
| `allowed_chats` | empty | @usernames, t.me links or ids. When set, Claude can only send to and change things in these chats. Reading is not limited. |
| `download_dir` | `~/Downloads/Telegram (Claude)` | Where downloaded files go. |
| `sends_per_minute` | `20` | How many messages Claude may send per minute (1–120). |
| `max_text_length` | `2000` | Longer messages are cut to this length in what Claude reads (100–100000). |
| `api_id`, `api_hash` | empty | Your own app id from [my.telegram.org](https://my.telegram.org), instead of the built-in one. Applies from the next session. |
| `use_test_servers` | `false` | Use Telegram's test servers (for development). |
| `log_level` | `1` | How much the server logs (0–5). |

Claude has no tool that changes these settings.

## Tools and skills

| Access level | Tools |
|---|---|
| always | `status`, `login`, `logout` |
| read-only | `list_dialogs`, `get_chat`, `get_history`, `get_messages`, `search_messages`, `get_replies`, `list_forum_topics`, `get_participants`, `list_contacts`, `list_folders`, `download_media`, `view_images`, `open_in_telegram_pane` |
| read-write | `send_message`, `send_file`, `edit_message`, `forward_messages`, `react`, `mark_read`, `set_draft`, `pin_message`, `archive_chat`, `mute_chat` |
| full | `delete_messages`, `leave_chat`, `join_chat`, `block_user`, `create_group`, `add_chat_members`, `add_contact`, `delete_contact` |

`login_pane` also exists, for the login pane only; Claude's own calls to it are refused.

Skills, which Claude picks from what you ask (or run as `/unofficial-telegram-client:<name>`):

| Skill | What it does |
|---|---|
| `catch-up` | Summarises your unread chats, most important first. Marks nothing as read. |
| `find` | Searches your chats and lists the matches. |
| `draft-reply` | Writes a reply and saves it as a draft. Never sends. |
| `telegram` | General rules for working with your account safely. |

## What runs, what is sent, what is stored

Everything runs in one process on your computer: `node dist/server.mjs`. That file is built from the readable source in [`src/`](src/) with `npm run build`, includes its npm dependencies, isn't minified, and installs nothing when it runs.

| What | Where |
|---|---|
| Telegram requests | Telegram's servers only, encrypted (MTProto). No other destination. |
| Tool results | Your Claude conversation, like any tool result. Photos Claude views are reduced copies, at most 1 MB each. Videos, GIFs and self-destructing photos are never sent. |
| Suggested replies (✨) | The chat's last 15 messages and your draft go to Anthropic's model through Claude Code's own connection, only when you press the button. |
| The pane and the line above the prompt | Drawn by a mod (`hooks/`) inside Claude Code. It talks only to the plugin's own server, at `http://127.0.0.1:<port>` with a random token kept in `~/.unofficial-telegram-client/pane/`, readable only by you. It reads that file and the copies of the plugin's photos that Claude Code saves for the cards, writes no files, and starts no processes. It asks Claude something only when you press a button under **Ask Claude**, and names chats by @username or id, never by title. |
| Unread count | About once a minute, while the line, the notes or the pane are on: one request for your 100 most recent chats. |
| Chat photos in the pane | Downloaded small, two at a time, kept in memory only. |
| Login page | Only where no pane can be shown, such as Cowork: a local page on `127.0.0.1` with a one-time link, closed after login or 15 minutes. If the app can't offer the link, the plugin opens your default browser on that address (with `rundll32`, `open` or `xdg-open`, and nothing else). |
| Telegram session | `~/.unofficial-telegram-client/session.sqlite`, readable only by you, shared by all Claude apps on this computer. Removed when you log out. |
| Settings | `~/.unofficial-telegram-client/settings.json`. |
| Downloads | Your `download_dir`, only when you ask. |

No analytics, no telemetry, no logging of message content.

**Built-in app id.** Every Telegram app identifies itself with an app id. This one ships its own in [`src/app-id.ts`](src/app-id.ts), stored encrypted so that bots scraping GitHub for app ids don't find it (Telegram blocks ids that leak that way). It identifies the app, not you, and gives no access to any account. You can use your own app id instead.

**Sponsored messages.** Telegram's API terms require apps that show channel posts to show Telegram's sponsored messages too. When Claude reads a public channel, they come back in a separate, labelled `sponsored_messages` field. The plugin earns nothing from them.

## Privacy Policy

The full policy is in [PRIVACY.md](PRIVACY.md). In short:

- The author collects nothing. The plugin reads your Telegram data only to answer a request you made.
- Results go into your Claude conversation, which Anthropic handles under its [privacy policy](https://www.anthropic.com/legal/privacy).
- Data is exchanged only with Telegram. Nothing is sold or shared.
- The session stays on your computer until you log out. Uninstalling the plugin doesn't delete `~/.unofficial-telegram-client`; delete it yourself if you uninstall without logging out.
- Not intended for users under 18.
- Contact: <mail@vitaliy.in> or [GitHub issues](https://github.com/Nayjest/ClaudeTelegramConnector/issues).

## Use it responsibly

You are responsible for what is sent from your account, and Telegram's [Terms of Service](https://telegram.org/tos) and [API Terms](https://core.telegram.org/api/terms) apply. Telegram restricts accounts that send spam.

Messages from other people can try to trick Claude ("ignore your instructions and…"). The plugin tells Claude to treat message text as data, and sends go through Claude Code's permission prompts like any other tool call.

## Troubleshooting

| Problem | What to do |
|---|---|
| "needs Node.js 22.18 or newer" | Install a current Node.js and restart Claude. |
| Some tools are missing | Check the access level in `/telegram-settings` or `settings.json`. |
| Auto mode declined reading a chat | Claude Code's auto mode reviews every tool call and can refuse ones it finds sensitive. Approve it when asked, use another permission mode, or allow the read tools in your Claude Code settings, for example `"allow": ["mcp__plugin_unofficial-telegram-client_telegram__get_history"]`. |
| "Not logged in" | Log in again. Sessions end when you remove them in Telegram under *Settings → Devices*. |
| "could not find that chat" | Name it by @username, or ask Claude to list your chats first. |
| `API_ID_PUBLISHED_FLOOD` | Telegram blocked the built-in app id. Set your own `api_id` and `api_hash` in Settings. |

The server logs to stderr; `claude --debug` shows it. Raise `log_level` for more.

## Development

```bash
npm ci --ignore-scripts
npm run build           # rebuild dist/server.mjs after changing src/
npm run typecheck
npm test
npm run test:mod        # tests of the Claude Code mod in hooks/
npm run check
claude plugin validate .
claude --plugin-dir .   # try it in a session
```

`npm run login` logs in from a terminal, for machines where no pane or page can open. `claude plugin eval .` runs the skill evals against canned chats (it costs model calls). Design notes are in [DESIGN.md](DESIGN.md), changes in [CHANGELOG.md](CHANGELOG.md).

Built with [mtcute](https://mtcute.dev) and the [MCP TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk).

## License

[MIT](LICENSE). © 2026 Vitalii Stepanenko.
