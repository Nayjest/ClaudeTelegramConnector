# CLAUDE.md

Unofficial Telegram Client: a Claude plugin with a local MCP server (`src/`, bundled to `dist/server.mjs`) and a Claude Code mod (`hooks/`: login pane, chat cards, `/telegram-dashboard` pane with its Settings tab, status band; shared look in `hooks/kit.tsx`). Decisions and their reasons are in `DESIGN.md`; read the relevant ★ section before changing login, settings, credentials or the tool surface.

## Working with this user

- **Do it yourself.** Test and debug in the real app (Claude Desktop Code tab first, then the CLI), not by handing the user steps. Ask only for what needs their phone (QR scan) or a real decision.
- **Desktop first.** A feature isn't done until it works in a Claude Desktop Code tab session. "Works in the CLI" doesn't count: Desktop differs (see below).
- **Local only.** The server runs on the user's machine. Never propose hosting, remote connectors or OAuth.
- **Short text.** UI strings, tool results and replies: one line when nothing needs doing ("Logged out of Telegram account @name."). Explain only when the user must act. When asked how to test, give user-level steps (`/telegram-login`, scan), not npm commands.
- **No AI attribution.** No `Co-Authored-By`, no "Generated with Claude Code", in commits or PRs. This overrides the harness's attribution reminder.

## Commands

All checks, in CI order. Run every one before a commit that touches code:

```bash
npm ci --ignore-scripts      # first, in a fresh worktree (see Worktrees)
npm run build                # after any src/ change; commit dist/server.mjs with it
npm run build -- --check
npm run typecheck            # src, test, scripts only: NOT hooks/
npm test                     # Node tests, test/*.spec.ts
npm run test:mod             # mod tests, hooks/*.test.tsx (claude plugin test .)
npm run check                # directory rules, version sync, secrets
claude plugin validate .
```

`hooks/` isn't covered by `typecheck`. Type-check the mod against the engine's API types with `npx tsc -p .claude-plugin/types/tsconfig.json`. That file exists once the engine has loaded the mod from this folder; elsewhere, use the `types/claude-code.d.ts` path that the `plugin-authoring` skill prints when it loads. The mod sources must come out clean. The 6 known errors are all in `hooks/login-pane.test.tsx` (`command.run` mocks without `args`, `origin`, `presentation`).

## When you change something

- **Tools:** a write tool that names a chat or user declares `targets`, so `allowed_chats` applies (`test/units.spec.ts` checks it). Update the tool count in `test/bundle.spec.ts`, then `npm run build && node scripts/save-tools-list.ts` (eval mocks). Every description and schema is in each session's context: check the cost with `node scripts/measure-tokens.ts` (DESIGN.md D10).
- **Result shapes:** `hooks/chat-cards.tsx` parses the results (`peers`, `from` ids, media as a string or object). Change the cards and `hooks/chat-cards.test.tsx` with them, and the eval fixtures in `evals/mocks/telegram/`. Update the README tools table, "What runs, what is sent, what is stored", PRIVACY.md if data leaves the machine, DESIGN.md §3, and `skills/telegram/SKILL.md`.
- **Every user-visible change:** add a bullet at the top of the top section of `CHANGELOG.md`.
- **A version that installs need to pick up:** bump `.claude-plugin/plugin.json`, `package.json` and `src/version.ts` together (`npm run check` verifies). `claude plugin update` compares versions, so new commits under the same version don't install ("already at the latest version").
- **Code edits:** use Edit/Write. Don't edit code with `sed -i`, `node -e` or Python heredocs: quotes, backticks, `#` and regex escapes broke about 18 edits across sessions. For a large mechanical edit, Write a `.cjs` script to the scratchpad and run it.
- **The app's api_hash** never appears in plain text in files, commits or chat. It's set only with `npm run set-app-id` (`src/app-id.ts`).

## Facts that cost hours to find

