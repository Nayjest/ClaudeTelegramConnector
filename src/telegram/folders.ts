// The person's chat folders, for the list_folders tool and the Chats tab's folder filters (browse.ts).
//
// One messages.getDialogFilters request, kept a minute per client, so the tool, the pane's chips and a
// folder's chat list share it.

import type { tl } from '@mtcute/core'
import type { TelegramClient } from '@mtcute/core/client.js'

/** A folder of the person's own: everything but Telegram's built-in "All chats". */
export type Folder = tl.RawDialogFilter | tl.RawDialogFilterChatlist

const KEPT_MS = 60_000

let cache: { client: TelegramClient; at: number; value: Promise<tl.messages.RawDialogFilters> } | null = null

/** The person's folders, in the order Telegram lists them. */
export async function foldersOf(client: TelegramClient): Promise<Folder[]> {
  if (cache?.client !== client || Date.now() - cache.at > KEPT_MS) {
    const value = client.getFolders()
    cache = { client, at: Date.now(), value }
    value.catch(() => (cache = null))
  }
  const { filters } = await cache.value
  return filters.filter((f): f is Folder => f._ !== 'dialogFilterDefault')
}

/** Folders as the pane's chips show them: id, title and the folder's emoji where it has one. */
export async function folderChips(client: TelegramClient): Promise<{ folders: { id: number; title: string; emoji?: string }[] }> {
  const folders = await foldersOf(client)
  return { folders: folders.map((f) => ({ id: f.id, title: f.title.text, ...(f.emoticon ? { emoji: f.emoticon } : {}) })) }
}
