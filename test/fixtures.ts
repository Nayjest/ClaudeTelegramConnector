// Canned Telegram data built from raw TL objects, so mtcute's own Message and Dialog classes
// (and so the real formatters) run on it. Deterministic: the same data on every run.
// Used by scripts/measure-tokens.ts and the result-shape tests.

import { Chat, Dialog, Long, Message, PeersIndex, User } from '@mtcute/core'
import type { tl } from '@mtcute/core'
import { getMarkedPeerId, makeArrayPaginated } from '@mtcute/core/utils.js'

export const SELF_ID = 777

/** A small seeded PRNG (mulberry32): fixtures stay the same between runs. */
function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = seed
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const NAMES: [string, string, string | undefined][] = [
  ['Sam', 'Keller', 'sam_k'],
  ['Anna', 'Petrova', 'anna_p'],
  ['Lena', 'Novak', 'lena_novak'],
  ['Alex', 'Kim', 'alexkim'],
  ['Pavel', 'Sokolov', undefined],
  ['Maria', 'Garcia', 'mgarcia'],
  ['Olga', 'Ivanova', undefined],
  ['Tom', 'Becker', 'tbecker'],
  ['Yuki', 'Tanaka', 'yuki_t'],
  ['Omar', 'Haddad', undefined],
  ['Chloe', 'Martin', 'chloe_m'],
  ['Dmytro', 'Kovalenko', 'dkoval'],
]

const SHORT = [
  'Sounds good, thanks!',
  'Can you send me the latest version?',
  'I will be 10 minutes late.',
  'Done, merged into main.',
  'Who is joining the call at 3?',
  'Looks fine to me 👍',
  'Let me check and get back to you.',
  'The staging server is back up.',
  'Any update on the invoice?',
  'Great job everyone!',
  'Moving the meeting to Thursday.',
  'Did anyone see the new spec?',
]

const MEDIUM = [
  'I went through the API spec again and I think the pagination part needs another look: the cursor is not documented and the examples still use offsets.',
  'Quick summary of today: deploy went fine, two small bugs in the settings page, and the customer wants a demo next week. I will set up the call.',
  'The invoice for October is attached. Please check the hours on the second page, I think the Tuesday entry is wrong, it should be 6 and not 8.',
  'Reminder: the office is closed on Monday. If you need access to the lab, ask Pavel before Friday so he can arrange the keys.',
  'I tried the new build on Windows and the login works now, but the QR code takes a few seconds to show up on the first start.',
]

const LONG = [
  'Release notes for 2.4, in short. The sync engine was rewritten: conflicts are now resolved per field instead of per record, so two people editing different fields of the same item no longer overwrite each other. Uploads resume after a dropped connection. The mobile app got offline search, which indexes the last 30 days on the device. Known issues: the export to CSV still ignores custom columns, and the dark theme has low contrast in the calendar view. Both are planned for 2.4.1 next week. Please report anything else in this group, with steps to reproduce and the app version from the About screen. Thanks to everyone who tested the betas over the last month, especially the people who sent logs.',
  'Long thread from the planning meeting, for those who missed it. We agreed to move the deadline to Friday November 6, because the payment provider needs another week for the review. Lena owns the API spec and asks for reviews by Wednesday. Tom will prepare the staging environment with the new database, which needs the migration scripts from Dmytro first. Marketing wants screenshots by Thursday, so the UI must be frozen on Wednesday evening. Open questions: who handles the support inbox during the launch week, and whether we keep the old endpoints for one more release. Please answer in the thread, not in private messages, so everyone sees it.',
]

const CHANNEL_POSTS = [
  'Node.js 26 is out: what changed. The new release ships a stable permission model, a faster test runner with snapshot support, and native TypeScript type stripping enabled by default. The minimum supported macOS is now 13. Read the full changelog and the migration notes before upgrading production servers, since a few deprecated crypto APIs were removed.',
  'Five tools we used this week: a terminal multiplexer with sessions that survive reboots, a local-first notes app, a diff viewer for large JSON files, a Postgres GUI that runs in the browser, and a tiny CLI to rename photos by their EXIF date.',
  'Opinion: most teams do not need microservices. A well-structured monolith with clear module boundaries is easier to test, deploy and reason about. Split services only when an organisational boundary or a scaling need forces you to.',
]

export interface Fixtures {
  self: User
  users: User[]
  group: Chat
  channel: Chat
  /** Messages per chat id, newest first. */
  history: Map<number, Message[]>
  dialogs: Dialog[]
  /** A global search's matches, newest first. */
  searchHits: Message[]
  peers: PeersIndex
}

const accessHash = (n: number) => Long.fromNumber(n * 7919)
const fileRef = new Uint8Array([1, 2, 3, 4])

