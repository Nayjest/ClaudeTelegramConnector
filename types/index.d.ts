// State contract of the login pane mod (hooks/login-pane.tsx).

/** What the login pane shows: the plugin's login_pane tool result, plus whether a step is running. */
export type LoginView = {
  stage: 'qr' | 'phone' | 'code' | 'password' | 'done' | 'expired'
  qr?: { svg: string; rows: string[] }
  codeSentVia?: string
  passwordHint?: string
  error?: string
  account?: string
  isBusy?: boolean
}

declare module 'claude-code' {
  interface PluginState {
    'unofficial-telegram-client': { login: Shaped<LoginView | null> }
  }
}
