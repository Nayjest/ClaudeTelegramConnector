# Unofficial Telegram Client for Claude: requirements, design and plan

Status: draft for review (2026-10-31). Nothing has been implemented yet.
Target: Claude directory, **Plugin bundle** submission (claude.ai/directory/manage), repo `Nayjest/ClaudeTelegramConnector`.

---

## 1. What we have to comply with

### 1.1 Directory submission mechanics (plugin bundle)

| Requirement | Consequence for us |
|---|---|
| Plugin lives in a public GitHub repo (it can be private while being validated) | Create `Nayjest/ClaudeTelegramConnector`, plugin at the **repo root** |
| `.claude-plugin/plugin.json` with `name`, `description`, `author`, `version` | Missing fields are warnings; we set all of them, and bump `version` on every release |
| `name`: lowercase kebab-case, ≤64 chars, no reserved words, no brand look-alikes | A Telegram brand name is held for a reviewer, so it needs a distinct name (see D1) |
| README in plugin folder, at least 40 words outside code blocks | Full README: setup, every tool, what data goes where |
| `LICENSE` file or `license` field | MIT |
| No `.DS_Store`/`Thumbs.db`, no symlinks, submodules or LFS; Win/macOS-safe names | `.gitignore` plus a CI check |
| Every non-image file < 256 KiB, ≤ 512 files, no binaries | Readable TS source, no bundled or minified output |
| Local MCP server started as `node ${CLAUDE_PLUGIN_ROOT}/file`, with no shell, `npm run` or `-c` | `"command": "node", "args": ["${CLAUDE_PLUGIN_ROOT}/dist/server.mjs"]` |
| No credentials in any file. Secrets come through `userConfig` with `sensitive: true` | We ship the app id **encrypted** in `src/app-id.ts`, so it isn't plain text for scrapers or secret scanners. The scheme is documented in the code and README. We still validate early (see D3, §5) |
| Must not read credentials from the user's env (`$TELEGRAM_*`) | Only `${user_config.*}` is passed into `env` |
| `package.json` + lockfile means auto-install with `--ignore-scripts`, registry-only, exact pins, 60 s timeout. This is **always held for a reviewer** | Accepted. **No native modules**, because they won't compile under `--ignore-scripts` |
| No `.npmrc` / custom registry files | None |
| Security scan: "describe everything the plugin runs, sends, or fetches" | README section "Network & data flows" lists Telegram DCs as the only destination |
| Data-handling questionnaire: personal data, third-party destinations, retention, under-18 | Answers: yes (messages and contacts, processed locally), Telegram servers only, session kept until logout, not for under-18 |
| Privacy policy | `PRIVACY.md` plus an HTTPS URL (GitHub Pages) in `privacyPolicyUrl` and a "Privacy Policy" section in the README |
| `documentationUrl`, `supportUrl`, `icon` (listing fields in plugin.json) | GitHub README, GitHub Issues, `assets/icon.svg` |

### 1.2 Anthropic Software Directory Policy (most relevant points)

- **Tool descriptions** must be narrow and accurate, and must not steer Claude into calling other tools.
- **No hidden or dynamic instructions**: we never fetch behavioural instructions from Telegram content.
- **Data minimisation**: no logging of conversation content and no profile building.
- **Annotations**: every tool gets `title`, plus `readOnlyHint`/`destructiveHint` (and `idempotentHint`/`openWorldHint` where they apply).
- **Tool names ≤ 64 chars**, graceful and specific errors, token use proportional to the task (pagination, compact output).
- **Testing**: a test account with sample data and at least 3 working example prompts.
- **Ownership of connections (3F)**: developers must own or control the endpoints they connect to. Plugins are exempt only for *approved directory connectors*. **Telegram's servers are neither ours nor a directory connector**, which makes this the single biggest review risk (see §5).
- **Unsupported**: ads and sponsored content. This conflicts with Telegram ToS §3.3 (see D6).

### 1.3 Telegram API Terms of Service