function rawUser(id: number, [first, last, username]: [string, string, string | undefined], extra: Partial<tl.RawUser> = {}): tl.RawUser {
  return { _: 'user', id, accessHash: accessHash(id), firstName: first, lastName: last, username, contact: id < 120, ...extra } as tl.RawUser
}

function rawChannel(id: number, title: string, username: string | undefined, megagroup: boolean): tl.RawChannel {
  return {
    _: 'channel',
    id,
    accessHash: accessHash(id),
    title,
    username,
    megagroup,
    broadcast: !megagroup,
    date: 1_700_000_000,
    photo: { _: 'chatPhotoEmpty' },
    participantsCount: megagroup ? 12 : 48_000,
  } as tl.RawChannel
}

function photo(id: number): tl.RawMessageMediaPhoto {
  return {
    _: 'messageMediaPhoto',
    photo: {
      _: 'photo',
      id: Long.fromNumber(id),
      accessHash: accessHash(id),
      fileReference: fileRef,
      date: 1_761_000_000,
      dcId: 2,
      sizes: [
        { _: 'photoSize', type: 's', w: 90, h: 68, size: 1_500 },
        { _: 'photoSize', type: 'm', w: 320, h: 240, size: 18_000 },
        { _: 'photoSize', type: 'x', w: 800, h: 600, size: 82_000 },
        { _: 'photoSizeProgressive', type: 'y', w: 1280, h: 960, sizes: [40_000, 120_000, 190_000] },
      ],
    },
  } as tl.RawMessageMediaPhoto
}

function documentMedia(id: number, fileName: string, mimeType: string, size: number): tl.RawMessageMediaDocument {
  return {
    _: 'messageMediaDocument',
    document: {
      _: 'document',
      id: Long.fromNumber(id),
      accessHash: accessHash(id),
      fileReference: fileRef,
      date: 1_761_000_000,
      mimeType,
      size,
      dcId: 2,
      attributes: [{ _: 'documentAttributeFilename', fileName }],
    },
  } as tl.RawMessageMediaDocument
}

