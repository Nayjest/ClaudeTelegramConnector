// Login inside the Claude session, through MCP elicitation dialogs.
//
// The client (Claude Code) shows a native input dialog and returns what the
// user typed straight to this server: it never enters Claude's context.
// Following the MCP spec, form dialogs ask only for the phone number and the
// one-time login code; the two-step verification password is a long-lived
// secret, so it goes through a URL dialog (a local page) instead.

import { tl } from '@mtcute/core'
import type { TelegramClient } from '@mtcute/core/client.js'

import { describeCodeType, describeError } from './login-server.ts'

/** A form-mode elicitation: returns the submitted fields, or null if the user declined or cancelled. */
export type FormDialog = (message: string, schema: FormSchema) => Promise<Record<string, unknown> | null>

export interface FormSchema {
  type: 'object'
  properties: Record<string, Record<string, unknown>>
  required?: string[]
}

export type InSessionResult =
  | { status: 'done'; name: string; username: string | null }
  | { status: 'cancelled' }
  | { status: 'use_page' }
  | { status: 'need_password' }
  | { status: 'failed'; error: string }

const MAX_ATTEMPTS = 3

export interface InSessionOptions {
  /** Offer QR login (which needs the local page) as an alternative to the phone number. */
  allowQr?: boolean
}

export async function loginInSession(client: TelegramClient, form: FormDialog, opts: InSessionOptions = {}): Promise<InSessionResult> {
  const allowQr = opts.allowQr ?? true
  let note = ''
  let phone = ''
  let sent: { phoneCodeHash: string; type: string } | null = null

  for (let attempt = 0; attempt < MAX_ATTEMPTS && !sent; attempt++) {
    const properties: FormSchema['properties'] = {
      phone: { type: 'string', title: 'Phone number', description: 'International format, for example +44 7700 900123' },
    }
    if (allowQr) {
      properties.method = {
        type: 'string',
        title: 'How to log in',
        oneOf: [
          { const: 'qr', title: 'Scan a QR code with Telegram on my phone (opens a page on this computer)' },
          { const: 'phone', title: 'Phone number and login code' },
        ],
        default: 'qr',
      }
    }
    const answer = await form(`${note}Log in to your Telegram account. Your phone number goes only to Telegram; Claude does not see it.`, {
      type: 'object',
      properties,
      required: allowQr ? ['method'] : ['phone'],
    })
    if (!answer) return { status: 'cancelled' }
    if (allowQr && answer.method === 'qr') return { status: 'use_page' }

    phone = String(answer.phone ?? '').replace(/[\s()-]/g, '')
    if (!/^\+?\d{6,15}$/.test(phone)) {
      note = 'That does not look like a phone number. '
      continue
    }
    try {
      const result = await client.sendCode({ phone })
      if (!('phoneCodeHash' in result)) return { status: 'done', name: result.displayName, username: result.username }
      sent = { phoneCodeHash: result.phoneCodeHash, type: result.type }
    } catch (e) {
      if (tl.RpcError.is(e, 'PHONE_NUMBER_INVALID')) {
        note = 'Telegram does not recognise that number. '
        continue
      }
      return { status: 'failed', error: describeError(e) }
    }
  }
  if (!sent) return { status: 'failed', error: 'No valid phone number entered.' }

  note = ''
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const answer = await form(`${note}Enter the login code Telegram sent via ${describeCodeType(sent.type)}.`, {
      type: 'object',
      properties: { code: { type: 'string', title: 'Login code', minLength: 3, maxLength: 8 } },
      required: ['code'],
    })
    if (!answer) return { status: 'cancelled' }
    const code = String(answer.code ?? '').replace(/\D/g, '')
    try {
      const user = await client.signIn({ phone, phoneCodeHash: sent.phoneCodeHash, phoneCode: code })
      return { status: 'done', name: user.displayName, username: user.username }
    } catch (e) {
      if (tl.RpcError.is(e, 'SESSION_PASSWORD_NEEDED')) return { status: 'need_password' }
      if (tl.RpcError.is(e, 'PHONE_CODE_INVALID') || tl.RpcError.is(e, 'PHONE_CODE_EMPTY')) {
        note = 'That code is wrong. '
        continue
      }
      return { status: 'failed', error: describeError(e) }
    }
  }
  return { status: 'failed', error: 'Too many wrong codes. Start the login again.' }
}
