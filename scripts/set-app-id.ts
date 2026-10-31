// Stores the connector's built-in Telegram app id in src/app-id.ts, encoded.
// Run locally and type the values from https://my.telegram.org/apps:
//
//   node scripts/set-app-id.ts
//
// The plain api_hash is never written to disk or printed.

import { readFileSync, writeFileSync } from 'node:fs'
import { stdin, stdout } from 'node:process'
import { createInterface } from 'node:readline/promises'

import { decodeAppId, encodeAppId } from '../src/app-id.ts'

const rl = createInterface({ input: stdin, output: stdout })
const apiId = Number((await rl.question('api_id: ')).trim())
const apiHash = (await rl.question('api_hash: ')).trim()
rl.close()

if (!Number.isInteger(apiId) || apiId <= 0 || !/^[0-9a-f]{32}$/i.test(apiHash)) {
  console.error('api_id must be a positive number and api_hash 32 hex characters, as shown at https://my.telegram.org/apps.')
  process.exit(1)
}

const encoded = encodeAppId(apiId, apiHash)
const decoded = decodeAppId(encoded)
if (decoded?.apiId !== apiId || decoded.apiHash !== apiHash) throw new Error('Encoding round-trip failed')

const file = new URL('../src/app-id.ts', import.meta.url)
const source = readFileSync(file, 'utf8')
const updated = source.replace(/export const ENCODED_APP_ID = '[^']*'/, `export const ENCODED_APP_ID = '${encoded}'`)
if (updated === source && !source.includes(encoded)) throw new Error('ENCODED_APP_ID line not found in src/app-id.ts')
writeFileSync(file, updated)
console.log(`Saved the encoded app id (api_id ${apiId}) to src/app-id.ts.`)
