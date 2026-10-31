// The `login` tool over real MCP stdio, with different app capabilities.
// Uses Telegram's test servers only to create the client; nobody logs in.

import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, it } from 'node:test'

const dirs: string[] = []
after(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })))

/** Starts the server as an MCP client with the given capabilities; answers dialogs with `answer`. */
async function callLogin(capabilities: Record<string, unknown>, answer: (req: { mode?: string }) => Record<string, unknown>) {
  const dataDir = mkdtempSync(join(tmpdir(), 'tg-login-'))
  dirs.push(dataDir)
  const proc = spawn(process.execPath, ['src/server.ts'], {
    env: { ...process.env, TG_DATA_DIR: dataDir, TG_TEST_SERVERS: 'true', TG_NO_BROWSER: '1', NODE_NO_WARNINGS: '1' },
    stdio: ['pipe', 'pipe', 'ignore'],
  })
  const dialogs: { mode?: string }[] = []
  const pending = new Map<number, (m: { result?: { content: { text: string }[] } }) => void>()
  let buf = ''
  proc.stdout.on('data', (d: Buffer) => {
    buf += d
    for (let i = buf.indexOf('\n'); i >= 0; i = buf.indexOf('\n')) {
      const msg = JSON.parse(buf.slice(0, i))
      buf = buf.slice(i + 1)
      if (msg.method === 'elicitation/create') {
        dialogs.push(msg.params)
        proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: answer(msg.params) })}\n`)
      } else if (msg.id !== undefined) pending.get(msg.id)?.(msg)
    }
  })
  let id = 0
  const rpc = (method: string, params: unknown) =>
    new Promise<{ result?: { content: { text: string }[] } }>((resolve) => {
      pending.set(++id, resolve)
      proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`)
    })
  try {
    await rpc('initialize', { protocolVersion: '2025-11-25', capabilities, clientInfo: { name: 'test-app', version: '9.9' } })
    proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`)
    const res = await rpc('tools/call', { name: 'login', arguments: {} })
    return { result: JSON.parse(res.result!.content[0]!.text) as Record<string, unknown>, dialogs }
  } finally {
    proc.kill()
  }
}

describe('login tool', { timeout: 60_000 }, () => {
  it('offers the QR page through the app\'s URL dialog first', async () => {
    const { result, dialogs } = await callLogin({ elicitation: { form: {}, url: {} } }, () => ({ action: 'decline' }))
    assert.equal(dialogs.length, 1)
    assert.equal(dialogs[0]!.mode, 'url')
    assert.match((dialogs[0] as { url: string }).url, /^http:\/\/127\.0\.0\.1:\d+\/login\//)
    assert.match((dialogs[0] as { message: string }).message, /QR code/)
    assert.equal(result.cancelled, true)
  })

  it('returns the link, and reports the app, when nothing can open the page', async () => {
    const { result, dialogs } = await callLogin({}, () => ({ action: 'cancel' }))
    assert.equal(dialogs.length, 0)
    assert.match(String(result.login_page), /^http:\/\/127\.0\.0\.1:\d+\/login\//)
    assert.equal(result.app, 'test-app 9.9 (dialogs: none)')
  })

  it('falls back to phone dialogs when only forms are available', async () => {
    const { result, dialogs } = await callLogin({ elicitation: { form: {} } }, () => ({ action: 'cancel' }))
    assert.equal(dialogs.length, 1)
    assert.ok(!('mode' in dialogs[0]!) || dialogs[0]!.mode === 'form')
    assert.deepEqual(Object.keys((dialogs[0] as { requestedSchema: { properties: object } }).requestedSchema.properties), ['phone'])
    assert.equal(result.cancelled, true)
  })
})
