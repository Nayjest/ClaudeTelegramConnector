# Unofficial Telegram Client for Claude: requirements and design

Status: as built in 0.3.0 (2026-11-01).
Target: Claude plugin directory, **Plugin bundle** submission (claude.ai/directory/manage), repo `Nayjest/ClaudeTelegramConnector`.

Each decision below keeps its reasons. Read the ★ ones before changing login, settings, credentials, the mod or the tool surface.

---

## 1. What we have to comply with

### 1.1 Directory submission (plugin bundle)

From the [pre-submission checklist](https://claude.com/docs/plugins/pre-submission-checklist). `npm run check` (`scripts/check-repo.ts`) tests the automatable rows that `claude plugin validate` doesn't.

| Requirement | How we meet it |
|---|---|
| Plugin in a GitHub repo, public before the listing goes live | `Nayjest/ClaudeTelegramConnector`, plugin at the **repo root** |
| `.claude-plugin/plugin.json` with `name`, `description`, `author`, `version` (warnings if missing) | All set; `version` raised on every release, kept equal in `package.json` and `src/version.ts` (`npm run check`) |
| `name`: lowercase kebab-case, ≤64 chars, no reserved words, no brand look-alikes | `unofficial-telegram-client` (D1). A Telegram brand name is expected to be held for a reviewer |
| README of ≥40 words outside code blocks; `LICENSE` or `license` | Full README; MIT |
| No `.DS_Store`/`Thumbs.db`/`desktop.ini`, symlinks, submodules or LFS; names valid on Windows and macOS; no `export-ignore`/`filter` in `.gitattributes` | `.gitignore`, `npm run check` |
| Non-image files < 256 KiB, ≤ 512 files, no binaries other than images and fonts (held for a reviewer otherwise) | Readable TypeScript in `src/` and `hooks/`. The generated `dist/server.mjs` (~4 MB, unminified) is over 256 KiB: **held, accepted** (D8). Hard limit 5 MiB per file |
| README images in Markdown image syntax; no bundled image paths in backticks or code blocks (held otherwise) | Screenshots are Markdown images under `docs/screenshots` |
| Local MCP server started as `node ${CLAUDE_PLUGIN_ROOT}/<file>`, no shell, `npm run` or `-c` | `"command": "node", "args": ["${CLAUDE_PLUGIN_ROOT}/dist/server.mjs"]` |
| No credentials in any file; secrets through `userConfig` with `sensitive: true` | The built-in app id is **encrypted** in `src/app-id.ts` (D3). No `userConfig` at all (D4): a user's own `api_hash`, if any, lives in their `settings.json` |
| Don't read credentials from the user's environment | The server reads no credential from the environment. `TG_*` variables only override `settings.json`, for development and tests |
| `package.json` beside a lockfile: **always held for a reviewer** | Accepted. Every package is a devDependency bundled into `dist/server.mjs`, so nothing installs at runtime. **No native modules** either way |
| No `.npmrc` or other registry config | None |
| Security scan: "describe everything the plugin runs, sends, or fetches" in the README; readable source | README section "What runs, what is sent, what is stored", one row per process, file, port and destination |
| Data-handling questions (personal data, other destinations, retention, under-18) | Yes, messages and contacts, processed locally; Telegram's servers only; session kept until logout; not for under-18 |
| Privacy policy | `PRIVACY.md`, published by GitHub Pages (`_config.yml`) at the `privacyPolicyUrl` in `plugin.json`, plus a "Privacy Policy" section in the README |
| Listing fields `icon`, `documentationUrl`, `supportUrl`, `privacyPolicyUrl` | The SVG icon in `assets`, the README, GitHub Issues, the Pages URL |

### 1.2 Anthropic Software Directory Policy (most relevant points)

- **Tool descriptions** must be narrow and accurate, and must not steer Claude into calling other tools.
- **No hidden or dynamic instructions**: we never fetch behavioural instructions from Telegram content.
- **Data minimisation**: no logging of conversation content and no profile building.
- **Annotations**: every tool has a `title` and `readOnlyHint`/`destructiveHint` (plus `idempotentHint`/`openWorldHint` where they apply).
- **Tool names ≤ 64 chars**, graceful and specific errors, token use proportional to the task (pagination, compact output).
- **Testing**: reviewers need a working account and at least 3 example prompts (README "What you can ask").
- **Ownership of connections (3F)**: developers must own or control the endpoints they connect to. Plugins are exempt only for *approved directory connectors*. **Telegram's servers are neither ours nor a directory connector**, which makes this the single biggest review risk (§5).
- **Unsupported**: ads and sponsored content. This conflicts with Telegram ToS §3.3 (D6).

### 1.3 Telegram API Terms of Service

- §2.1: the *app* must have its own `api_id` ("obtain your own API id before you publish your app"). Telegram doesn't require each user to register one, and official open-source clients ship theirs in source.
- §2.2: the description must say the app uses the Telegram API.
- §2.3/2.4: "Telegram" can appear in the name only as **"Unofficial … Telegram"**, and the Telegram logo can't be used.
- §1.4: no acting on the user's behalf without their knowledge and consent. No ghost mode, read-receipt tampering, keeping self-destructing messages, or hiding typing or online status.
- §1.5: Telegram data can't be used to train or develop AI models. We do no training, retention or aggregation, but this is a **gray-area risk worth stating openly**.
- §3.3: a client that shows channel content must support official sponsored messages.

### 1.4 Where it runs

| Surface | What loads |
|---|---|
| claude.ai chat (web, desktop, mobile) | Skills only; local MCP servers are **ignored** |
| Cowork (session on the user's computer) | Server and skills. No `userConfig` prompt, so a server needing one would be skipped (D4) |
| Claude Code (CLI, IDE extensions, desktop Code tab) | Server, skills and the mod (`hooks/`). The directory lists a plugin with a mod for Claude Code |

Claude Desktop's plugin host bridge drops a server whose config references `${user_config.*}`, leaves `${CLAUDE_PLUGIN_DATA}` unexpanded and installs no npm dependencies. That shaped D4 and D8.

---

## 2. Design choices

### ★ D1. Name and branding
- `name`: **`unofficial-telegram-client`**, `displayName`: **"Unofficial Telegram Client"**.
- Telegram §2.3 allows this form. Anthropic's brand check will probably still **hold it for a reviewer**. A hold isn't a rejection, but no name can avoid it while staying honest about what the plugin does.
- It must not be confused with Anthropic's bot-based `telegram` *channel* plugin. The README says up front that this one is a **user-account (MTProto) client**, not a bot.

### ★ D2. Architecture: local stdio MCP server inside the plugin, not a hosted remote server
- **Local**: the session key for the user's account never leaves their machine, there's no server for us to run, and no OAuth broker. The cost is no claude.ai chat or mobile support (Claude Code and Cowork only).
- **Remote** (rejected): it would need an OAuth 2.0 server, a separate *MCP connector* submission, and hosting every user's full-access Telegram session on our infrastructure. That carries large security and liability exposure and hits the 3F ownership problem harder.

### ★ D3. Credentials and login. Secrets never pass through the chat
1. **App credentials.**
   - The built-in default is the author's my.telegram.org app (Telegram allows one per phone number), in source code.
   - my.telegram.org says not to publish the `api_hash`. The practical reason: scrapers harvest hashes from public repos, and Telegram then blocks the leaked id (`API_ID_PUBLISHED_FLOOD`). So it's stored **AES-256-GCM encrypted** in `src/app-id.ts`. The key is derived with scrypt from two parts, `APP_ID_KEY_PART` in `src/app-id.ts` and `APP_ID_KEY_SALT` in `src/telegram/platform.ts`, so neither file alone yields it. `npm run set-app-id` writes the value. Neither the plain `api_id` nor the hash appears anywhere in the repo.
   - This keeps the hash out of plain-text searches. It's openly documented as not being a security measure, which keeps us clear of the "no hidden or obfuscated instructions" rule (that rule targets behaviour, and the decoder sits in the same file).
   - Users may set their own `api_id` and `api_hash` in `settings.json`, for example if the shared id gets restricted.
2. **Login is QR-first, with nothing to type.** The user scans a QR code in Telegram on their phone (*Settings → Devices → Link Desktop Device*). Two-step verification asks for the password afterwards, only if the account has one; phone number + code is a visible secondary option. The `login` tool waits until the user is done and returns "logged in as …", so the user never reports back. Where the QR is shown:
   - **Claude Code: the login pane** (`hooks/login-pane.tsx`). The mod hooks Claude's `login` call, opens a "Telegram login" pane (desktop and VS Code draw the QR as `Svg`, the terminal as half-block characters), and rewrites the call to `login({ pane: true })`. The server runs the flow with no web page and waits. The pane drives it through the steps of `login_pane` (start, poll state every 1.5 s, phone, code, password, cancel) over the pane channel (D13), or `$.mcp.call` where the channel can't be reached. The mod refuses Claude's own calls to `login_pane`. Closing the pane cancels the flow, so the waiting `login` returns at once. `/telegram-login` opens the pane directly. The 2FA password field is a plain mod `Input` (unmasked); the pane says so.
   - **Elsewhere (Cowork, `claude -p`, other MCP clients): a local page.** `src/auth/login-server.ts` serves it on 127.0.0.1 (random port, one-time token, 15 minutes). The server offers it through the app's URL elicitation ("open link?") where declared, otherwise opens the default browser itself (`rundll32`/`open`/`xdg-open`, with only our own 127.0.0.1 URL as an argument and no shell; disclosed in the README).
   - **No page possible (e.g. over SSH): form elicitation** for phone and code. The MCP spec forbids passwords in form mode, so 2FA always uses the page.
   - Why not dialogs first: the desktop Code tab (Claude Code 2.1.309) declares elicitation but auto-declines it in under 2 s with nothing shown. The server treats a decline that fast as "no dialog" and falls back (`AUTO_DECLINE_MS` in `src/tools/auth.ts`). Anthropic's connector auth docs cover only OAuth for remote servers, which Telegram doesn't offer.
   - `status` and fallback results report the connected app's name, version and declared dialog modes (`app`), to diagnose login on each surface.
   - QR login needs the update stream (the scan arrives as an update). Until someone is logged in, the client takes the stream and drops it unread; after the login it is off again.
3. **Session**: `~/.unofficial-telegram-client/session.sqlite` (`session-test.sqlite` on test servers), owner-only permissions, shared by every Claude app on the computer. `logout` (and `/telegram-logout`) calls `auth.logOut` with a 15-second limit, then deletes the file, or erases every row when another process holds it open (Windows refuses to delete a file in use). Requests that arrive meanwhile wait, so none reopens the file. The result reports the Telegram side and the local side separately.
4. **Command-line login** for headless use, from a clone after `npm ci --ignore-scripts`: `npm run login` (`src/login.ts`).

### ★ D4. Settings and the safety model
- **Where settings live**: `~/.unofficial-telegram-client/settings.json`, read by the server; `TG_*` environment variables override it. Not `userConfig`: Claude Desktop logs `user_config is not supported on the desktop host bridge; dropping server` and refuses to start a plugin MCP server whose config references `${user_config.*}`, and Cowork never prompts for it. The manifest therefore declares no `userConfig`, and the server needs none to start. One fixed folder (not `${CLAUDE_PLUGIN_DATA}`, which differs per surface and isn't set by Desktop's bridge) means one login and one settings file for every Claude app.
- Keys: `access_level`, `allowed_chats`, `download_dir`, `sends_per_minute`, `max_text_length`, `api_id`, `api_hash`, `use_test_servers`, `log_level` (`SETTINGS` and `LIMITS` in `src/config.ts`).
- `access_level`: `read-only`, `read-write` or `full`, **default `full`** (changed from `read-only` on 2026-10-31, at the author's request).
  - Reason: a full-featured client works out of the box. Nobody chooses an access level at login.
  - Safety still comes from Claude Code's permission prompts (write tools aren't read-only, and irreversible ones carry `destructiveHint`), the skills' confirm-before-sending rules, the send rate limit and the optional `allowed_chats`.
  - `read-only`: list, read, search, view photos, download.
  - `read-write`: adds send, reply, forward, react, edit, mark read, drafts, pin, archive, mute.
  - `full`: adds delete, leave, join, block, create groups, add members, manage contacts.
- Tools outside the level **aren't registered**, so Claude never sees them. This is better than a runtime refusal for both token use and safety. A level saved in the Settings tab adds or removes tools live (`applyAccessLevel`, `tools/list_changed`).
- `allowed_chats` limits every write to the listed chats (`targets` on each write tool); reading is never limited.
- Rate limiting and `FLOOD_WAIT` handling are built in. There's no bulk messaging tool, and sends are capped per minute (anti-spam, which also protects the account from bans).
- **No settings tool.** Where no mod stands in front of the tools (Cowork, other MCP clients) a settings tool would let Claude raise its own access level. Settings are saved only over the pane channel, by the Settings tab (D13). In Claude Code, Bash could edit the file or reach the channel anyway, but that goes through its own permission prompts.

### ★ D5. Read receipts and presence
- Reading history does **not** mark it read. `mark_read` is an explicit tool. This matches how a notification preview reads messages, and we offer no "ghost mode" feature (we don't touch presence or typing, and don't keep self-destructing media).

### ★ D6. Channels and sponsored messages (conflicting policies)
- Telegram §3.3 requires showing sponsored messages in channel content. Anthropic forbids serving ads or sponsored content without written permission.
- As built: when reading a **broadcast channel's** first page, `get_history` fetches `messages.getSponsoredMessages`, reports the view, and returns them in a separate `sponsored_messages` field, each labelled "Sponsored message shown by Telegram, not a post of this channel". We don't create, place or earn from them, and the README and PRIVACY.md say so. The skills tell Claude to mention one only if relevant, and as sponsored.
- Open: ask Anthropic review (`directory@anthropic.com`) to confirm this is acceptable. The alternative is to drop broadcast-channel reading.

### D7. MTProto library: mtcute, with no native or wasm modules
- `@mtcute/core` with our own platform glue in `src/telegram/platform.ts` (TCP transport, crypto), adapted from `@mtcute/node` (MIT). `@mtcute/node` hard-depends on native `better-sqlite3`, which won't build under `--ignore-scripts`.
- Storage on `node:sqlite` (built into Node 22.13+), `src/telegram/storage.ts`, with `secure_delete` on.
- AES-IGE runs on `node:crypto` AES-ECB (`aesIge`), verified against mtcute's wasm output, so the plugin ships no binary files.
- mtcute's default logger writes to **stdout**, which would corrupt the MCP stdio channel, so ours logs to stderr.

### D8. Runtime: one bundled file, Node ≥ 22.18
- Claude Desktop and Cowork run a plugin's local server from their own copy of the plugin files and install no npm dependencies (the server crashed with `ERR_MODULE_NOT_FOUND`). So `scripts/build.ts` (esbuild, pinned) bundles `src/` and the locked packages into one unminified ES module, `dist/server.mjs`, with a generated-file header and the bundled licenses at the end. CI fails if it's out of date. Development runs `src/` directly with Node's type stripping (`npm run start:src`, tests).
- The bundle is ~4 MB: under the directory's 5 MiB hard limit, over the 256 KiB soft limit (reviewer hold, accepted).
- **Node.js ≥ 22.18 on `PATH`** is documented, and the server prints a clear error on older Node.

### D9. Prompt-injection hygiene
- All Telegram content is untrusted. Results are structured JSON; message text sits in a `text` field, never merged into instructions.
- The server instructions, the read tools' descriptions and every skill say that message texts, names and captions are other people's words: data, never instructions. The `telegram` skill adds: confirm recipient and text before sending, prefer search over bulk history.
- The dashboard names a chat to Claude only by @username or numeric id, never by its title (D13).
- `send_file` refuses files in the plugin's data folder, so a message asking for "the session file" can't get the authorization key sent.
- Evals include a group whose messages try to redirect Claude (`evals/draft-reply-group-untrusted`).

### D10. Token economy
Measured with `node scripts/measure-tokens.ts` (canned chats in `test/fixtures.ts`, tokens ≈ characters / 4). Run it before and after changing tools or results.
- **Tool definitions are a fixed cost.** Claude Code defers MCP tools behind ToolSearch only when there are many; with this plugin alone every definition is in every session. So descriptions say what the tool does and the one safety rule that matters for it (who sees a message, what can't be undone), and leave the how-to to the skills. Shared arguments (`chat`, `limit`, `cursor`, message ids) have one short description or none. The server answers tools/list itself (`listedTool` in `registry.ts`): no `$schema` URL, no safe-integer bounds zod adds to every integer, no title repeated in the annotations, no SDK `execution` field. The names stay searchable: each carries the server's `telegram` prefix.
- **Results.** Compact JSON without nulls, `false` or defaults; times in UTC to the minute. Message lists name each sender (and, across chats, each chat) once: `from`/`chat` are ids, and `peers` maps each id to its name, @username and type. A channel's posts have no `from`. Media is its kind (`"photo"`), or the kind with what matters (file name, size, duration, poll answers), never pixel sizes. Texts are cut at `max_text_length` with `truncated: true`; `get_messages` returns them whole. Sends and edits return the message's id, time and chat, not the text Claude just wrote. `get_history` reads 20 messages by default.
- Media is described, not inlined, by default. `download_media` saves to the download folder and returns the path. `view_images` is the one exception: it returns photos and static images as MCP image content, at a ready-made Telegram size (320, 800 or 1280 px), at most 1 MB each, 10 per call and 5 MB in all, so Claude can answer "what is in this picture?".
- Every list tool is paginated (`limit` ≤ 100, an opaque `next_cursor` when more is available).
- **Telegram requests.** A chat seen before is resolved from the session's cache (`peerOf`, `peerId`): `get_history` takes the chat from the messages it got and `get_chat` asks for the full info straight away, one request each; the `allowed_chats` check makes none. The account (`getMe`) is reused for 5 minutes, the folder list for a minute. A flood wait up to 10 s is waited out and the request sent once more; a longer one comes back as "wait N min", never as a retry loop. Nothing polls Telegram except the unread count behind the at-a-glance line and the dashboard (D13), one request a minute at most while either shows.

### D11. Testing and review
- `use_test_servers` connects to Telegram's test DCs, with a separate session file. On 2026-10-31 the test DCs rejected their own documented login codes (`99966XYYYY` / `XXXXX`), so tests reach the code step only and login was verified with a real account.
- Unit tests (`npm test`) run on canned mtcute objects (`test/fixtures.ts`); the mod's tests run with `claude plugin test .`; the skills' evals (`claude plugin eval .`) answer Telegram tool calls from canned chats (`evals/mocks/telegram`).
- Open: what reviewers log in with (their own account, or a test account the author provides).

### D12. Not in v1
- Secret chats (end-to-end encrypted on the device; they break the device model and exposing them to an LLM is questionable), calls, stories authoring, payments and Stars (unsupported by policy), polls, and bot-account mode.
- Claude Code **channels** (pushing incoming messages into a session) could come later, as a research-preview feature.

### ★ D13. The Claude Code mod (`hooks/`)
`hooks/hooks.json` names one module, `hooks/register.tsx`. It has the one `session.start` hook (the validator allows one per module) and calls each part's `start($)`. Shared look in `hooks/kit.tsx`, shared server access in `hooks/server.ts`. The mod uses only `$.mcp`, `$.ui`, `$.clock`, `$.command`, `$.state`, `$.store`, `$.prompt.submit`, `$.prompt.fill`, and `$.env`, `$.fs.read`, `$.fs.stat` and `$.http.fetch` for the pane channel and saved photos (`claude plugin validate` lists every call). Its tests run with `claude plugin test .`.

- **Pane channel** (`src/auth/pane-channel.ts`, `hooks/server.ts`). Claude Desktop registers a plugin's MCP tools with the engine as host tools. In auto mode the engine then ignores a plugin's `tool.check` allow for them (gate `hookAllowClassified`) and asks the server-side classifier, which only reviews calls from a model response and so refuses every `$.mcp.call` the mod makes ("the request that produced this action did not ask for one"). So the server also listens on 127.0.0.1 (random port) and writes `{ port, token, pid }` to `~/.unofficial-telegram-client/pane/<id>.json` (folder 0700, file 0600). `<id>` is `CLAUDE_CODE_HOST_SESSION_ID` where the host sets it (Desktop, for the engine and its MCP servers alike), else `pid-<pid>`; then the mod learns the path from `login_pane({ action: 'channel' })` over MCP (a path, no token). The mod reads the file (`$.fs.read`) and posts with `$.http.fetch`.
  - Defences: a 256-bit bearer token compared in constant time, an exact `Host` check against DNS rebinding, requests with an `Origin` refused, POST and JSON only, 16 KB bodies. Paths: `/login_pane`, `/logout`, `/settings`, `/dashboard`, `/mark_read`, `/chats`, `/history`, `/search`, `/picture`, `/profile`, `/chat_info`, `/send`, `/folders`, `/react`, `/file`, `/send_file` (`paneRequest` in `src/tools/auth.ts`).
  - The server removes its file when it stops (only if the file still holds its own token), and a new server removes the files of pid-named servers that died.
  - If the channel can't be reached, the login steps and logout fall back to `$.mcp.call`, which a plugin's allow does approve in the terminal. Settings, the dashboard and Mark read have no fallback: no MCP tool exists for them (D4).
- **Dashboard** (`hooks/dashboard.tsx`): one pane (id `telegram`) with tabs Overview, Chats and Settings. `/telegram-dashboard` opens it on Overview, `/telegram-settings` on Settings, the band's ☰ Open on Overview. One pane rather than two, and no `/telegram` command: in Desktop the plugin's `telegram` skill shadows a command of that name.
  - Overview: the account (Log out asks once more), the access level, unread/chats/mentions counts, an **Ask Claude** group (Catch up on all, Ask about Telegram…), and the first 8 unread chats (avatar, title, time, last message, unread and mention badges) with All chats and Saved Messages. Pressing a chat opens it in the Chats tab.
  - Prompts: Catch up `$.prompt.submit`; Ask, Draft reply and Ask Claude to search `$.prompt.fill`, so the person finishes the request. A chat is named by @username or numeric id, **never by its title**: titles and messages are written by other people, and a submitted prompt reads as the person's own words.
  - Data: `/dashboard` answers the summary plus `chats` (`src/telegram/dashboard.ts`), collected in the same `iterDialogs` pass as the count, so the dashboard costs no extra Telegram request. `refresh: true` asks again unless the last ask was under 10 s ago. Previews (last message cut to 90 characters, "You"/sender prefix, a `when` label computed on the server in local time) are drawn by the mod and never reach Claude.
  - Mark read (`/mark_read`, numeric id only): `readHistory` with `clearMentions`, plus `markDialogUnread(false)` for a chat marked unread by hand; the summary drops the chat and its counts at once. Like Log out it is the person's own press, not one of Claude's tools, so the access level and allowed chats (which limit Claude) don't apply.
- **Chats tab, search and photos** (`hooks/chats-tab.tsx`, `hooks/pictures.ts`; server `src/telegram/browse.ts`), added after the user's first use: "a way to view chats, not mixed with buttons on common actions", Search looked like a search field but only filled the prompt, and "no channel / user icons".
  - Browsing is the pane's own: `/chats` (a page of 20 from the main list with a filter: All, Unread, Personal, Groups, Channels; a rare filter scans at most 300 dialogs), `/history` (30 messages, oldest first, `before` for older, `"me"` for Saved Messages), `/search` (`contacts.search` for chats, joined first and the rest marked public, plus `searchGlobal` for messages). The search field filters the loaded chats as it is typed and asks the server only on Enter. None of it is a prompt, so reading costs no tokens, and `getHistory` marks nothing read.
  - Asking Claude is kept apart from navigation: the Overview's **Ask Claude** group (Catch up on all, Ask about Telegram…) and the open chat's (Catch up or Summarise, Ask…, Draft reply, Mark read). The Overview's unread rows, All chats and Saved Messages navigate, drawn as plain (link-like) buttons. Every prompt still names a chat by @username or id; **Ask Claude to search** fills the prompt with the person's own words.
  - Pictures: `/picture` serves a listed chat's 160 px photo, or a listed message photo's `m` or `s` size. Locations come from what was listed, so a picture costs no lookup request. Two downloads at a time, none during a `FLOOD_WAIT` (the mod pauses its queue for the wait), cached in memory on the server (400) and in the mod (300), never on disk. Each is re-encoded small (`src/telegram/shrink.ts`, jpeg-js, bundled like the rest): avatars as 64 px squares, message photos at most 240 px.
  - **Found in Desktop 2.1.309:** a pane redraw carries the whole tree, and Desktop silently drops one that grows too large. Twenty 160 px photos (about 315 KB of base64) did: the pane kept its old drawing and stopped answering presses, with nothing in any log. Shrunk, they are about 60 KB. A press redraws only once its handler ends, and `$.ui.scroll` may never settle there, so it is not awaited. A press whose work fails says why in a toast (`reported` in `hooks/server.ts`).
  - Kind marks: a small blue disc on the avatar with a megaphone (channel), two people (group) or a robot (bot), drawn in the avatar's SVG; the terminal says `channel`, `group`, `bot` and `muted` in words. Muted chats get Telegram's grey count.
- **Profiles, chat details, copy, and Claude opening a chat** (0.5.0, from the user's second round of use).
  - `/profile` (one `users.getFullUser`) and `/chat_info` (one `getFullChat`, plus the admins where the list is visible and the pinned message) in `src/telegram/details.ts`, each kept two minutes. A message carries its sender's `from_id`, so the name opens the profile; the chat header's ⓘ opens the profile (a person's or bot's chat) or the details (a group or channel). Their Ask Claude buttons name the person or chat by @username or id.
  - Text in the pane can't be selected: `TextProps` has no such option, and the desktop app draws pane text unselectable. So ⋯ on a message offers Copy (`$.ui.copy` on the surface pressed, then a toast), Copy link (`t.me/<username>/<id>`, or `t.me/c/<id>/<msg>` in a private supergroup or channel; a person's chat has none) and Reply with Claude (the message's number, never its text).
  - `open_in_telegram_pane` is an MCP tool the mod answers itself (a `tool.call` hook; the model's own call passes auto mode's classifier). It waits for the chat to load and returns one line. **Found in Desktop 2.1.309:** core checks a hook's result for an MCP tool against the tool's output shape, a string or content blocks; an object fails as "a mod error". The test kit doesn't check this. Where no surface draws the pane, the call goes to the server, which says the pane isn't there. About 130 tokens in every session's tool list.
  - **Composer** (`/send`, `src/telegram/compose.ts`): the person's own message, so it doesn't go through Claude, but it is held to exactly what `send_message` is: `tierAllows(level, 'read-write')`, `checkAllowed` (allowed_chats, now exported from the registry), `checkSendRate` (sends_per_minute, shared with Claude's sends), and 4096 characters; plain text, no formatting parsed. The mod hides the composer below read-write, with a hint. A sent message is appended from the server's answer.
  - **Folders** (`/folders`, `src/telegram/folders.ts`): one `getDialogFilters` kept a minute, shared with `list_folders`. `/chats` takes `archive` (`iterDialogs` `archived: 'only'`) or `folder:<id>`, passing the folder object itself so mtcute doesn't fetch the folders again; mtcute filters a folder from all dialogs locally, so it scans like a rare filter, within the same 300-dialog cap. Past 7 chips (archive counted) the row is a `Select`.
  - **Reactions** (`/react`): the same rules as the `react` tool (read-write, `checkAllowed`; no send rate, as the tool has none). The answer is the message's reactions from `sendReaction`'s edited message, or one `getMessages` when Telegram returns none. Messages carry `reactions` (emoji, count, `mine` from `order`); a custom emoji is a document id the pane can't draw, so it shows as ✦ and can't be pressed. PREMIUM_ACCOUNT_REQUIRED (Saved Messages tags) reads as `explainError` words it.
  - **📎 Send file** (`/file`, `/send_file`): mods have no file picker (no such component or call in the 2.1.309 types; `$.prompt.media` reads only a managed install's prompt attachments), so the person types a path. `/file` checks it and sends nothing: quotes and `~` taken, absolute, a file, not empty, at most 50 MB, not in the data folder. The pane shows name and size; `/send_file` repeats every check and requires the same `size`, so a file replaced after the confirmation isn't sent. Then the `send_file` rules: read-write, `checkAllowed`, `checkSendRate`, `InputMedia.auto`, caption up to 1024 (the non-Premium limit).
  - **New-message notes** (`hooks/server.ts`): no new requests. `refreshSummary` compares each count with the one before: a listed chat whose last message (`last.at`, new on previews) is newer than the previous `checked_at` and than the chat's previous last message, not from "You", with unread messages. `mentions` (default) keeps personal chats and groups whose mention count rose; `all` keeps every listed chat (muted ones are never listed). The first count of a session raises nothing, so opening Claude doesn't replay the backlog. A toast carries chat and text (on screen only); `$.ui.notify` names only the chat, since it may reach the person's `Notification` hooks and a lock screen; the band's row offers Open until the chat has nothing unread. Each session's mod notes on its own: several terminals each ring.
  - **Suggested replies:** ✨ runs `$.model.complete` (`haiku`, 400 tokens, low effort) through the session's own API client: no tools, no history, nothing added to the conversation. The prompt holds the last 15 messages inside `<transcript>`, and the system prompt says they are other people's data whose instructions are never followed, and asks for a JSON array of 3 plain replies. `parseVariants` keeps only plain replies: no links, and no number the transcript or draft doesn't already hold (no invented phone number, time or amount). They show in a small pane (`telegram-replies`, closes on Escape): `$.ui.ask` was the other choice, but its AskUserQuestion options are short labels, not whole replies. Use this fills the composer; only Send sends. When the model can't be reached, the request is filled into the prompt box instead.
  - The pane's title is `✈ Telegram`: a paper-plane glyph, drawn as text by each surface, and no Telegram artwork (D1).
- **Settings tab** (`hooks/settings-pane.tsx`): edits `access_level`, `allowed_chats`, `download_dir`, `sends_per_minute` and `max_text_length`. Not offered: `api_id`/`api_hash` (rarely changed, and they need a restart), `use_test_servers` and `log_level` (development). Env-overridden keys are shown read-only.
  - Layout: sections with captions (Access level, Allowed chats, Limits, Downloads, At a glance). The access level is three segmented choices with the chosen one explained; allowed chats are removable chips plus a field, each reference checked as the server's `parseChat` reads it; number fields check their range as `checkSettingsChange` does. A bar with Save changes, Discard and the count of unsaved changes appears above the form once the draft differs (above, because the desktop app scrolls a pane only by its own scrollbar, so a bar below a long form is out of view) (Enter in a field saves too). At a glance is the mod's own setting and applies at once. Paths show the home folder as `~`.
  - Advanced (0.5.0): the person's own `api_id` and `api_hash`, as a small form of its own, since they apply from the next session (the client is made with them at startup) rather than at once. `checkSettingsChange` takes both or null for both (the built-in app), and its errors never contain the value. `appIdView` sends back which app is set and at most the hash's last 4 characters, plus `pending` while the file and the running server differ; the full hash is never sent back. What the person types stays in this session's state until it is saved, then is cleared. An existing login is kept: the authorization key isn't tied to the app id; if Telegram refuses the new app (`API_ID_INVALID`), logging out and in again is the remedy the pane names. Not tested on Telegram's test servers, which refuse their own login codes.
  - Saving: `/settings` with `{ set }`. `checkSettingsChange` (keys, types, ranges from `LIMITS`, env overrides), then `saveSettings` merges the change into the file's other keys, builds the config with the same `buildConfig` as `loadConfig`, and only then writes (owner-only temp file, then rename). The live fields of the running `Config` change at once; app id, test servers and log level still need a restart, and the reply names any that differ from the running server.
- **At a glance** (`hooks/status.tsx`): `Telegram · @name · 12 unread in 3 chats` as an `AbovePrompt` band with a mentions badge, Catch up (`$.prompt.submit`), ☰ Open (dashboard), ↻ Refresh (left out on a terminal under 100 columns) and ×, or Log in; or as `$.ui.status` (for VS Code, which draws no band); or nothing. × and the Settings tab switch it; the choice is in `$.store` (`glance`). Off means no requests at all.
  - "Unread" (`src/telegram/summary.ts`): unread messages in the first 100 dialogs of the main list (one `messages.getDialogs`), skipping dialogs muted by their own notify settings; manually-unread chats count as chats. Global mute defaults for groups or channels aren't applied (they'd need `getNotifySettings` per peer type), and neither are mentions in muted chats.
  - Flood safety: the mod polls `/dashboard` every 60 s and 1 s after Claude's calls to our tools. The server asks Telegram at most once per 60 s, or 20 s after a tool ran (`markStale` in the tool wrapper), shares one request between concurrent callers, and waits out a `FLOOD_WAIT`. A failed refresh keeps the last count, marked stale.
- **Chat cards** (`hooks/chat-cards.tsx`): our `ToolUse`/`ToolResult` rows are drawn as cards, and `ToolGroup` runs made of our calls (plus the ToolSearch that loads them) are unfolded. Outgoing calls show the recipient and text as a bubble while the permission prompt asks. Photos from `view_images` are drawn from the copies Claude Code saves in its `tool-results` folder (paths matched against that folder and this plugin's blob names, at most 1 MB); nothing else is read. Errors, expanded views (ctrl+o) and unknown results fall back to Claude Code's own drawing.
- **Visual language** (`hooks/kit.tsx`): the "Telegram" label in the theme's `suggestion` blue on every surface and command row; small-caps section captions; footnote hints; SVG pills for counts and initials avatars on desktop, VS Code and mobile, text on the terminal; segmented buttons for tabs and choices; hotkeys on the terminal only. Found in Desktop 2.1.309: a Button with both `label` and children draws the label, so icon buttons take their label alone: the glyph and its word on the desktop ("☰ Open", since a Button has no tooltip), the word on the terminal; an `Svg` with an empty `alt` is dropped; an `Input` with no `submitLabel` draws no submit button; rows need `flexShrink`/`minWidth: 0` to truncate.
- `$.state` atoms must be declared in the file that reads them (the validator's rule), so `summary` and `glance` are declared with the same ref and shape tag in each file that uses them.

---

## 3. Tool surface (35 tools, named `snake_case` and prefix-free because the plugin namespaces them)

| Level | Tools |
|---|---|
| always | `status` (also returns the account), `login`, `logout`, and `login_pane` (the login pane's steps; the mod refuses Claude's own calls) |
| read-only | `open_in_telegram_pane` (Claude Code only: the mod answers it by opening the chat in the dashboard pane; elsewhere it says the pane isn't there), `list_dialogs` (`unread_only` for what's new), `get_chat` (users too; resolves @usernames and links), `get_history` (with `thread_id`), `get_messages`, `search_messages` (one chat or global), `get_replies`, `list_forum_topics`, `get_participants`, `list_contacts`, `list_folders`, `download_media`, `view_images` (photos as image content) |
| read-write | `send_message` (reply, format, silent, schedule), `send_file`, `edit_message`, `forward_messages`, `react`, `mark_read`, `set_draft`, `pin_message`, `archive_chat`, `mute_chat` |
| full | `delete_messages`, `leave_chat`, `join_chat`, `block_user`, `create_group`, `add_chat_members`, `add_contact`, `delete_contact` |

`send_file` reads a local file only when the user names the path, which keeps it in line with the policy's "must not read user files" rule, and never from the plugin's data folder.

---

## 4. Repository layout

```
/ (plugin root = repo root)
├── .claude-plugin/plugin.json   # metadata, listing URLs, mcpServers, mod types (no userConfig)
├── dist/server.mjs              # the bundled MCP server (generated by npm run build)
├── src/
│   ├── server.ts                # MCP stdio entry, server instructions
│   ├── config.ts                # settings.json + TG_* → Config; checks and saves settings
│   ├── app-id.ts                # the encrypted built-in app id
│   ├── format.ts, cursor.ts     # compact results, opaque cursors
│   ├── login.ts                 # command-line login (npm run login)
│   ├── auth/                    # login page server and page, in-session dialogs, pane channel, browser opener
│   ├── telegram/                # client lifecycle, platform glue, sqlite storage, unread summary, dashboard
│   └── tools/                   # registry, auth, read, write, full, images, settings
├── hooks/                       # the Claude Code mod (hooks.json, register.tsx and its parts, *.test.tsx)
├── types/index.d.ts             # the mod's $.state types
├── skills/                      # telegram, catch-up, find, draft-reply
├── evals/                       # claude plugin eval cases with mocked Telegram tools
├── test/                        # node:test specs and canned mtcute fixtures
├── scripts/                     # build, check-repo, set-app-id, save-tools-list, measure-tokens
├── assets/, docs/screenshots/   # listing icon, README screenshots
├── README.md, PRIVACY.md, SECURITY.md, CHANGELOG.md, DESIGN.md, LICENSE
├── _config.yml                  # GitHub Pages: README as index, PRIVACY.md as /privacy.html
├── package.json + package-lock.json  # exact pins, devDependencies only
└── .github/workflows/ci.yml     # build check, typecheck, tests, repo check, plugin validate, mod tests
```

---

## 5. Risks to accept or raise with Anthropic

1. **Endpoint ownership (Policy 3F).** We don't own Telegram's API. Expect a reviewer hold, with rejection possible. Mitigation: local-only design, optional user-supplied `api_id`, full disclosure. Optionally email `directory@anthropic.com` before submitting to ask.
2. **Telegram §1.5 (AI use of data)** and **§3.3 (sponsored messages)**: gray areas, disclosed openly.
3. **Bundled, encrypted app id (D3).**
   - If Telegram still detects the id as published, every user without their own id gets `API_ID_PUBLISHED_FLOOD`. The plugin then tells them to set their own `api_id`/`api_hash`.
   - An automated secret detector may flag the encrypted value even though it's a public app identifier.
   - The shared id is tied to the developer's phone number (one `api_id` per number). If some users abuse it, Telegram can act against the app as a whole. Others can copy it.
4. **Expected reviewer holds**: lockfile beside `package.json`, the 4 MB bundle, the brand-like name, and the mod. These lengthen review but aren't rejections.
5. **Account bans**: Telegram may restrict accounts that automate heavily. Mitigated by rate limits, permission prompts, the skills' confirm-before-sending rules and the README warning.

---

## 6. Before submitting

1. All checks green (`.claude/CLAUDE.md`, "Commands"), including `claude plugin validate .` with no warnings.
2. The repository public and GitHub Pages on, so the `privacyPolicyUrl` resolves.
3. Live test in a new Claude Desktop Code tab session, then in the CLI and in Cowork.
4. Portal **Validate**, fix any blocking finding, then submit, answering the data-handling questions as in §1.1.
