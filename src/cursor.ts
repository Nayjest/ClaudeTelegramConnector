// Opaque pagination cursors.
//
// mtcute paginates with structured offsets (sometimes holding 64-bit Longs and
// byte arrays). Tools hand them to Claude as one base64url string, so Claude
// only ever passes back what it was given.

import { Long } from '@mtcute/core'

export function encodeCursor(offset: unknown): string | undefined {
  if (offset === undefined || offset === null) return undefined
  const json = JSON.stringify(offset, (_key, value: unknown) => {
    if (Long.isLong(value)) return { $long: value.toString() }
    if (value instanceof Uint8Array) return { $bytes: Buffer.from(value).toString('base64') }
    return value
  })
  return Buffer.from(json, 'utf8').toString('base64url')
}

export function decodeCursor<T>(cursor: string | undefined): T | undefined {
  if (!cursor) return undefined
  try {
    return JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'), (_key, value: unknown) => {
      if (value && typeof value === 'object') {
        const v = value as Record<string, unknown>
        if (typeof v.$long === 'string') return Long.fromString(v.$long)
        if (typeof v.$bytes === 'string') return new Uint8Array(Buffer.from(v.$bytes, 'base64'))
      }
      return value
    }) as T
  } catch {
    throw new Error('Invalid cursor. Pass the `next_cursor` value from a previous result unchanged.')
  }
}
