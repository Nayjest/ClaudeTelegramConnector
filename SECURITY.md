# Security Policy

This plugin holds a session that gives full access to the user's Telegram account, so security reports are a priority.

## Reporting a vulnerability

Email <mail@vitaliy.in> with "SECURITY" in the subject, or use GitHub's private vulnerability reporting ("Report a vulnerability" on the Security tab). Please don't open a public issue for a vulnerability.

You can expect an acknowledgement within 3 working days, and a fix or mitigation plan within 14 days for confirmed issues.

## Scope

- The MCP server in `src/`, including the local login page and the panes' local channel (`src/auth/`).
- The Claude Code mod in `hooks/`: the login pane, dashboard, settings, at-a-glance line and chat cards.
- How the session file and `settings.json` are stored (`src/telegram/storage.ts`, `src/config.ts`).
- Ways message content from other Telegram users could make the plugin take actions the user didn't request.

## Supported versions

Only the latest released version gets security fixes.
