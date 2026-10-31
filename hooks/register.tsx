// The plugin's mod: the login pane, the dashboard (with its Settings tab), the status band and the chat
// cards, each in its own file.

import type { Register } from 'claude-code'

import { registerChatCards } from './chat-cards'
import { register as registerDashboard, start as startDashboard } from './dashboard'
import { register as registerLoginPane, start as startLoginPane } from './login-pane'
import { register as registerStatus, start as startStatus } from './status'

export const register: Register = (on, options) => {
  // One start hook for the whole module: the commands, then the status band's timer.
  on('session.start', async ($, e, next) => {
    await startLoginPane($)
    await startDashboard($)
    await startStatus($)
    return next(e)
  })
  registerLoginPane(on, options)
  registerDashboard(on, options)
  registerStatus(on, options)
  registerChatCards(on)
}
