// The plugin's mod: the login pane and the chat cards, each in its own file.

import type { Register } from 'claude-code'

import { registerChatCards } from './chat-cards'
import { register as registerLoginPane } from './login-pane'

export const register: Register = (on, options) => {
  registerLoginPane(on, options)
  registerChatCards(on)
}
