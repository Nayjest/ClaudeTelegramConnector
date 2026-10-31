// The login pane's channel beside MCP: who it answers, and the file that tells the pane where it is.

import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, it } from 'node:test'

import { hostSessionId, PaneChannel } from '../src/auth/pane-channel.ts'
import { paneRequest } from '../src/tools/auth.ts'
import type { ToolContext } from '../src/tools/registry.ts'

const dir = mkdtempSync(join(tmpdir(), 'tg-pane-channel-'))
after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }))

function post(port: number, path: string, opts: { token?: string; host?: string; origin?: string; method?: string; body?: string; type?: string }) {
  return new Promise<{ status: number; body: string }>((resolve, reject) => {
    const headers: Record<string, string> = { host: opts.host ?? `127.0.0.1:${port}`, 'content-type': opts.type ?? 'application/json' }
    if (opts.token) headers.authorization = `Bearer ${opts.token}`
    if (opts.origin) headers.origin = opts.origin
    const req = request({ host: '127.0.0.1', port, path, method: opts.method ?? 'POST', headers }, (res) => {
      let body = ''
      res.on('data', (c: Buffer) => (body += c.toString()))
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body }))
    })
    req.on('error', reject)
    req.end(opts.body ?? '{}')
  })
}

describe('pane channel', () => {
  it('uses the host session id only when it is a plain id', () => {
    assert.equal(hostSessionId({ CLAUDE_CODE_HOST_SESSION_ID: 'local_d95f-47a' }), 'local_d95f-47a')
    assert.equal(hostSessionId({}), null)
    assert.equal(hostSessionId({ CLAUDE_CODE_HOST_SESSION_ID: '../../evil' }), null)
  })

  it('answers only the token holder, never a browser or another host name, and removes its file on stop', async () => {
    const seen: string[] = []
    const channel = new PaneChannel(dir, 'local_test', async (path, body) => {
      if (path !== '/login_pane') return null
      seen.push(String(body.action))
      return { isError: false, text: JSON.stringify({ stage: 'qr' }) }
    })
    await channel.start()
    const { port, token } = JSON.parse(readFileSync(channel.file, 'utf8')) as { port: number; token: string }
    assert.equal(channel.file, join(dir, 'pane', 'local_test.json'))

    const body = JSON.stringify({ action: 'state' })
    assert.equal((await post(port, '/login_pane', { body })).status, 401)
    assert.equal((await post(port, '/login_pane', { token: 'wrong', body })).status, 401)
    assert.equal((await post(port, '/login_pane', { token, body, origin: 'https://example.com' })).status, 403)
    assert.equal((await post(port, '/login_pane', { token, body, host: `localhost:${port}` })).status, 421)
    assert.equal((await post(port, '/login_pane', { token, body, method: 'PUT' })).status, 405)
    assert.equal((await post(port, '/login_pane', { token, body, type: 'text/plain' })).status, 415)
    assert.equal((await post(port, '/login_pane', { token, body: 'x'.repeat(5000) })).status, 400)
    assert.equal((await post(port, '/other', { token, body })).status, 404)
    assert.deepEqual(seen, [])

    const ok = await post(port, '/login_pane', { token, body })
    assert.equal(ok.status, 200)
    assert.deepEqual(JSON.parse(ok.body), { isError: false, text: '{"stage":"qr"}' })
    assert.deepEqual(seen, ['state'])

    channel.stop()
    assert.equal(existsSync(channel.file), false)
  })

  it('removes the files of pid-named channels whose server is gone, and only those', async () => {
    const pane = join(dir, 'pane')
    // Far above any pid the OS hands out, so no process has it.
    writeFileSync(join(pane, 'pid-999999999.json'), '{}')
    writeFileSync(join(pane, `pid-${process.ppid}.json`), '{}')
    const channel = new PaneChannel(dir, `pid-${process.pid}`, async () => null)
    await channel.start()
    assert.equal(existsSync(join(pane, 'pid-999999999.json')), false)
    assert.equal(existsSync(join(pane, `pid-${process.ppid}.json`)), true)
    assert.equal(existsSync(channel.file), true)
    channel.stop()
    rmSync(join(pane, `pid-${process.ppid}.json`))
  })

  it("leaves a newer server's file in place", async () => {
    const channel = new PaneChannel(dir, 'local_replaced', async () => null)
    await channel.start()
    writeFileSync(channel.file, JSON.stringify({ port: 1, token: 'newer', pid: 2 }))
    channel.stop()
    assert.equal(JSON.parse(readFileSync(channel.file, 'utf8')).token, 'newer')
  })

  it('checks what the pane asks for before running anything', async () => {
    const ctx = {} as ToolContext // any use of the context would throw
    assert.deepEqual(await paneRequest(ctx, '/login_pane', { action: 'send_message' }), { isError: true, text: 'Unknown action: send_message' })
    assert.equal((await paneRequest(ctx, '/login_pane', { action: 'phone', value: 7 }))?.isError, true)
    assert.equal(await paneRequest(ctx, '/get_history', {}), null)
  })
})
