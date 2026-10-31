// Opens the local login page in the user's default browser, for apps that
// cannot show a URL dialog themselves. Used only for our own
// http://127.0.0.1 login URL, passed as a single argument without a shell.

import { spawn } from 'node:child_process'

export function openInBrowser(url: string): Promise<boolean> {
  if (process.env.TG_NO_BROWSER) return Promise.resolve(false)
  if (!/^http:\/\/127\.0\.0\.1:\d+\/login\/[\w-]+$/.test(url)) return Promise.resolve(false)
  // No graphical session on Linux (SSH, containers): nothing to open.
  if (process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) return Promise.resolve(false)

  const [command, args] =
    process.platform === 'win32'
      ? ['rundll32', ['url.dll,FileProtocolHandler', url]]
      : process.platform === 'darwin'
        ? ['open', [url]]
        : ['xdg-open', [url]]

  return new Promise((resolve) => {
    try {
      const child = spawn(command, args, { stdio: 'ignore', detached: true, windowsHide: true })
      child.once('error', () => resolve(false))
      child.once('spawn', () => {
        child.unref()
        resolve(true)
      })
    } catch {
      resolve(false)
    }
  })
}
