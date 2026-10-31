import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { tl } from '@mtcute/core'
import type { TelegramClient } from '@mtcute/core/client.js'

import { loginInSession } from '../src/auth/in-session.ts'
import type { FormDialog } from '../src/auth/in-session.ts'

const user = { displayName: 'Test User', username: 'tester' }

function fakeClient(opts: { password?: boolean } = {}) {
  const calls: string[] = []
  const client = {
    sendCode: async ({ phone }: { phone: string }) => {
      calls.push(`sendCode ${phone}`)
      if (phone !== '+99966012345') throw new tl.RpcError(400, 'PHONE_NUMBER_INVALID')
      return { phoneCodeHash: 'hash', type: 'app' }
    },
    signIn: async ({ phoneCode }: { phoneCode: string }) => {
      calls.push(`signIn ${phoneCode}`)
      if (phoneCode !== '11111') throw new tl.RpcError(400, 'PHONE_CODE_INVALID')
      if (opts.password) throw new tl.RpcError(401, 'SESSION_PASSWORD_NEEDED')
      return user
    },
  } as unknown as TelegramClient
  return { client, calls }
}

/** Answers dialogs in order and records the messages shown. */
function scripted(answers: (Record<string, unknown> | null)[]) {
  const shown: string[] = []
  const form: FormDialog = async (message, schema) => {
    shown.push(message)
    assert.equal(schema.type, 'object')
    for (const prop of Object.values(schema.properties)) {
      assert.notEqual(prop.format, 'password', 'form dialogs must not ask for passwords')
    }
    if (answers.length === 0) throw new Error(`unexpected dialog: ${message}`)
    return answers.shift()!
  }
  return { form, shown }
}

describe('in-session login', () => {
  it('logs in with phone and code in two dialogs', async () => {
    const { client, calls } = fakeClient()
    const { form, shown } = scripted([{ method: 'phone', phone: '+999 660 12345' }, { code: '11111' }])
    assert.deepEqual(await loginInSession(client, form), { status: 'done', name: 'Test User', username: 'tester' })
    assert.deepEqual(calls, ['sendCode +99966012345', 'signIn 11111'])
    assert.match(shown[1]!, /sent via a Telegram message/)
  })

  it('asks again after a wrong number or code, explaining why', async () => {
    const { client } = fakeClient()
    const { form, shown } = scripted([
      { method: 'phone', phone: 'abc' },
      { method: 'phone', phone: '+15550100' },
      { method: 'phone', phone: '+99966012345' },
      { code: '22222' },
      { code: '1 1 1 1 1' },
    ])
    assert.equal((await loginInSession(client, form)).status, 'done')
    assert.match(shown[1]!, /does not look like a phone number/)
    assert.match(shown[2]!, /does not recognise/)
    assert.match(shown[4]!, /code is wrong/)
  })

  it('hands the two-step password over to the page instead of a form', async () => {
    const { client } = fakeClient({ password: true })
    const { form, shown } = scripted([{ method: 'phone', phone: '+99966012345' }, { code: '11111' }])
    assert.deepEqual(await loginInSession(client, form), { status: 'need_password' })
    assert.equal(shown.length, 2)
  })

  it('switches to the page for QR login', async () => {
    const { client, calls } = fakeClient()
    const { form } = scripted([{ method: 'qr' }])
    assert.deepEqual(await loginInSession(client, form), { status: 'use_page' })
    assert.deepEqual(calls, [])
  })

  it('asks only for the phone number when QR is not available', async () => {
    const { client } = fakeClient()
    const fields: string[][] = []
    const form: FormDialog = async (_message, schema) => {
      fields.push(Object.keys(schema.properties))
      return fields.length === 1 ? { phone: '+99966012345' } : { code: '11111' }
    }
    assert.equal((await loginInSession(client, form, { allowQr: false })).status, 'done')
    assert.deepEqual(fields[0], ['phone'])
  })

  it('stops when the user closes a dialog', async () => {
    const { client } = fakeClient()
    assert.deepEqual(await loginInSession(client, scripted([null]).form), { status: 'cancelled' })
    assert.deepEqual(await loginInSession(client, scripted([{ method: 'phone', phone: '+99966012345' }, null]).form), {
      status: 'cancelled',
    })
  })

  it('gives up after three wrong codes', async () => {
    const { client } = fakeClient()
    const { form } = scripted([{ method: 'phone', phone: '+99966012345' }, { code: '1' }, { code: '2' }, { code: '3' }])
    const result = await loginInSession(client, form)
    assert.equal(result.status, 'failed')
  })
})