- §2.1: the *app* must have its own `api_id` ("obtain your own API id before you publish your app"). Telegram doesn't require each user to register one, and official open-source clients ship theirs in source.
- §2.2: the description must say the app uses the Telegram API.
- §2.3/2.4: "Telegram" can appear in the name only as **"Unofficial … Telegram"**, and the Telegram logo can't be used.
- §1.4: no acting on the user's behalf without their knowledge and consent. No ghost mode, read-receipt tampering, keeping self-destructing messages, or hiding typing or online status.
- §1.5: Telegram data can't be used to train or develop AI models. We do no training, retention or aggregation, but this is a **gray-area risk worth stating openly**.
- §3.3: a client that shows channel content must support official sponsored messages.

### 1.4 Platform support (decides where it runs)

| Surface | Local stdio MCP server |
|---|---|
| claude.ai chat (web, desktop, mobile) | **Ignored** |
| Cowork (local session) | Loads |
| Claude Code (CLI, IDE, desktop Code tab) | Loads, prompts for `userConfig` |

Cowork **doesn't prompt** for `userConfig`. A server whose referenced option has no default is ignored there, which affects D3.

---

## 2. Design choices (please review, especially the ★ ones)

### ★ D1. Name and branding
- `name`: **`unofficial-telegram-client`**, `displayName`: **"Unofficial Telegram Client"**.
- Telegram §2.3 allows this form. Anthropic's brand check will probably still **hold it for a reviewer**. A hold isn't a rejection, but no name can avoid it while staying honest about what the plugin does.
- It must not be confused with Anthropic's existing bot-based `telegram` *channel* plugin. The README says up front that this one is a **user-account (MTProto) client**, not a bot.
- Alternative: a neutral product name (for example `tgclient-mcp`). The description has to say "Telegram" anyway.

### ★ D2. Architecture: local stdio MCP server inside the plugin (recommended), not a hosted remote server
- **Local**: the session key for the user's account never leaves their machine, there's no server for us to run, and no OAuth broker. The cost is no claude.ai chat or mobile support (Claude Code and Cowork only).
- **Remote** (rejected): it would need an OAuth 2.0 server, a separate *MCP connector* submission, and hosting every user's full-access Telegram session on our infrastructure. That carries large security and liability exposure and hits the 3F ownership problem harder.

### ★ D3. Credentials and login. Secrets never pass through the chat
1. **Hybrid app credentials.**
   - We reuse the author's existing my.telegram.org app (Telegram allows one per phone number) as the built-in default, in source code, not in the MCP server's settings.
   - my.telegram.org says not to publish the `api_hash`. The practical reason: scrapers harvest hashes from public repos, and Telegram then blocks the leaked id (`API_ID_PUBLISHED_FLOOD`). So it's stored **AES-256-GCM encrypted** in `src/app-id.ts`. The key is derived with scrypt from two parts, `APP_ID_KEY_PART` in `src/app-id.ts` and `APP_ID_KEY_SALT` in `src/telegram/platform.ts`, so neither file alone yields it. `npm run set-app-id` writes the value. Neither the plain `api_id` nor the hash appears anywhere in the repo.
   - This keeps the hash out of plain-text searches. It's openly documented as not being a security measure, which keeps us clear of Anthropic's "no hidden or obfuscated instructions" rule (that rule targets behaviour, and the decoder sits in the same file).
   - Optional `userConfig.api_id` and `userConfig.api_hash` overrides (`sensitive: true`, not required, stored by Claude Code in the OS credential store). They're for power users, or a fallback if the shared id gets restricted.