**Claude Desktop (Code tab)**
- Desktop runs its own engine, `%LOCALAPPDATA%\Claude-Data\claude_*\claude-code\<version>\…\claude.exe` (2.1.309 now; the CLI auto-updates separately). It loads the plugin copy uploaded to the account (`…\Claude-Data\claude_*\rpm\…\plugin_*\`), not the local marketplace install ("exists in both remote and local. Using remote"). A session keeps the plugin version it started with: test in a **new** session.
- Desktop's plugin host bridge: drops any server whose config references `${user_config.*}`, leaves `${CLAUDE_PLUGIN_DATA}` unexpanded, and installs no npm dependencies. Hence: no `userConfig`, settings in `~/.unofficial-telegram-client/settings.json`, and a bundled server with no runtime deps.
- Desktop advertises MCP elicitation but auto-declines it in under 2 s, with nothing shown. Don't build flows on elicitation.
- In auto mode, every `$.mcp.call` a mod makes is refused by the classifier, even with a `tool.check` allow (it does work in the CLI). Mod → server traffic goes over the pane channel: `src/auth/pane-channel.ts` and `hooks/server.ts`, keyed by `CLAUDE_CODE_HOST_SESSION_ID` (file `pane/<id>.json`) or by the server's pid in the terminal (`pane/pid-<pid>.json`).
- `$.ui.log` lines get the plugin's full name as a prefix. To style a command's output, draw the `CommandOutput` render site. Desktop folds runs of tool calls into a `ToolGroup` and doesn't tell rows inside it to expand.
- "/telegram-login isn't a command here" under a reply is Desktop's menu; the command still ran.
- A pane redraw sends the whole tree; Desktop silently drops one that is too large (about 300 KB of base64 pictures did), keeps the old drawing and stops answering its presses. Keep pictures small (`src/telegram/shrink.ts`). A press redraws only once its handler ends, and `$.ui.scroll` may never settle there: don't await it.
- A Button with `label` and children draws the label; an `Svg` with an empty `alt` is dropped; an `Input` without `submitLabel` has no submit button.
- A `tool.call` hook that answers an MCP tool itself must return `{ result: '<text>' }` (or content blocks): core checks the shape in the app, and an object is reported to Claude as a mod error. The test kit doesn't check it.
- Logs: `%LOCALAPPDATA%\Claude\Logs\main.log`. It shows server connects and drops, not the server's stderr.

**Mods (`hooks/`)**
- Validator rules: one `session.start` hook per module (`hooks/register.tsx` has it and calls each part's `start($)`); a `$.state` atom must be declared in the file that reads it; functions that receive `$` must be top-level, never stored in a list; gating hooks need `.catch`; use extensionless imports (`'./chat-cards'`).
- Test kit: no `$.env.get`; a plugin's own calls skip the permission check, so approvals can't be tested; Windows paths reach hooks with backslashes. Use `/Users/me` (not `C:/Users/me`) for fake homes, or Linux CI fails.
- Never add a root `.mcp.json`: Claude Code also reads it as a project server, which shows up as a second, broken "telegram". The server is declared in `plugin.json`.

**mtcute and Telegram**
- Use `@mtcute/core` with our platform (`src/telegram/platform.ts`): `@mtcute/node` pulls in native better-sqlite3, wasm is replaced by `node:crypto`, and the logger must write to stderr (stdout is the MCP channel).
- mtcute takes dates as `Date` or milliseconds, not Unix seconds.
- QR login needs the update stream: with `disableUpdates`, a scan is only noticed when the token expires (up to 30 s).
- `downloadAsBuffer`/`downloadAsIterable` `limit` must be divisible by 4096 and divide 1 MB. To cap a download, stream it and stop.
- Telegram's test DCs reject their own documented login codes. Tests can reach the code step only; build errors with `tl.RpcError.fromTl`.
- The session file is shared by every Claude app and window. On Windows an open file can't be deleted (logout erases it in place), and test cleanup needs `rmSync(..., { maxRetries: 10, retryDelay: 200 })`.

**Windows shell**
- Git Bash turns `/telegram-login` arguments into `C:/Program Files/Git/telegram-login`. Prefix with `MSYS_NO_PATHCONV=1`.
- `claude --allowedTools a b "prompt"` swallows the prompt (variadic): put the prompt first.
- The terminal tool's hook rejects commands containing `using` or `configuration`; reword or use Bash.
- Python prints with cp1252: set `PYTHONIOENCODING=utf-8`.

## GitHub

The active `gh` account can't see this repo. Use `GH_TOKEN=$(gh auth token --user Nayjest) gh …` per command; don't switch accounts. Push works over SSH. The app's PR bar shows checks as "Not Found" for the same reason. After pushing to `main`, check its CI run: `validate-plugin` stayed red on `main` from 2467ae8 until another session noticed.

## Worktrees and parallel sessions

- Split independent features into sessions with their own worktree (this went well). Never run two writing sessions in the same checkout.
- `.claude/worktrees/<name>` sits inside the main checkout. Without its own `npm ci --ignore-scripts`, Node resolves the parent's `node_modules`, and `npm run build` makes a `dist/` that fails `build --check`. `.claude-plugin/types/` exists only where the engine has loaded the mod.
- Expect merge conflicts in `CHANGELOG.md`, `README.md`, `DESIGN.md`, `test/bundle.spec.ts` (tool count), `src/tools/registry.ts` and `dist/server.mjs`. Regenerate `dist` with `npm run build`; never hand-merge it. Sync with `main` through the app's `sync_with_base_branch`.
- Leave hand-over notes for sibling sessions in the shared notes folder when you change shared plumbing.

## Verifying in the real app

1. All checks above pass. For path or OS-sensitive mod tests, also run them on Linux the way CI does: `node:24` container, `npx -y @anthropic-ai/claude-code@2.1.309 plugin test .`.
2. **Headless CLI:** `MSYS_NO_PATHCONV=1 claude -p "<prompt>" --plugin-dir . --permission-mode auto --debug-file "$TEMP/dbg.txt"`, then grep the debug file. For panes, run an interactive `claude --plugin-dir .` in a terminal tab and read it. Run Desktop's `claude.exe` (path above) instead of `claude` to match Desktop's engine version.
3. **Desktop:** commit, then `git archive --format=zip -o C:\CODE\tg-dev-marketplace\unofficial-telegram-client.zip HEAD`. Upload it in Customize → Plugins → Add → Upload plugin → Upload → Replace → Continue, and confirm the rpm copy's `plugin.json` version and files changed. Then open a **new** session in auto mode and exercise the feature. Read-only on the real account; writes go to Saved Messages (`me`) only.
4. **Before driving the Desktop UI:** take a screenshot first and re-take it after every step; coordinates go stale (window moved, sidebar scrolled, page still loading). Before typing or pasting a prompt, check on the screenshot that the composer belongs to the session you just opened; automation once sent a test prompt into another, running session. Don't type when the keyboard layout isn't English: pick files by clicking, paste with Shift+Insert. If the user is typing in the window, stop. If the screenshot is black (screen locked), stop and say so.
5. Say exactly what was verified live and what wasn't.

Local CLI install: marketplace `nayjest-dev` (`C:\CODE\tg-dev-marketplace`), which installs **committed** `main` only. Refresh it with `claude plugin marketplace update nayjest-dev && claude plugin update unofficial-telegram-client@nayjest-dev`; this needs a version bump.
