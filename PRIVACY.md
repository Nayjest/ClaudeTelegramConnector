---
permalink: /privacy.html
title: Privacy Policy
---

# Privacy Policy: Unofficial Telegram Client for Claude

Last updated: 2026-10-31

This policy covers the "Unofficial Telegram Client" plugin for Claude ("the plugin"), published at <https://github.com/Nayjest/ClaudeTelegramConnector> by Vitalii Stepanenko ("the author"). The plugin is not affiliated with Telegram or Anthropic.

## Summary

The plugin runs entirely on your computer. It connects only to Telegram's servers. The author runs no server and receives no data from the plugin.

## Data collection

The plugin accesses data in your Telegram account only when Claude calls one of its tools during a conversation you're having, and only the data that call needs, for example the messages of one chat or the results of one search. This can include messages, chat and channel names, contact names, usernames and phone numbers visible to your account, and media files.

The author collects no data. The plugin contains no analytics, telemetry, crash reporting or advertising code.

## Use and storage

- **Tool results** go back to Claude in your conversation.
- **Images:** when Claude looks at a photo with the `view_images` tool, a reduced copy of the image (at most 1 MB each, 10 per call) is returned to Claude in your conversation, and so goes to Anthropic like any other conversation content. It isn't saved on your computer. Videos, animations and self-destructing photos are never sent this way. How Anthropic processes conversation content is described in [Anthropic's Privacy Policy](https://www.anthropic.com/legal/privacy).
- **Session data:** to stay logged in, the plugin stores a Telegram authorization key, your account id and a cache of chat identifiers in a SQLite file in `~/.unofficial-telegram-client` on your computer. On macOS and Linux the file is readable only by your user account.
- **Login details:** your phone number, login code and two-step verification password are typed into a page served by the plugin on `127.0.0.1` and sent directly to Telegram. They aren't stored, logged, or shown to Claude.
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

Telegram traffic is encrypted with MTProto. The login page accepts only local connections through a one-time link that expires after 15 minutes. Security issues can be reported as described in [SECURITY.md](SECURITY.md).

## Changes

Changes to this policy are published in this repository with a new "Last updated" date. Material changes are noted in the [changelog](CHANGELOG.md).

## Contact

Vitalii Stepanenko, <mail@vitaliy.in>, or [GitHub issues](https://github.com/Nayjest/ClaudeTelegramConnector/issues).