function webpage(id: number, url: string, title: string): tl.RawMessageMediaWebPage {
  return {
    _: 'messageMediaWebPage',
    webpage: {
      _: 'webPage',
      id: Long.fromNumber(id),
      url,
      displayUrl: url.replace(/^https?:\/\//, ''),
      hash: 0,
      type: 'article',
      siteName: 'Example News',
      title,
      description: 'A longer description of the linked article that Telegram shows under the title in its preview card.',
    },
  } as tl.RawMessageMediaWebPage
}

const peerUser = (userId: number): tl.RawPeerUser => ({ _: 'peerUser', userId })
const peerChannel = (channelId: number): tl.RawPeerChannel => ({ _: 'peerChannel', channelId })

/** Builds the whole data set. */
export function makeFixtures(): Fixtures {
  const rand = rng(42)
  const pick = <T>(list: T[]): T => list[Math.floor(rand() * list.length)]!
  const text = (): string => {
    const r = rand()
    return r < 0.65 ? pick(SHORT) : r < 0.92 ? pick(MEDIUM) : pick(LONG)
  }

  const rawUsers = NAMES.map((n, i) => rawUser(i === 0 ? SELF_ID : 100 + i, n, i === 0 ? { self: true } : {}))
  rawUsers.push(rawUser(900, ['Promo', 'Bot', 'promo_bot'], { bot: true, botInfoVersion: 1 }))
  // Contacts and chats for the dialog list.
  for (let i = 0; i < 30; i++) rawUsers.push(rawUser(200 + i, [`Contact${i}`, `Person${i}`, i % 2 ? `contact_${i}` : undefined]))

  const GROUP = 2020202
  const CHANNEL = 3030303
  const rawChats: tl.TypeChat[] = [rawChannel(GROUP, 'Project X', undefined, true), rawChannel(CHANNEL, 'Tech Digest', 'techdigest', false)]
  for (let i = 0; i < 14; i++) rawChats.push(rawChannel(4000000 + i, `Group ${i}`, i % 3 ? undefined : `group_${i}`, i % 2 === 0))

  const peers = new PeersIndex(new Map(rawUsers.map((u) => [u.id, u])), new Map(rawChats.map((c) => [c.id, c])))
  const members = rawUsers.slice(0, 12)

  const history = new Map<number, Message[]>()
  const all: Message[] = []
  let date = 1_761_900_000

  // Project X: 120 group messages from 12 people, with replies, media, reactions and edits.
  const group: Message[] = []
  for (let id = 9200; id > 9080; id--) {
    date -= Math.floor(rand() * 900)
    const from = pick(members)
    const r = rand()
    const media = r < 0.08 ? photo(id) : r < 0.12 ? documentMedia(id, `spec-v${id % 7}.pdf`, 'application/pdf', 240_000 + id) : r < 0.16 ? webpage(id, `https://example.com/post/${id}`, 'Why the API spec matters') : undefined
    const raw: tl.RawMessage = {
      _: 'message',
      id,
      peerId: peerChannel(GROUP),
      fromId: peerUser(from.id),
      out: from.id === SELF_ID,
      date,
      message: media?._ === 'messageMediaPhoto' && rand() < 0.5 ? '' : text(),
      media,
      replyTo: rand() < 0.3 ? { _: 'messageReplyHeader', replyToMsgId: id + 1 + Math.floor(rand() * 5) } : undefined,
      editDate: rand() < 0.1 ? date + 60 : undefined,
      reactions:
        rand() < 0.2
          ? { _: 'messageReactions', results: [{ _: 'reactionCount', reaction: { _: 'reactionEmoji', emoticon: '👍' }, count: 1 + Math.floor(rand() * 4) }] }
          : undefined,
    } as tl.RawMessage
    group.push(new Message(raw, peers))
  }
  history.set(-1000000000000 - GROUP, group)
  all.push(...group)

  // Tech Digest: 60 channel posts with views, links and forwards.
  const channel: Message[] = []
  for (let id = 860; id > 800; id--) {
    date -= 3600 + Math.floor(rand() * 7200)
    const raw: tl.RawMessage = {
      _: 'message',
      id,
      peerId: peerChannel(CHANNEL),
      post: true,
      date,
      message: pick(CHANNEL_POSTS),
      media: rand() < 0.3 ? webpage(id, `https://example.com/news/${id}`, 'Read more') : rand() < 0.2 ? photo(id) : undefined,
      views: 2000 + Math.floor(rand() * 20000),
      forwards: Math.floor(rand() * 50),
      fwdFrom: rand() < 0.1 ? { _: 'messageFwdHeader', date: date - 100, fromName: 'Dev Weekly' } : undefined,
      reactions: { _: 'messageReactions', results: [{ _: 'reactionCount', reaction: { _: 'reactionEmoji', emoticon: '🔥' }, count: 10 + Math.floor(rand() * 90) }] },
    } as tl.RawMessage
    channel.push(new Message(raw, peers))
  }
  history.set(-1000000000000 - CHANNEL, channel)
  all.push(...channel)

  // Private chats: 30 messages each with Anna and Alex.
  for (const userId of [101, 103]) {
    const list: Message[] = []
    for (let id = 5600; id > 5570; id--) {
      date -= Math.floor(rand() * 3000)
      const out = rand() < 0.45
      const raw: tl.RawMessage = { _: 'message', id, peerId: peerUser(userId), fromId: out ? peerUser(SELF_ID) : undefined, out, date, message: text() } as tl.RawMessage
      list.push(new Message(raw, peers))
    }
    history.set(userId, list)
    all.push(...list)
  }

  // 50 dialogs: the chats above, 14 more groups and channels, and private chats.
  const dialogPeers: tl.TypePeer[] = [
    peerUser(101),
    peerChannel(GROUP),
    peerChannel(CHANNEL),
    peerUser(103),
    peerUser(900),
    ...rawChats.slice(2).map((c) => peerChannel(c.id)),
    ...rawUsers.slice(13, 13 + 31).map((u) => peerUser(u.id)),
  ].slice(0, 50)
  const dialogs = dialogPeers.map((peer, i) => {
    const markedId = peer._ === 'peerUser' ? peer.userId : -1000000000000 - (peer as tl.RawPeerChannel).channelId
    const top = history.get(markedId)?.[0]?.raw as tl.RawMessage | undefined
    const last: tl.RawMessage =
      top ??
      ({
        _: 'message',
        id: 1000 + i,
        peerId: peer,
        fromId: peer._ === 'peerChannel' ? peerUser(pick(members).id) : undefined,
        date: date - i * 5000,
        message: text(),
        media: rand() < 0.1 ? photo(i) : undefined,
      } as tl.RawMessage)
    const unread = i < 12 ? Math.floor(rand() * 40) : 0
    const raw: tl.RawDialog = {
      _: 'dialog',
      peer,
      topMessage: last.id,
      readInboxMaxId: last.id - unread,
      readOutboxMaxId: last.id,
      unreadCount: unread,
      unreadMentionsCount: i === 1 ? 2 : 0,
      unreadReactionsCount: 0,
      notifySettings: { _: 'peerNotifySettings', muteUntil: i % 5 === 4 ? 2 ** 31 - 1 : undefined },
      pinned: i < 3,
    } as tl.RawDialog
    return new Dialog(raw, peers, new Map([[markedId, last]]))
  })

  // A global search: 20 matches spread over the chats.
  const searchHits = all
    .filter((m) => /invoice|spec|API/i.test(m.text))
    .sort((a, b) => b.date.getTime() - a.date.getTime())
    .slice(0, 20)

  return {
    self: new User(rawUsers[0]!),
    users: rawUsers.map((u) => new User(u)),
    group: new Chat(peers.chat(GROUP)),
    channel: new Chat(peers.chat(CHANNEL)),
    history,
    dialogs,
    searchHits,
    peers,
  }
}

/**
 * A stand-in for mtcute's TelegramClient with the calls the read tools make, answered from the
 * fixtures. `calls` counts the calls that would be requests to Telegram: getPeer and the others
 * do, resolvePeer and the peer cache (`storage.peers`) don't.
 */
export function fakeClient(f: Fixtures) {
  const calls: Record<string, number> = {}
  const count = (name: string) => (calls[name] = (calls[name] ?? 0) + 1)
  const find = (ref: unknown): User | Chat => {
    if (ref instanceof User || ref instanceof Chat) return ref
    if (ref && typeof ref === 'object' && '_' in ref) return ref._ === 'inputPeerSelf' ? f.self : find(getMarkedPeerId(ref as tl.TypeInputPeer))
    if (ref === 'me' || ref === SELF_ID) return f.self
    if (typeof ref === 'number') {
      if (ref > 0) return f.users.find((u) => u.id === ref) ?? f.self
      return ref === f.channel.id ? f.channel : f.group
    }
    if (ref === 'techdigest') return f.channel
    return f.users.find((u) => u.username === ref) ?? f.group
  }
  const page = (list: Message[], limit: number, total = list.length) =>
    makeArrayPaginated(list.slice(0, limit), total, list.length > limit ? { id: list[limit - 1]!.id, date: list[limit - 1]!.raw.date } : undefined)
  const client = {
    calls,
    getPeer: async (ref: unknown) => {
      count('getPeer')
      return find(ref)
    },
    // As mtcute: "me" is inputPeerSelf, which has no id of its own.
    resolvePeer: async (ref: unknown) => (ref === 'me' ? { _: 'inputPeerSelf' } : find(ref).inputPeer),
    // As Telegram: the page starts below the offset, and max_id / min_id filter that page afterwards.
    getHistory: async (ref: unknown, { limit = 100, offset, minId = 0, maxId = 0 }: { limit?: number; offset?: { id: number }; minId?: number; maxId?: number } = {}) => {
      count('getHistory')
      const list = (f.history.get(find(ref).id) ?? []).filter((m) => !offset?.id || m.id < offset.id)
      const res = page(list, limit)
      return makeArrayPaginated(
        res.filter((m) => (!maxId || m.id < maxId) && m.id > minId),
        res.total,
        res.next,
      )
    },
    searchMessages: async ({ chatId, limit = 100 }: { chatId: unknown; limit?: number }) => {
      count('searchMessages')
      return page(f.history.get(find(chatId).id) ?? [], limit, 412)
    },
    searchGlobal: async ({ limit = 100 }: { limit?: number }) => {
      count('searchGlobal')
      return page(f.searchHits, limit, 57)
    },
    getMessages: async (_chat: unknown, ids: number[]) => {
      count('getMessages')
      const all = [...f.history.values()].flat()
      return ids.map((id) => all.find((m) => m.id === id) ?? null)
    },
    async *iterDialogs({ limit = Infinity }: { limit?: number } = {}) {
      count('iterDialogs')
      let n = 0
      for (const d of f.dialogs) {
        if (n++ >= limit) return
        yield d
      }
    },
    getFullChat: async () => {
      count('getFullChat')
      return {
        displayName: f.group.displayName,
        id: f.group.id,
        type: 'chat',
        chatType: 'supergroup',
        username: null,
        isForum: false,
        bio: 'Coordination of Project X: releases, specs and the launch plan. Be kind, stay on topic, no spam.',
        membersCount: 12,
        onlineCount: 3,
        linkedChat: null,
        pinnedMsgId: 9100,
        isMember: true,
        isAdmin: false,
        isCreator: false,
        isScam: false,
        isFake: false,
      }
    },
    getFullUser: async (ref: unknown) => {
      count('getFullUser')
      const u = find(ref)
      return Object.assign(Object.create(Object.getPrototypeOf(u)), { raw: u.raw }, { bio: 'Product designer. Coffee first.', commonChatsCount: 3 })
    },
    saveDraft: async () => {
      count('saveDraft')
    },
    getMe: async () => {
      count('getMe')
      return f.self
    },
    call: async (req: { _: string }) => {
      count(`call:${req._}`)
      return { _: 'messages.sponsoredMessagesEmpty' }
    },
    storage: {
      self: { fetch: async () => ({ userId: SELF_ID, isBot: false }) },
      peers: { getCompleteById: async (id: number) => (id > 0 ? f.peers.users.get(id) : f.peers.chats.get(-1000000000000 - id)) ?? null },
    },
  }
  return client
}
