// Chat photos and message photos for the dashboard, fetched from the plugin's server (/picture) only for
// what a pane lists, two at a time, and kept for the session.
//
// The pictures live in this module, not in $.state: they are tens of kilobytes each. A small counter atom
// is bumped when one arrives, and the drawings that read it redraw. A reload starts the cache over.

import { atom, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import { callServer, onAccountChange } from './server'

export type Picture = { mime: string; data: string }

const version = atom({ plugin: 'unofficial-telegram-client', key: 'pictures' } as const, 0)

const AT_ONCE = 2
const KEPT = 300

// Fetched pictures (null: the chat or message has none), the keys asked for, and the queue.
const pictures = new Map<string, Picture | null>()
const asked = new Set<string>()
const queue: { key: string; chat: number; message?: number }[] = []
let running = 0
// After a refusal (Telegram's flood wait), nothing more is asked until then.
let pausedUntil = 0
// Bumped when the account changes, so a fetch that was running then is dropped when it lands.
let generation = 0

// Ids are the same across accounts but a message id isn't the same message: after a logout or a login
// to another account, nothing fetched for the last one is shown.
onAccountChange(() => {
  generation++
  pictures.clear()
  asked.clear()
  queue.length = 0
})

const keyOf = (chat: number, message?: number) => (message === undefined ? `c${chat}` : `m${chat}:${message}`)

/** A fetched picture, or undefined while it isn't (or can't be). */
export function pictureOf(chat: number, message?: number): Picture | undefined {
  return pictures.get(keyOf(chat, message)) ?? undefined
}

/** Asks for the pictures of what a pane lists; each is fetched once, in the order given. */
export function wantPictures($: EngineInterface, wanted: readonly { chat: number; message?: number }[]): void {
  for (const w of wanted) {
    const key = keyOf(w.chat, w.message)
    if (asked.has(key)) continue
    asked.add(key)
    queue.push({ key, ...w })
  }
  pump($)
}

function pump($: EngineInterface): void {
  while (running < AT_ONCE && queue.length > 0 && Date.now() >= pausedUntil) {
    const next = queue.shift()!
    running++
    void fetchOne($, next).finally(() => {
      running--
      pump($)
    })
  }
}

async function fetchOne($: EngineInterface, w: { key: string; chat: number; message?: number }): Promise<void> {
  const started = generation
  try {
    const res = await callServer($, 'picture', w.message === undefined ? { chat: w.chat } : { chat: w.chat, message: w.message })
    if (started !== generation) return
    if (!res) {
      asked.delete(w.key)
      return
    }
    if (res.isError) {
      // Telegram asked to wait, or the download failed: ask again later, not now.
      asked.delete(w.key)
      const seconds = Number(/wait (\d+) s/.exec(res.text)?.[1] ?? 30)
      pausedUntil = Date.now() + seconds * 1000
      $.clock.after(seconds * 1000, () => pump($))
      return
    }
    const p = JSON.parse(res.text) as { mime?: unknown; data?: unknown }
    const picture = typeof p.mime === 'string' && typeof p.data === 'string' ? { mime: p.mime, data: p.data } : null
    pictures.set(w.key, picture)
    if (pictures.size > KEPT) {
      const oldest = pictures.keys().next().value!
      pictures.delete(oldest)
      asked.delete(oldest)
    }
    if (picture) await update($, version, (n) => n + 1)
  } catch {
    asked.delete(w.key)
  }
}
