import assert from 'node:assert/strict'
import { request } from 'node:http'
import { after, before, describe, it } from 'node:test'

import { tl } from '@mtcute/core'
import type { TelegramClient } from '@mtcute/core/client.js'

import { LoginServer } from '../src/auth/login-server.ts'

const user = { displayName: 'Test User', username: 'tester' }

// Stand-in for the mtcute client: QR login waits until aborted; phone login needs a 2FA password.
const fakeClient = {
  signInQr: ({ abortSignal }: { abortSignal: AbortSignal }) =>
    new Promise((_resolve, reject) => abortSignal.addEventListener('abort', () => reject(new Error('aborted')))),
  sendCode: async ({ phone }: { phone: string }) => {
    if (phone !== '+99966012345') throw new tl.RpcError(400, 'PHONE_NUMBER_INVALID')
    return { phoneCodeHash: 'hash', type: 'app' }
  },
  signIn: async ({ phoneCode }: { phoneCode: string }) => {
    if (phoneCode !== '11111') throw new tl.RpcError(400, 'PHONE_CODE_INVALID')
    throw new tl.RpcError(401, 'SESSION_PASSWORD_NEEDED')
  },
  getPasswordHint: async () => 'pet name',
  checkPassword: async (password: string) => {
    if (password !== 'secret') throw new tl.RpcError(400, 'PASSWORD_HASH_INVALID')
    return user
  },
} as unknown as TelegramClient

describe('login server', () => {
  const login = new LoginServer(fakeClient)
  let origin = ''

  before(async () => {
    await login.start()
    origin = new URL(login.url).origin
  })
  after(() => login.stop())

  const post = (action: string, body: unknown, headers: Record<string, string> = {}) =>
    fetch(login.url + action, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin, ...headers },
      body: JSON.stringify(body),
    })

  it('listens on loopback only, behind a secret path', async () => {
    assert.match(login.url, /^http:\/\/127\.0\.0\.1:\d+\/login\/[\w-]{32}$/)
    assert.equal((await fetch(login.url)).status, 200)
    assert.equal((await fetch(`${login.url.slice(0, -1)}${login.url.endsWith('A') ? 'B' : 'A'}`)).status, 404)
    assert.equal((await fetch(`${origin}/`)).status, 404)
  })

  it('serves the page with a strict CSP and no caching', async () => {
    const res = await fetch(login.url)
    assert.match(res.headers.get('content-security-policy')!, /default-src 'none'/)
    assert.equal(res.headers.get('cache-control'), 'no-store')
    assert.match(await res.text(), /Claude never sees them/)
  })

  it('refuses cross-origin and non-JSON posts', async () => {
    assert.equal((await post('/phone', {}, { origin: 'http://evil.example' })).status, 403)
    const form = await fetch(`${login.url}/phone`, {
      method: 'POST',
      headers: { origin, 'content-type': 'application/x-www-form-urlencoded' },
      body: 'phone=1',
    })
    assert.equal(form.status, 415)
  })

  it('refuses requests addressed to another host name (DNS rebinding)', async () => {
    const u = new URL(login.url)
    const status = await new Promise<number>((resolve) => {
      request({ host: u.hostname, port: u.port, path: u.pathname, headers: { host: `evil.example:${u.port}` } }, (res) =>
        resolve(res.statusCode!),
      ).end()
    })
    assert.equal(status, 421)
  })

  it('walks through phone, code and two-step password', async () => {
    let state = (await (await post('/use-phone', {})).json()) as { stage: string; error?: string; passwordHint?: string }
    assert.equal(state.stage, 'phone')

    state = (await (await post('/phone', { phone: '+1 555 0100' })).json()) as typeof state
    assert.equal(state.stage, 'phone')
    assert.match(state.error ?? "", /does not recognise/)

    state = (await (await post('/phone', { phone: '+999 660 12345' })).json()) as typeof state
    assert.equal(state.stage, 'code')

    state = (await (await post('/code', { code: '22222' })).json()) as typeof state
    assert.match(state.error ?? "", /code is wrong/)

    state = (await (await post('/code', { code: '11111' })).json()) as typeof state
    assert.equal(state.stage, 'password')
    assert.equal(state.passwordHint, 'pet name')

    state = (await (await post('/password', { password: 'nope' })).json()) as typeof state
    assert.match(state.error ?? "", /Wrong password/)

    state = (await (await post('/password', { password: 'secret' })).json()) as typeof state
    assert.equal(state.stage, 'done')
    assert.deepEqual(await login.done, { name: 'Test User', username: 'tester' })
    assert.equal(login.active, false)
  })
})
