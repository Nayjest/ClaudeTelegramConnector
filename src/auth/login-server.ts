// Localhost-only login page.
//
// Telegram login needs a phone number, a one-time code and possibly the
// account's two-step verification password. None of these should pass through
// the conversation with Claude, so the `login` tool starts this small web
// server on 127.0.0.1 and hands the user a one-time URL. Everything the user
// types goes straight from their browser to this local process and on to
// Telegram.
//
// Hardening: random port and 192-bit URL token, Host header check (DNS
// rebinding), same-origin + JSON-only POSTs (CSRF), strict CSP with a nonce,
// no caching, automatic shutdown after success or 15 minutes.

import { randomBytes, timingSafeEqual } from 'node:crypto'
import { createServer } from 'node:http'
import type { IncomingMessage, Server, ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'

import { tl } from '@mtcute/core'
import type { TelegramClient } from '@mtcute/core/client.js'
import qrcode from 'qrcode-generator'

import { renderLoginPage } from './login-page.ts'

const LIFETIME_MS = 15 * 60_000

export type Stage = 'qr' | 'phone' | 'code' | 'password' | 'done' | 'expired'

export interface PublicState {
  stage: Stage
  qrSvg?: string
  codeSentVia?: string
  passwordHint?: string
  error?: string
  account?: string
}

export type LoginAction = 'use_phone' | 'use_qr' | 'phone' | 'code' | 'password'

export interface LoginResult {
  name: string
  username: string | null
}

export class LoginServer {
  readonly #client: TelegramClient
  readonly #token = randomBytes(24).toString('base64url')
  readonly #nonce = randomBytes(16).toString('base64')
  #server: Server | null = null
  #origin = ''
  #timer: NodeJS.Timeout | null = null
  #running = false
  #qrUrl = ''

  #state: PublicState = { stage: 'qr' }
  #qrAbort: AbortController | null = null
  #phone = ''
  #phoneCodeHash = ''
  #pendingPassword: ((password: string) => void) | null = null
  #done: Promise<LoginResult>
  #resolveDone!: (r: LoginResult) => void
  #ended: Promise<Stage>
  #resolveEnded!: (stage: Stage) => void

  constructor(client: TelegramClient) {
    this.#client = client
    this.#done = new Promise((resolve) => {
      this.#resolveDone = resolve
    })
    this.#ended = new Promise((resolve) => {
      this.#resolveEnded = resolve
    })
  }

  get url(): string {
    return `${this.#origin}/login/${this.#token}`
  }

  get active(): boolean {
    return this.#running
  }

  /** Current state for the login pane, including the raw tg:// login URL behind the QR code. */
  snapshot(): PublicState & { qrUrl?: string } {
    return this.#state.stage === 'qr' && this.#qrUrl ? { ...this.#state, qrUrl: this.#qrUrl } : { ...this.#state }
  }

  get stage(): Stage {
    return this.#state.stage
  }

  /** Resolves with the final stage when the flow stops: logged in, closed or expired. */
  get ended(): Promise<Stage> {
    return this.#ended
  }

  /** Resolves when the user has logged in. */
  get done(): Promise<LoginResult> {
    return this.#done
  }

  /**
   * Starts the page. `qr` offers the whole login (QR code or phone); `password`
   * only asks for the two-step verification password, for a login that began
   * in Claude's own dialogs and already passed the code step.
   */
  async start(mode: 'qr' | 'password' = 'qr', opts: { http?: boolean } = {}): Promise<void> {
    // Without http, only the login pane in Claude Code drives the flow (through act()).
    if (opts.http ?? true) {
      const server = createServer((req, res) => {
        this.#handle(req, res).catch((e: unknown) => this.#json(res, 500, { error: describeError(e) }))
      })
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject)
        server.listen(0, '127.0.0.1', () => resolve())
      })
      this.#server = server
      this.#origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    }
    this.#running = true
    this.#timer = setTimeout(() => this.stop('expired'), LIFETIME_MS)
    this.#timer.unref()
    if (mode === 'password') await this.#enterPasswordStage()
    else this.#startQr()
  }

  stop(stage: Stage = 'expired'): void {
    if (this.#state.stage !== 'done') this.#state = { stage }
    this.#qrAbort?.abort()
    if (this.#timer) clearTimeout(this.#timer)
    this.#running = false
    this.#resolveEnded(this.#state.stage)
    const server = this.#server
    this.#server = null
    // Let the page fetch its final state before the server goes away.
    setTimeout(() => server?.close(), 3000).unref()
  }

  #startQr(): void {
    this.#qrAbort?.abort()
    const abort = new AbortController()
    this.#qrAbort = abort
    this.#state = { stage: 'qr' }

    this.#client
      .signInQr({
        abortSignal: abort.signal,
        onUrlUpdated: (url) => {
          if (abort.signal.aborted || this.#state.stage !== 'qr') return
          this.#qrUrl = url
          const qr = qrcode(0, 'M')
          qr.addData(url)
          qr.make()
          this.#state = { stage: 'qr', qrSvg: qr.createSvgTag({ cellSize: 6, margin: 2, scalable: true }) }
        },
        password: () =>
          new Promise<string>((resolve) => {
            this.#pendingPassword = resolve
            void this.#enterPasswordStage()
          }),
        invalidPasswordCallback: () => {
          this.#state = { ...this.#state, stage: 'password', error: 'Wrong password, try again.' }
        },
      })
      .then((user) => this.#finish(user.displayName, user.username))
      .catch((e: unknown) => {
        if (abort.signal.aborted) return
        this.#state = { stage: 'phone', error: `QR login failed (${describeError(e)}). Log in with your phone number instead.` }
      })
  }

  async #enterPasswordStage(): Promise<void> {
    let hint: string | undefined
    try {
      hint = (await this.#client.getPasswordHint()) ?? undefined
    } catch {
      // The hint is optional.
    }
    this.#state = { stage: 'password', passwordHint: hint }
  }

  #finish(name: string, username: string | null): void {
    this.#state = { stage: 'done', account: username ? `${name} (@${username})` : name }
    this.#resolveDone({ name, username })
    this.stop('done')
  }

  async #handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    // DNS-rebinding protection: only answer requests addressed to our own origin.
    if (req.headers.host !== this.#origin.slice('http://'.length)) return this.#json(res, 421, { error: 'Wrong host' })

    const base = `/login/${this.#token}`
    const url = new URL(req.url ?? '/', this.#origin)
    const prefix = url.pathname.slice(0, base.length)
    if (!safeEqual(prefix, base)) return this.#json(res, 404, { error: 'Not found' })
    const action = url.pathname.slice(base.length) || '/'

    if (req.method === 'GET' && action === '/') {
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer',
        'X-Frame-Options': 'DENY',
        'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${this.#nonce}'; style-src 'nonce-${this.#nonce}'; img-src data:; connect-src 'self'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'`,
      })
      res.end(renderLoginPage(this.#nonce))
      return
    }
    if (req.method === 'GET' && action === '/state') return this.#json(res, 200, this.#state)

    if (req.method !== 'POST') return this.#json(res, 405, { error: 'Method not allowed' })
    if (req.headers.origin !== this.#origin) return this.#json(res, 403, { error: 'Cross-origin request refused' })
    if (!req.headers['content-type']?.startsWith('application/json')) return this.#json(res, 415, { error: 'JSON expected' })
    if (!this.active) return this.#json(res, 410, { error: 'This login link has expired. Ask Claude to log in again.' })

    const body = await readJson(req)
    const field = (name: string) => (typeof body[name] === 'string' ? (body[name] as string).trim() : '')

    const routes: Record<string, () => Promise<void>> = {
      '/use-phone': () => this.act('use_phone'),
      '/use-qr': () => this.act('use_qr'),
      '/phone': () => this.act('phone', field('phone')),
      '/code': () => this.act('code', field('code')),
      '/password': () => this.act('password', body.password),
    }
    const route = routes[action]
    if (!route) return this.#json(res, 404, { error: 'Not found' })
    await route()
    this.#json(res, 200, this.#state)
  }

  /** One step of the login, from the page or from the login pane. */
  async act(action: LoginAction, value?: unknown): Promise<void> {
    const text = typeof value === 'string' ? value.trim() : ''
    switch (action) {
      case 'use_phone':
        this.#qrAbort?.abort()
        this.#state = { stage: 'phone' }
        return
      case 'use_qr':
        this.#startQr()
        return
      case 'phone':
        return this.#submitPhone(text)
      case 'code':
        return this.#submitCode(text)
      case 'password':
        return this.#submitPassword(value)
    }
  }

  async #submitPhone(phone: string): Promise<void> {
    const normalized = phone.replace(/[\s()-]/g, '')
    if (!/^\+?\d{6,15}$/.test(normalized)) {
      this.#state = { stage: 'phone', error: 'Enter the phone number in international format, for example +44 7700 900123.' }
      return
    }
    try {
      const sent = await this.#client.sendCode({ phone: normalized })
      if (!('phoneCodeHash' in sent)) return this.#finish(sent.displayName, sent.username)
      this.#phone = normalized
      this.#phoneCodeHash = sent.phoneCodeHash
      this.#state = { stage: 'code', codeSentVia: describeCodeType(sent.type) }
    } catch (e) {
      this.#state = { stage: 'phone', error: describeError(e) }
    }
  }

  async #submitCode(code: string): Promise<void> {
    if (!/^\d{3,8}$/.test(code)) {
      this.#state = { ...this.#state, stage: 'code', error: 'Enter the digits of the login code.' }
      return
    }
    try {
      const user = await this.#client.signIn({ phone: this.#phone, phoneCodeHash: this.#phoneCodeHash, phoneCode: code })
      this.#finish(user.displayName, user.username)
    } catch (e) {
      if (tl.RpcError.is(e, 'SESSION_PASSWORD_NEEDED')) return this.#enterPasswordStage()
      this.#state = { ...this.#state, stage: 'code', error: describeError(e) }
    }
  }

  async #submitPassword(password: unknown): Promise<void> {
    if (typeof password !== 'string' || password === '') {
      this.#state = { ...this.#state, error: 'Enter your two-step verification password.' }
      return
    }
    // In the QR flow mtcute is waiting for the password; hand it over.
    if (this.#pendingPassword) {
      const resolve = this.#pendingPassword
      this.#pendingPassword = null
      this.#state = { ...this.#state, error: undefined }
      resolve(password)
      return
    }
    try {
      const user = await this.#client.checkPassword(password)
      this.#finish(user.displayName, user.username)
    } catch (e) {
      this.#state = { ...this.#state, stage: 'password', error: describeError(e) }
    }
  }

  #json(res: ServerResponse, status: number, data: unknown): void {
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
    res.end(JSON.stringify(data))
  }
}

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a)
  const bb = Buffer.from(b)
  return ab.length === bb.length && timingSafeEqual(ab, bb)
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  let size = 0
  const chunks: Buffer[] = []
  for await (const chunk of req) {
    size += (chunk as Buffer).length
    if (size > 4096) throw new Error('Request too large')
    chunks.push(chunk as Buffer)
  }
  try {
    const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

export function describeCodeType(type: string): string {
  switch (type) {
    case 'app':
      return 'a Telegram message on your other devices'
    case 'sms':
    case 'sms_word':
    case 'sms_phrase':
      return 'SMS'
    case 'call':
    case 'flash_call':
    case 'missed_call':
      return 'a phone call'
    case 'email':
      return 'email'
    case 'fragment':
      return 'fragment.com'
    default:
      return 'Telegram'
  }
}

const FRIENDLY_ERRORS: Record<string, string> = {
  PHONE_NUMBER_INVALID: 'Telegram does not recognise this phone number.',
  PHONE_NUMBER_BANNED: 'This phone number is banned from Telegram.',
  PHONE_CODE_INVALID: 'That code is wrong. Check it and try again.',
  PHONE_CODE_EXPIRED: 'The code has expired. Go back and request a new one.',
  PASSWORD_HASH_INVALID: 'Wrong password, try again.',
  API_ID_INVALID: 'Telegram rejected the app id. Check api_id and api_hash in the plugin settings.json (the `status` tool shows where it is).',
  API_ID_PUBLISHED_FLOOD: 'Telegram is limiting the built-in app id. Set your own api_id and api_hash in the plugin settings.json (the `status` tool shows where it is).',
}

export function describeError(e: unknown): string {
  if (tl.RpcError.is(e)) {
    if (e.is('FLOOD_WAIT_%d')) return `Too many attempts. Telegram asks to wait ${e.seconds} seconds.`
    return FRIENDLY_ERRORS[e.text] ?? `Telegram error ${e.text}`
  }
  return e instanceof Error ? e.message : String(e)
}
