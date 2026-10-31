// Built-in Telegram application id of this connector.
//
// Every Telegram client identifies itself with an app id (api_id + api_hash)
// registered at https://my.telegram.org. It identifies the *application*, not
// a user, and gives no access to any account.
//
// Why it is encrypted: bots scrape public repositories for api_hash values to
// use in spam, and Telegram then blocks the leaked id for everyone
// (API_ID_PUBLISHED_FLOOD). The value below is AES-256-GCM encrypted with a key
// derived (scrypt) from APP_ID_KEY_PART here and APP_ID_KEY_SALT in
// telegram/platform.ts, so neither file alone yields it. This is NOT a security
// boundary: the plugin decrypts it locally, exactly like an official app
// carrying its id inside its binary.
//
// Set with `npm run set-app-id`; never paste the plain values here.

import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto'

import { APP_ID_KEY_SALT } from './telegram/platform.ts'

export const ENCRYPTED_APP_ID = 'k1YsD_v9CEqcI3jzM3YmByVERnBk3kZaB4z2HJPHqTfsuqcB-R0SCP7HE6cYpPoMFSxCx_Dk3-JQBou1WEnVuU4J5kL-'

const APP_ID_KEY_PART = 'mtproto/initConnection/app'
const AAD = Buffer.from('unofficial-telegram-client:app-id:v1')

function key(): Buffer {
  return scryptSync(APP_ID_KEY_PART, APP_ID_KEY_SALT, 32, { N: 2 ** 14, r: 8, p: 1 })
}

export function encryptAppId(apiId: number, apiHash: string): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key(), iv).setAAD(AAD)
  const data = Buffer.concat([cipher.update(`${apiId}:${apiHash}`, 'utf8'), cipher.final()])
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64url')
}

export function decryptAppId(encrypted: string = ENCRYPTED_APP_ID): { apiId: number; apiHash: string } | null {
  if (!encrypted) return null
  try {
    const raw = Buffer.from(encrypted, 'base64url')
    const decipher = createDecipheriv('aes-256-gcm', key(), raw.subarray(0, 12)).setAAD(AAD)
    decipher.setAuthTag(raw.subarray(12, 28))
    const [id, hash] = Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8').split(':')
    const apiId = Number(id)
    if (!Number.isInteger(apiId) || apiId <= 0 || !hash || !/^[0-9a-f]{32}$/i.test(hash)) return null
    return { apiId, apiHash: hash }
  } catch {
    return null
  }
}
