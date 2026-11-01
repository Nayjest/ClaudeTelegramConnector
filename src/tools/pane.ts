// open_in_telegram_pane: Claude's way to show a chat in the dashboard pane (hooks/chats-tab.tsx).
//
// In Claude Code the mod answers the call itself (hooks/dashboard.tsx, a tool.call hook): it opens the
// pane on the chat and returns one line. Nothing of the chat goes into the conversation. Where no mod
// stands in front of the tools (Cowork, other MCP clients), this body runs and says the pane isn't here.

import { chatArg, defineTool, msgId } from './registry.ts'

export const paneTools = [
  defineTool({
    name: 'open_in_telegram_pane',
    title: 'Show a chat in the Telegram pane',
    description: "Open a chat in the Telegram pane beside the conversation, for the user to read there. Returns no messages. Claude Code only.",
    tier: 'read-only',
    annotations: { readOnlyHint: true, openWorldHint: false },
    input: { chat: chatArg, message_id: msgId.optional().describe('Show the chat at this message.') },
    async run() {
      return { opened: false, note: 'The Telegram pane exists only in Claude Code; nothing was opened.' }
    },
  }),
]