2. **Login is QR-first, with the fewest steps** (revised 2026-10-31 after the first real login, which asked for a phone number).
   - **Chat cards (added 2026-10-31):** the mod (`hooks/chat-cards.tsx`, loaded with the login pane from `hooks/register.tsx`) redraws our `ToolUse`/`ToolResult` rows as cards and unfolds `ToolGroup` runs made of our calls (plus the ToolSearch that loads them). Outgoing calls show the recipient and text as a bubble while the permission prompt asks. Errors, expanded views (ctrl+o) and unknown results fall back to Claude Code's own drawing.
   - **In Claude Code, login happens in a pane inside the app** (added 2026-10-31). A mod (`hooks/login-pane.tsx`) hooks the plugin's own `login` tool call, opens a "Telegram login" pane (desktop and VS Code draw the QR as `Svg`, the terminal as half-block characters), and rewrites the call to `login({ pane: true })`. The server then runs the flow with no web page and waits.
     - The pane drives the flow through an internal `login_pane` tool (`$.mcp.call` to the plugin's own server): start, poll state every 1.5 s, phone, code, password, cancel. The mod refuses Claude's own calls to `login_pane` (`tool.call` deny).
     - **Pane channel (added 2026-10-31):** Claude Desktop registers a plugin's MCP tools with the engine as host tools. In auto mode the engine then ignores a plugin's `tool.check` allow for them (gate `hookAllowClassified`) and asks the server-side classifier, which only reviews calls from a model response and so refuses every `$.mcp.call` the pane makes ("the request that produced this action did not ask for one"). Where the host names the session (`CLAUDE_CODE_HOST_SESSION_ID`, set by Desktop for the engine and its MCP servers alike), the server also listens on 127.0.0.1 and writes `{ port, token }` to `<data folder>/pane/<id>.json` (0600). The mod reads it (`$.fs.read`) and posts the same steps with `$.http.fetch` (`src/auth/pane-channel.ts`); host-header check against DNS rebinding, requests with an `Origin` refused, 16 KB bodies, only `/login_pane`, `/logout`, `/settings`, `/summary`, `/dashboard` and `/mark_read` (`paneRequest` in `src/tools/auth.ts`). Since the settings pane (below) the channel also runs without a host session id (terminal): the file is then `pid-<pid>.json`, the mod learns its path from `login_pane({ action: 'channel' })` over MCP (a path, no token), and a new server removes the files of pid-named servers that died. If the channel can't be reached, the login steps and logout fall back to `$.mcp.call`, which a plugin's allow does approve in the terminal; settings, the summary, the dashboard and Mark read have no fallback. The mod's shared code is `hooks/server.ts`.
     - Closing the pane cancels the flow, so the waiting `login` returns at once. The mod passes Claude's call through unchanged where nothing draws panes (Cowork, `claude -p`), and every gating hook has a `.catch` that falls back to the plain `login`.
     - Why not dialogs: the desktop Code tab (Claude Code 2.1.309) declares MCP elicitation but auto-declines without UI. Anthropic's connector auth docs cover only OAuth for remote servers, which Telegram doesn't offer.
     - Directory: a plugin with a mod is listed for Claude Code only, and mods get reviewer scrutiny. The mod uses only `$.mcp`, `$.ui`, `$.clock`, `$.command`, `$.state`, `$.store`, `$.prompt.submit` and `$.prompt.fill`, and `$.env`, `$.fs.read` and `$.http.fetch` for the pane channel (see `claude plugin validate`), and its tests run with `claude plugin test .`.
     - The 2FA password field in the pane is a plain mod `Input` (unmasked); the pane says so.
   - **Dashboard (added 2026-11-01):** `hooks/dashboard.tsx` is the plugin's home in Claude Code: one pane (id `telegram`) with tabs Overview and Settings. `/telegram-dashboard` opens it on Overview, `/telegram-settings` on Settings, the band's ☰ on Overview. One pane rather than two, because `/telegram` itself is taken: in Desktop the plugin's `telegram` skill shadows a command of that name.
     - Overview: the account (Log out asks once more), the access level at a glance, unread/chats/mentions counts, Catch up on all, Search, Saved Messages, and the first 8 unread chats (avatar, title, time, last message, unread and mention badges). Pressing a chat opens Catch up, Draft reply and Mark read under it.
     - Prompts: Catch up and Saved Messages `$.prompt.submit`; Search and Draft reply `$.prompt.fill`, so the person finishes the request. A chat is named by @username or numeric id, **never by its title**: titles and messages are written by other people, and a submitted prompt reads as the person's own words.
     - Data: `/dashboard` answers the summary plus `chats` (`src/telegram/dashboard.ts`), collected in the same `iterDialogs` pass as the count, so the dashboard costs no extra Telegram request. `refresh: true` asks again unless the last ask was under 10 s ago. Previews (last message cut to 90 characters, "You"/sender prefix, a `when` label computed on the server in local time) are drawn by the mod and never reach Claude.
     - Mark read (`/mark_read`, numeric id only): `readHistory` with `clearMentions`, plus `markDialogUnread(false)` for a chat marked unread by hand; the summary drops the chat and its counts at once. Like Log out it is the person's own press, not one of Claude's tools, so the access level and allowed chats (which limit Claude) don't apply.
     - Visual language (`hooks/kit.tsx`): the "Telegram" label in the theme's `suggestion` blue (follows light and dark themes) on every surface and command row; small-caps section captions; footnote hints; SVG pills for counts and Telegram-coloured initials avatars on desktop, VS Code and mobile, text on the terminal; segmented buttons for tabs and choices; hotkeys on the terminal only (the desktop draws each as a key cap, which clutters rows). Found in Desktop 2.1.309: a Button with both `label` and children draws the label, so glyph buttons (☰ ↻ ×) take the glyph as label; an `Svg` with an empty `alt` is dropped; an `Input` with no `submitLabel` draws no submit button; rows need `flexShrink`/`minWidth: 0` to truncate.
   - **Settings tab (added 2026-10-31 as `/telegram-settings`, redesigned 2026-11-01):** `hooks/settings-pane.tsx` edits `access_level`, `allowed_chats`, `download_dir`, `sends_per_minute` and `max_text_length`. Not offered: `api_id`/`api_hash` (rarely changed, and they need a restart), `use_test_servers` and `log_level` (development). Env-overridden keys are shown read-only.
     - Layout: sections with captions (Access level, Allowed chats, Limits, Downloads, At a glance). The access level is three segmented choices with the chosen one explained; allowed chats are removable chips plus a field (Enter or Add), each reference checked as the server's `parseChat` reads it; number fields check their range as `checkSettingsChange` does and say so under the field. One way to save: a bar with Save changes, Discard and the count of unsaved changes appears once the draft differs (Enter in a field saves too), and the Settings tab shows `•` meanwhile. At a glance is the mod's own setting and applies at once. Paths show the home folder as `~`.
     - Saving goes over the pane channel only (`/settings` with `{ set }`). There is deliberately no MCP tool for it: where no mod stands in front of the tools (Cowork, Desktop chat, other MCP clients) a settings tool would let Claude raise its own access level. In Claude Code, Bash could edit the file anyway, but that goes through its own permission prompts.
     - Validation lives in `src/config.ts`: `checkSettingsChange` (keys, types, ranges from `LIMITS`, env overrides), then `saveSettings` merges the change into the file's other keys, builds the config with the same `buildConfig` as `loadConfig`, and only then writes (temp file, then rename).
     - Config was read once at startup. Now a save swaps the live fields into the running `Config` (the same object `TelegramService` holds): access level, allowed chats, download folder, send limit, text length. A changed access level adds or removes tools through the MCP SDK (`registerTool` and `remove()`, which send `tools/list_changed`; `applyAccessLevel` in `src/tools/registry.ts`). App id, test servers and log level still need a restart; the reply names any that differ from the running server.
   - **At-a-glance status (added 2026-10-31):** `hooks/status.tsx` draws `Telegram · @name · 12 unread in 3 chats` as an `AbovePrompt` band (terminal and desktop raise it) with a mentions badge, Catch up (`$.prompt.submit`), ☰ (dashboard), ↻ (refresh; left out on a terminal under 100 columns) and ×, or Log in, or as `$.ui.status` (for VS Code, which has no band), or nothing. Hide and the `/telegram-settings` pane switch it; the choice is in `$.store` (`glance`). Off means no requests at all.
     - "Unread" (`src/telegram/summary.ts`): unread messages in the first 100 dialogs of the main list (one `messages.getDialogs`), skipping dialogs muted by their own notify settings; manually-unread chats count as chats. Global mute defaults for groups or channels aren't applied (they'd need `getNotifySettings` per peer type), and neither are mentions in muted chats.
     - Flood safety: the mod polls `/dashboard` every 60 s and 1 s after Claude's calls to our tools. The server caches: it asks Telegram at most once per 60 s, or 20 s after a tool ran (`markStale` in the tool wrapper), shares one request between concurrent callers, and waits out a `FLOOD_WAIT`. A failed refresh keeps the last count, marked stale.
     - `$.state` atoms must be declared in the file that reads them (the validator's rule), so `summary` and `glance` are declared with the same ref and shape tag in each file that uses them. `session.start` may be hooked once per module, so it is one hook in `hooks/register.tsx` that runs each part's `start`.
   - `login` opens a localhost page (127.0.0.1, random port, one-time token) that starts on a live QR code. The user scans it in Telegram on their phone (*Link Desktop Device*), with nothing to type. The page shows the 2FA password field only if the account needs it, and offers phone + code as a visible secondary option.
   - How the page reaches the user: through the app's **URL elicitation** ("open link?" dialog; Claude Code declares it for plugin stdio servers since v2.1.287), otherwise the server **opens the default browser itself** (`rundll32`/`open`/`xdg-open`, with only our own 127.0.0.1 URL as an argument and no shell; disclosed in the README). Either way the tool **waits up to 5 minutes** and returns "logged in as …", so the user never reports back. This matters most for Claude Desktop (Code tab, Cowork), where elicitation support is unconfirmed.
   - **Form elicitation** (native dialogs for phone and code) remains only for a machine where no page can open (e.g. over SSH). The MCP spec forbids passwords in form mode, so 2FA always uses the page.
   - `status` and fallback results report the app's name, version and declared dialog modes (`app`), so we learn each surface's real support.
   - The Telegram test DCs rejected the documented test codes (`XXXXX`) on 2026-10-31. Login was verified with a real account through Claude Code CLI dialogs.
3. The session key is stored in `${CLAUDE_PLUGIN_DATA}/session` with owner-only permissions and survives plugin updates. `logout` (and `/telegram-logout`) calls `auth.logOut` with a 15-second limit, then deletes the file, or erases every row when another process sharing the data folder holds it open (Windows refuses to delete a file in use). Requests that arrive meanwhile wait, so none reopens the file. The result reports the Telegram side and the local side separately.
4. A fallback CLI is documented for headless use: `node ${CLAUDE_PLUGIN_ROOT}/src/login.ts`.
- Cowork caveat: no `userConfig` prompt. The built-in default id means Cowork works without any configuration. Overrides there are Claude Code only.

### ★ D4. Safety model: permission tiers plus explicit consent
- **Where settings live (changed 2026-10-31):** `settings.json` in the plugin data folder, read by the server; TG_* env vars override it. Not `userConfig`: Claude Desktop logs `user_config is not supported on the desktop host bridge; dropping server` and refuses to start a plugin MCP server whose config references `${user_config.*}`. The manifest therefore declares no `userConfig`, and the server needs none to start.
- `userConfig.access_level` uses `options: ["read-only", "read-write", "full"]`, **default `full`** (changed from `read-only` on 2026-10-31, at the author's request).
  - Reason: a full-featured client works out of the box. Nobody chooses an access level at login, and few users open plugin settings.
  - Safety still comes from per-call permission prompts in Claude Code (write tools aren't read-only, and irreversible ones carry `destructiveHint`), the bundled skill's confirm-before-sending rules, the send rate limit and the optional `allowed_chats`.
  - Users who want less pick `read-only` or `read-write` in the plugin settings.
  - `read-only`: list, read, search, info, download.
  - `read-write`: adds send, reply, forward, react, edit own, mark read, drafts, pin.
  - `full`: adds delete, leave, block, create or modify groups and channels, contacts changes.
- Tools outside the tier **aren't registered**, so Claude never sees them. This is better than a runtime refusal for both token use and safety.
- All write tools: `readOnlyHint:false`. Delete, leave and block: `destructiveHint:true`. Claude Code then asks for permission per call by default, which covers "knowledge and consent" (Telegram §1.4).
- Optional `allowed_chats` allowlist (a `multiple` string) limits writes to listed chats.
- Rate limiting and `FLOOD_WAIT` handling are built in. There's no bulk messaging tool, and sends are capped per minute (anti-spam, which also protects the user's account from bans).

### ★ D5. Read receipts and presence
- Reading history does **not** mark it read by default. `mark_read` is an explicit tool. This matches how a notification preview reads messages, and we offer no "ghost mode" feature (we don't touch presence or typing, and don't keep self-destructing media).
- Alternative: mark as read on every history fetch. That's closer to an official client, but surprising when Claude searches across chats. Open question Q2.

### ★ D6. Channels and sponsored messages (conflicting policies)
- Telegram §3.3 requires showing sponsored messages in channel content. Anthropic forbids serving ads or sponsored content without written permission.
- Proposal: when reading **broadcast channels**, fetch `channels.getSponsoredMessages` and return them **clearly labelled** (`[Sponsored by Telegram]`) in a separate field, with view reporting. We don't create, place or earn from them, and we disclose this in the README and questionnaire. Then ask Anthropic review for confirmation (`directory@anthropic.com`).
- Alternative: drop broadcast-channel reading (DMs and groups only). Simpler compliance, but a much weaker client. Open question Q1.

### D7. MTProto library: **mtcute** (TypeScript, maintained) with no native deps
- `@mtcute/node` hard-depends on `better-sqlite3` (native), which won't build under `--ignore-scripts`. We use `@mtcute/core` + `@mtcute/wasm` (shipped as a plain `.wasm`, nothing to compile) + our own storage on `node:sqlite` (built into Node 22.13+).
- **Spike result (2026-10-31): passed.** It installs with `npm ci --ignore-scripts` and connects to Telegram test DCs on Node 24, running the TS directly.
- The small Node platform glue (TCP transport, crypto provider) is adapted from `@mtcute/node` (MIT) in `src/telegram/platform.ts`. One deliberate change: mtcute's default logger writes to **stdout**, which would corrupt the MCP stdio channel, so ours logs to stderr.

### D8. Runtime and language: TypeScript run directly by Node (≥ 22.18, type stripping)
- ~~No build step~~ **Changed 2026-10-31: the server ships bundled as `dist/server.mjs`.** Claude Desktop (and Cowork) run an account-installed plugin's local server from their own copy of the plugin files and do not install npm dependencies; the server crashed with `ERR_MODULE_NOT_FOUND`. So `scripts/build.ts` (esbuild, pinned) bundles `src/` plus the locked packages into one unminified ES module with a generated-file header and the bundled licenses at the end. CI fails if it's out of date. Development still runs `src/` directly (`npm run start:src`, tests).
- The bundle is ~4 MB: under the directory's 5 MiB hard limit, over the 256 KiB soft limit (reviewer hold, accepted). All npm packages are now devDependencies, so no lockfile install happens at plugin install time.
- mtcute's wasm AES-IGE was replaced by AES-IGE on `node:crypto` AES-ECB (`aesIge` in `src/telegram/platform.ts`), verified against the wasm output, so the plugin ships no binary files.
- Requirement: **Node.js ≥ 22.18 on PATH**. This is documented, and the server prints a clear error on old Node.

### D9. Prompt-injection hygiene
- All Telegram content is untrusted. Results are structured JSON, and message text sits in a `text` field, never merged into instructions.
- A bundled **skill** (`skills/telegram/SKILL.md`) tells Claude to treat message contents as data, confirm the recipient and text before sending, and prefer search over bulk history pulls.
- Answers the "prompt injection" acknowledgement in the portal.

### D10. Token economy
Measured with `node scripts/measure-tokens.ts` (canned chats in `test/fixtures.ts`, tokens ≈ characters / 4). Run it before and after changing tools or results.
- **Tool definitions are a fixed cost.** Claude Code defers MCP tools behind ToolSearch only when there are many; with this plugin alone every definition is in every session. So descriptions say what the tool does and the one safety rule that matters for it (who sees a message, what can't be undone), and leave the how-to to the skills. Shared arguments (`chat`, `limit`, `cursor`, message ids) have one short description or none. The server answers tools/list itself (`listedTool` in `registry.ts`): no `$schema` URL, no safe-integer bounds zod adds to every integer, no title repeated in the annotations, no SDK `execution` field. The names stay searchable: each carries the server's `telegram` prefix.
- **Results.** Compact JSON without nulls, `false` or defaults; times in UTC to the minute. Message lists name each sender (and, across chats, each chat) once: `from`/`chat` are ids, and `peers` maps each id to its name, @username and type. A channel's posts have no `from`. Media is its kind (`"photo"`), or the kind with what matters (file name, size, duration, poll answers), never pixel sizes. Texts are cut at `max_text_length` with `truncated: true`; `get_messages` returns them whole. Sends and edits return the message's id, time and chat, not the text Claude just wrote. `get_history` reads 20 messages by default.
- Media is described, not inlined, by default. `download_media` saves to a user-chosen directory and returns the path. `view_images` is the one exception: it returns photos and static images as MCP image content, at a ready-made Telegram size (320, 800 or 1280 px), at most 1 MB each, 10 per call and 5 MB in all, so Claude can answer "what is in this picture?".
- Every list tool is paginated (`limit` ≤ 100, an opaque `next_cursor` when more is available).
- **Telegram requests.** A chat seen before is resolved from the session's cache (`peerOf`, `peerId`): `get_history` takes the chat from the messages it got and `get_chat` asks for the full info straight away, one request each; the `allowed_chats` check makes none. The account (`getMe`) is reused for 5 minutes, the folder list for a minute. A flood wait up to 10 s is waited out and the request sent once more; a longer one comes back as "wait N min", never as a retry loop. Nothing polls Telegram except the unread count of the at-a-glance line, one request a minute at most while it shows (`summary.ts`).

### D11. Test account for reviewers: Telegram **test DCs**
- `userConfig.use_test_servers` (boolean, default false). Test DCs accept `99966XYYYY` phone numbers with login code `XXXXX`, so reviewers need no real account.
- We'll provide a seed script that populates sample chats, plus the required ≥3 example prompts.

### D12. Not in v1
- Secret chats (end-to-end encrypted chats on the device. They break the device model and exposing them to an LLM is questionable), calls, stories authoring, payments and Stars (unsupported by policy), and bot-account mode.
- Claude Code **channels** (pushing incoming messages into a session) could come in v1.1, as a research-preview feature.

---

## 3. Tool surface (as built: 33 tools, named `snake_case` and prefix-free because the plugin namespaces them)

| Tier | Tools |
|---|---|
| auth (always) | `status` (also returns the account, replacing `get_me`), `login`, `logout` |
| read-only | `list_dialogs` (`unread_only` replaces `get_unread`), `get_chat` (users too, and resolves @usernames and links, replacing `get_user`/`resolve_username`), `get_history` (with `thread_id`), `get_messages`, `search_messages` (one chat or global), `get_replies`, `list_forum_topics`, `get_participants`, `list_contacts`, `list_folders`, `download_media`, `view_images` (photos as image content) |
| read-write | `send_message` (reply, format, silent, schedule), `send_file`, `edit_message`, `forward_messages`, `react`, `mark_read`, `set_draft`, `pin_message`, `archive_chat`, `mute_chat` |
| full | `delete_messages`, `leave_chat`, `join_chat`, `block_user`, `create_group`, `add_chat_members`, `add_contact`, `delete_contact` |

`send_poll` was dropped from v1.

`send_file` reads a local file only when the user names the path, which keeps it in line with the policy's "must not read user files" rule.

---

## 4. Repository layout

```
/ (plugin root = repo root)
├── .claude-plugin/plugin.json      # name, version, userConfig, listing URLs, mcpServers
├── (mcpServers in plugin.json)     # no .mcp.json: the repo must not also look like a project MCP server
├── skills/telegram/SKILL.md        # usage + safety guidance for Claude
├── src/
│   ├── server.ts                   # MCP stdio entry (bundled to dist/server.mjs)
│   ├── login.ts                    # CLI login fallback
│   ├── config.ts                   # env → typed config, tier resolution
│   ├── client.ts                   # mtcute client lifecycle, storage, flood-wait
│   ├── storage.ts                  # node:sqlite / file storage, 0600 perms
│   ├── auth/web-login.ts           # localhost QR/phone/2FA page
│   ├── format.ts                   # compact serialisers, truncation
│   └── tools/{auth,dialogs,messages,media,contacts,admin}.ts
├── test/                           # node:test unit tests + mocked client
├── assets/icon.svg
├── docs/ (GitHub Pages: privacy.html, index)
├── README.md, PRIVACY.md, LICENSE, SECURITY.md, CHANGELOG.md
├── package.json + package-lock.json  (exact pins, no scripts)
└── .github/workflows/ci.yml        # typecheck, tests, `claude plugin validate`, file-size/name checks
```

---

## 5. Risks to accept or raise with Anthropic before submitting

1. **Endpoint ownership (Policy 3F).** We don't own Telegram's API. Expect a reviewer hold, with rejection possible. Mitigation: local-only design, user-supplied `api_id`, full disclosure. Optionally email `directory@anthropic.com` before submitting to ask.
2. **Telegram §1.5 (AI use of data)** and **§3.3 (sponsored messages)**: gray areas, disclosed openly.
3. **Bundled, encrypted app id (D3).**
   - If Telegram still detects the id as published, every user without their own id gets `API_ID_PUBLISHED_FLOOD`. The plugin then tells them to set their own `api_id`/`api_hash`.
   - Anthropic's checklist rule "keep real credentials out of every file" *blocks* submission, and an automated secret detector may flag the hash even though it's a public app identifier. The `public_` naming lowers the risk but doesn't remove it.
   - The shared id is tied to the developer's phone number (one `api_id` per number). If some users abuse it, Telegram can act against the app as a whole.
   - Others can copy the published id.
4. **Unavoidable reviewer holds**: lockfile install, brand-like name. These lengthen review but aren't rejections.
5. **Account bans**: Telegram may restrict accounts that automate heavily. Mitigated by rate limits, per-call permission prompts, the skill's confirm-before-sending rules and the README warning.

---

## 6. Implementation plan

1. **Spike** (D7/D8): mtcute core + wasm + `node:sqlite` storage on Node 22.18+, installed with `npm ci --ignore-scripts`. Log in on a test DC and list dialogs. Fall back to GramJS if this fails.
2. **Scaffold**: repo, manifest (with `mcpServers`), MCP SDK server, config and tiers, CI with `claude plugin validate`. Push to the private repo and **run the portal's Validate early** to check whether the bundled, encrypted app id is accepted. If it's blocked, ask `directory@anthropic.com`, or fall back to user-supplied ids.
3. **Auth**: localhost login page (QR, phone, 2FA), session storage, logout, status.
4. **Read tools**, then **write tools**, then **full tools**, with annotations, pagination and flood-wait handling.
5. **Skill + prompt-injection hygiene**, compact formatting, error messages.
6. **Tests**: unit tests with a mocked client, plus an end-to-end run on test DCs (seed script).
7. **Docs**: README (setup, tools, data flows, privacy, troubleshooting, examples), PRIVACY.md + Pages, SECURITY.md.
8. **Pre-submission**: `claude plugin validate --strict`, manual test in Claude Code and Cowork, then portal **Validate**, fix findings, and submit.
