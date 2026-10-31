// Command-line login, for machines where the browser login page is not
// convenient. Uses the same configuration and session file as the server:
//
//   TG_DATA_DIR=<plugin data dir> node src/login.ts
//
// Prompts in the terminal; nothing passes through Claude.

import { stdin, stdout } from 'node:process'
import { createInterface } from 'node:readline/promises'

import { loadConfig } from './config.ts'
import { TelegramService } from './telegram/client.ts'

const config = loadConfig()
const tg = new TelegramService(config)
const rl = createInterface({ input: stdin, output: stdout })

try {
  const client = await tg.client()
  if (await tg.self()) {
    const me = await tg.me()
    console.log(`Already logged in as ${me.displayName}. Session: ${config.sessionFile}`)
  } else {
    const user = await client.start({
      phone: () => rl.question('Phone number (international format): '),
      code: () => rl.question('Login code: '),
      password: () => rl.question('Two-step verification password: '),
    })
    console.log(`Logged in as ${user.displayName}. Session saved to ${config.sessionFile}`)
  }
} finally {
  rl.close()
  await tg.close()
}
