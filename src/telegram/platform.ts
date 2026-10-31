// Node.js platform glue for @mtcute/core.
//
// Adapted from @mtcute/node (MIT, (c) alina sireneva, https://github.com/mtcute/mtcute).
// We don't depend on @mtcute/node itself because it pulls in the native
// `better-sqlite3` module, which cannot be built when Claude Code installs
// plugin dependencies with `--ignore-scripts`. Two deliberate differences:
//  - logs go to stderr, because stdout carries the MCP protocol;
//  - the device model names this connector, so the session is recognisable
//    in Telegram's "Active sessions" list.

import { createCipheriv, createDecipheriv, createHash, createHmac, pbkdf2, randomFillSync } from 'node:crypto'
import { createReadStream, ReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import * as os from 'node:os'
import { basename } from 'node:path'
import { Readable } from 'node:stream'
import { deflateSync, gunzipSync } from 'node:zlib'

import { connectTcp, nodeReadableToFuman } from '@fuman/node'
import { IntermediatePacketCodec } from '@mtcute/core'
import type { ICorePlatform, ITelegramConnection, TelegramTransport, UploadFileLike } from '@mtcute/core'
import { BaseCryptoProvider } from '@mtcute/core/utils.js'
import type { IAesCtr, ICryptoProvider, IEncryptionScheme } from '@mtcute/core/utils.js'

const LEVEL_NAMES = ['', 'ERR', 'WRN', 'INF', 'DBG', 'VRB']

/** Second half of the key that decrypts the built-in app id (see ../app-id.ts). */
export const APP_ID_KEY_SALT = 'tl-layer/device-model/0f6c2a91'

export const DEVICE_MODEL =`Unofficial Telegram Client for Claude (${os.type()} ${os.arch()})`

export class NodePlatform implements ICorePlatform {
  readonly logLevel: number

  constructor(logLevel: number) {
    this.logLevel = logLevel
  }

  getDeviceModel(): string {
    return DEVICE_MODEL
  }

  getDefaultLogLevel(): number {
    return this.logLevel
  }

  log(_color: number, level: number, tag: string, fmt: string, args: unknown[]): void {
    console.error(`%s [%s] [%s] ${fmt}`, new Date().toISOString(), LEVEL_NAMES[level], tag, ...args)
  }

  beforeExit(fn: () => void): () => void {
    process.once('beforeExit', fn)
    return () => process.off('beforeExit', fn)
  }

  async normalizeFile(file: UploadFileLike) {
    if (typeof file === 'string') {
      file = createReadStream(file)
    }
    if (file instanceof ReadStream) {
      const path = file.path.toString()
      return { file: nodeReadableToFuman(file), fileName: basename(path), fileSize: (await stat(path)).size }
    }
    if (file instanceof Readable) {
      return { file: nodeReadableToFuman(file) }
    }
    return null
  }
}

export const tcpTransport: TelegramTransport = {
  async connect(dc, abortSignal): Promise<ITelegramConnection> {
    const conn = await connectTcp({ address: dc.ipAddress, port: dc.port }, abortSignal)
    conn.setNoDelay(true)
    conn.setKeepAlive(true)
    return conn
  },
  packetCodec: () => new IntermediatePacketCodec(),
}

export class NodeCryptoProvider extends BaseCryptoProvider implements ICryptoProvider {
  createAesCtr(key: Uint8Array, iv: Uint8Array): IAesCtr {
    const cipher = createCipheriv(`aes-${key.length * 8}-ctr`, key, iv)
    return { process: (data: Uint8Array) => cipher.update(data) }
  }

  pbkdf2(password: Uint8Array, salt: Uint8Array, iterations: number, keylen = 64, algo = 'sha512'): Promise<Uint8Array> {
    return new Promise((resolve, reject) =>
      pbkdf2(password, salt, iterations, keylen, algo, (err, buf) => (err !== null ? reject(err) : resolve(buf))),
    )
  }

  sha1(data: Uint8Array): Uint8Array {
    return createHash('sha1').update(data).digest()
  }

  sha256(data: Uint8Array): Uint8Array {
    return createHash('sha256').update(data).digest()
  }

  hmacSha256(data: Uint8Array, key: Uint8Array): Uint8Array {
    return createHmac('sha256', key).update(data).digest()
  }

  gzip(data: Uint8Array, maxSize: number): Uint8Array | null {
    try {
      return deflateSync(data, { maxOutputLength: maxSize })
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ERR_BUFFER_TOO_LARGE') return null
      throw e
    }
  }

  gunzip(data: Uint8Array): Uint8Array {
    return gunzipSync(data)
  }

  randomFill(buf: Uint8Array): void {
    randomFillSync(buf)
  }

  async initialize(): Promise<void> {
    // Nothing to load: AES-IGE below uses Node's own AES instead of mtcute's wasm module,
    // so the server ships as plain JavaScript with no binary files.
  }

  createAesIge(key: Uint8Array, iv: Uint8Array): IEncryptionScheme {
    return {
      encrypt: (data: Uint8Array) => aesIge(key, iv, data, true),
      decrypt: (data: Uint8Array) => aesIge(key, iv, data, false),
    }
  }
}

/**
 * AES-256 in IGE mode, as MTProto uses it, built on AES-ECB from node:crypto.
 * iv is 32 bytes: the first half chains ciphertext, the second plaintext.
 * Encrypt: c = E(p xor x) xor y; then x = c, y = p.
 * Decrypt: p = D(c xor y) xor x; then x = c, y = p.
 */
export function aesIge(key: Uint8Array, iv: Uint8Array, data: Uint8Array, encrypt: boolean): Uint8Array {
  if (data.length % 16 !== 0) throw new Error('AES-IGE data length must be a multiple of 16')
  const cipher = encrypt ? createCipheriv('aes-256-ecb', key, null) : createDecipheriv('aes-256-ecb', key, null)
  cipher.setAutoPadding(false)
  const out = new Uint8Array(data.length)
  let x = Buffer.from(iv.subarray(0, 16))
  let y = Buffer.from(iv.subarray(16, 32))
  const block = Buffer.alloc(16)
  for (let off = 0; off < data.length; off += 16) {
    const input = data.subarray(off, off + 16)
    const pre = encrypt ? x : y
    const post = encrypt ? y : x
    for (let i = 0; i < 16; i++) block[i] = input[i]! ^ pre[i]!
    const processed = cipher.update(block)
    for (let i = 0; i < 16; i++) out[off + i] = processed[i]! ^ post[i]!
    const result = out.subarray(off, off + 16)
    if (encrypt) {
      x = Buffer.from(result)
      y = Buffer.from(input)
    } else {
      y = Buffer.from(result)
      x = Buffer.from(input)
    }
  }
  return out
}
