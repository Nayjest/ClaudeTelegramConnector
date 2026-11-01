---
permalink: /privacy.html
title: Privacy Policy
---

# Privacy Policy: Unofficial Telegram Client for Claude

Last updated: 2026-11-01

This policy covers the "Unofficial Telegram Client" plugin for Claude ("the plugin"), published at <https://github.com/Nayjest/ClaudeTelegramConnector> by Vitalii Stepanenko ("the author"). The plugin is not affiliated with Telegram or Anthropic.

## Summary

The plugin runs entirely on your computer. It connects only to Telegram's servers. The author runs no server and receives no data from the plugin.

## Data collection

The plugin accesses data in your Telegram account only when Claude calls one of its tools during a conversation you're having, and only the data that call needs, for example the messages of one chat or the results of one search. This can include messages, chat and channel names, contact names, usernames and phone numbers visible to your account, and media files.

The author collects no data. The plugin contains no analytics, telemetry, crash reporting or advertising code.

## Use and storage

- **Tool results** go back to Claude in your conversation.
- **Images:** when Claude looks at a photo with the `view_images` tool, a reduced copy of the image (at most 1 MB each, 10 per call) is returned to Claude in your conversation, and so goes to Anthropic like any other conversation content. It isn't saved on your computer. Videos, animations and self-destructing photos are never sent this way. How Anthropic processes conversation content is described in [Anthropic's Privacy Policy](https://www.anthropic.com/legal/privacy).
- **Session data:** to stay logged in, the plugin stores a Telegram authorization key, your account id and a cache of chat identifiers in a SQLite file in `~/.unofficial-telegram-client` on your computer. On macOS and Linux the file is readable only by your user account. The plugin refuses to send any file from that folder to Telegram.
- **Login details:** you log in by scanning a QR code. If you choose phone login, your phone number, login code and two-step verification password are typed into the login pane in Claude Code, a page the plugin serves on `127.0.0.1`, or, on a machine where neither can be shown, Claude Code's own input dialogs (never the two-step password), and go from there to the plugin's local process and on to Telegram. They aren't stored, logged, or shown to Claude.
- **Dashboard and at-a-glance line (Claude Code):** your @username, unread counts and the first eight unread chats, with their last message cut to one line, are drawn on your computer. They reach Claude only when you press a button that asks Claude something, and then only as the chat's @username or id.
- **Messages you send from the dashboard (Claude Code):** the text you type in a chat's composer goes from the pane to the plugin's local process and on to Telegram, as your message. It isn't shown to Claude. Sending needs the read-write or full access level, and is held to `allowed_chats` and `sends_per_minute` like Claude's own sends.
- **Files and reactions you send from the dashboard (Claude Code):** for 📎, the path you type goes to the plugin's local process, which checks the file and shows you its name and size; the file is read and uploaded to Telegram only when you press Send file. A reaction you press goes to Telegram the same way. Neither is shown to Claude, and both are held to the access level and `allowed_chats` like Claude's own `send_file` and `react`.
- **Notes for new messages (Claude Code):** when the once-a-minute unread count shows a new message in a chat you chose in Settings, the chat's name and the start of the message are shown in a toast and on the band, on your screen only. In the terminal, Claude Code's notification channel also raises a system notification naming only the chat; your own `Notification` hooks, if you set any, receive that text. None of it enters the conversation, and it asks Telegram nothing beyond the count.
- **Suggested replies (Claude Code, the ✨ button):** when you press it, the last 15 messages of that chat (sender names, times and texts), the message you're replying to and your draft are sent to Anthropic's model (Claude Haiku) through Claude Code's own connection, as anything in a conversation is, to write three reply suggestions. They aren't added to your conversation, and nothing is sent to Telegram until you press Send. How Anthropic processes this content is described in [Anthropic's Privacy Policy](https://www.anthropic.com/legal/privacy).
- **Settings and local channel:** `settings.json` and, while the plugin runs, a file with a local port and a random token (`pane/<id>.json`, removed when the plugin stops) are kept in the same folder. The token lets the plugin's own panes in Claude Code reach its process.
- **Downloads:** files you ask Claude to download are saved to the download folder you configured.
- The plugin doesn't store message content, build profiles, or keep any record of your conversations with Claude.

## Third-party sharing

Data is exchanged only with **Telegram** (Telegram FZ-LLC and its affiliates), as needed to carry out your requests, under [Telegram's Privacy Policy](https://telegram.org/privacy). The plugin sends no data to the author or any other third party, and nothing is sold.

When reading public broadcast channels, the plugin requests Telegram's official sponsored messages and reports that they were shown, as Telegram's API terms require of all clients.

## Data retention

- The session file is kept until you log out (ask Claude, or run `/telegram-logout` in Claude Code). Logout ends the session on Telegram's side and deletes the file; if another Claude app still has the file open, its contents, including the authorization key, are erased instead. Uninstalling the plugin does not delete the `~/.unofficial-telegram-client` folder; delete it yourself if you uninstall without logging out. You can also end the session at any time in Telegram under *Settings → Devices*.
- Downloaded files stay until you delete them.
- Nothing else is retained.

## Children

The plugin is not intended for people under 18.

## Security

Telegram traffic is encrypted with MTProto. The login page and the panes' local channel listen only on `127.0.0.1`. The login page needs a one-time link that expires after 15 minutes, and the channel needs a random token that only your user account can read. Security issues can be reported as described in [SECURITY.md](SECURITY.md).

## Changes

Changes to this policy are published in this repository with a new "Last updated" date. Material changes are noted in the [changelog](CHANGELOG.md).

## Contact

Vitalii Stepanenko, <mail@vitaliy.in>, or [GitHub issues](https://github.com/Nayjest/ClaudeTelegramConnector/issues).
