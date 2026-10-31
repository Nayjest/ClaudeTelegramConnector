// Stores the connector's built-in Telegram app id in src/app-id.ts, encrypted.
// Run locally and type the values from https://my.telegram.org/apps:
//
//   node scripts/set-app-id.ts
//
// The plain api_hash is never written to disk or printed.

import { readFileSync, writeFileSync } from 'node:fs'
import { stdin, stdout } from 'node:process'
import { createInterface } from 'node:readline/promises'
import { Readable } from 'node:stream'

import { decryptAppId, encryptAppId } from '../src/app-id.ts'

async function readValues(): Promise<[string, string]> {
  // Piped input (`printf 'id\nhash\n' | ...`): read both lines at once.
  if (!stdin.isTTY) {
    const lines = (await new Response(Readable.toWeb(stdin) as ReadableStream).text()).split(/\r?\n/)
    return [lines[0] ?? '', lines[1] ?? '']
  }
  const rl = createInterface({ input: stdin, output: stdout })
  try {
    return [await rl.question('api_id: '), await rl.question('api_hash: ')]
  } finally {
    rl.close()
  }
}

const [rawId, rawHash] = await readValues()
const apiId = Number(rawId.trim())
const apiHash = rawHash.trim()

if (!Number.isInteger(apiId) || apiId <= 0 || !/^[0-9a-f]{32}$/i.test(apiHash)) {
  console.error('api_id must be a positive number and api_hash 32 hex characters, as shown at https://my.telegram.org/apps.')
  process.exit(1)
}

const encoded = encryptAppId(apiId, apiHash)
const decoded = decryptAppId(encoded)
if (decoded?.apiId !== apiId || decoded.apiHash !== apiHash) throw new Error('Encryption round-trip failed')

const file = new URL('../src/app-id.ts', import.meta.url)
const source = readFileSync(file, 'utf8')
const updated = source.replace(/export const ENCRYPTED_APP_ID = '[^']*'/, `export const ENCRYPTED_APP_ID = '${encoded}'`)
if (updated === source && !source.includes(encoded)) throw new Error('ENCRYPTED_APP_ID line not found in src/app-id.ts')
writeFileSync(file, updated)
console.log(`Saved the encrypted app id (api_id ${apiId}) to src/app-id.ts.`)
