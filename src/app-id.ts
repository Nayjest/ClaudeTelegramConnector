// Built-in Telegram application id of this connector.
//
// Every Telegram client identifies itself with an app id (api_id + api_hash)
// registered at https://my.telegram.org. It identifies the *application*, not
// a user, and gives no access to any account.
//
// Why it is encoded: bots scrape public repositories for api_hash values to
// use in spam, and Telegram then blocks the leaked id for everyone
// (API_ID_PUBLISHED_FLOOD). Storing it encoded keeps it out of plain-text
// searches. This is NOT a security measure: anyone can decode it with the
// function below, exactly like extracting it from an official app's binary.
//
// Set with `node scripts/set-app-id.ts`; never paste the plain values here.

export const ENCODED_APP_ID = ''

const KEY = 'unofficial-telegram-client'

export function encodeAppId(apiId: number, apiHash: string): string {
  return xor(Buffer.from(`${apiId}:${apiHash}`, 'utf8')).toString('base64url')
}

export function decodeAppId(encoded: string = ENCODED_APP_ID): { apiId: number; apiHash: string } | null {
  if (!encoded) return null
  const [id, hash] = xor(Buffer.from(encoded, 'base64url')).toString('utf8').split(':')
  const apiId = Number(id)
  if (!Number.isInteger(apiId) || apiId <= 0 || !hash || !/^[0-9a-f]{32}$/i.test(hash)) return null
  return { apiId, apiHash: hash }
}

function xor(data: Buffer): Buffer {
  const key = Buffer.from(KEY, 'utf8')
  return Buffer.from(data.map((byte, i) => byte ^ key[i % key.length]!))
}
