// The plugin's mod: the login pane, the /telegram-settings settings pane, the status band and the chat cards,
// each in its own file.

import type { Register } from 'claude-code'

import { registerChatCards } from './chat-cards'
import { register as registerLoginPane, start as startLoginPane } from './login-pane'
import { register as registerSettingsPane, start as startSettingsPane } from './settings-pane'
import { register as registerStatus, start as startStatus } from './status'

export const register: Register = (on, options) => {
  // One start hook for the whole module: the commands, then the status band's timer.
  on('session.start', async ($, e, next) => {
    await startLoginPane($)
    await startSettingsPane($)
    await startStatus($)
    return next(e)
  })
  registerLoginPane(on, options)
  registerSettingsPane(on, options)
  registerStatus(on, options)
  registerChatCards(on)
}
