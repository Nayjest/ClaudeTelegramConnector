import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { Document, Long, Photo, Sticker, Video } from '@mtcute/core'
import type { FileDownloadLocation, Message, tl } from '@mtcute/core'

import { fetchImages, MAX_IMAGE_BYTES, pickImage, sniffImage } from '../src/tools/images.ts'
import { registerTools, WithContent } from '../src/tools/registry.ts'
import type { ToolContext } from '../src/tools/registry.ts'

const JPEG = [0xff, 0xd8, 0xff, 0xe0]
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

function rawPhoto(sizes: tl.TypePhotoSize[]): tl.RawPhoto {
  return { _: 'photo', id: Long.fromInt(1), accessHash: Long.ZERO, fileReference: new Uint8Array(), date: 0, sizes, dcId: 2 }
}

const SIZES: tl.TypePhotoSize[] = [
  { _: 'photoStrippedSize', type: 'i', bytes: new Uint8Array([1, 2, 3]) },
  { _: 'photoSize', type: 's', w: 90, h: 60, size: 1_500 },
  { _: 'photoSize', type: 'm', w: 320, h: 213, size: 20_000 },
  { _: 'photoSize', type: 'x', w: 800, h: 533, size: 80_000 },
  { _: 'photoSizeProgressive', type: 'y', w: 1280, h: 853, sizes: [10_000, 200_000] },
]

function rawDoc(mimeType: string, size: number, attributes: tl.TypeDocumentAttribute[] = [], thumbs?: tl.TypePhotoSize[]): tl.RawDocument {
  return { _: 'document', id: Long.fromInt(2), accessHash: Long.ZERO, fileReference: new Uint8Array(), date: 0, mimeType, size, dcId: 2, attributes, thumbs }
}

function msg(id: number, media: unknown, text = ''): Message {
  return { id, media, text } as unknown as Message
}

/** A client that answers every download with bytes of the location's declared size (three times it, when odd), under the given header. */
function fakeClient(header = JPEG) {
  const fetched: unknown[] = []
  return {
    fetched,
    async *downloadAsIterable(location: FileDownloadLocation) {
      fetched.push(location)
      const declared = (location as { fileSize?: number }).fileSize
      const n = declared && declared % 2 ? declared * 3 : (declared ?? 100)
      const out = new Uint8Array(n)
      out.set(header)
      for (let i = 0; i < n; i += 64 * 1024) yield out.subarray(i, i + 64 * 1024)
    },
  }
}

describe('pickImage', () => {
  const photo = new Photo(rawPhoto(SIZES))

  it('takes the largest ready-made size within the size box', () => {
    const pick = (size: 'small' | 'medium' | 'large') => {
      const p = pickImage(msg(1, photo), size)
      assert.ok(!('skip' in p))
      return [p.kind, p.width, p.height]
    }
    assert.deepEqual(pick('small'), ['photo', 320, 213])
    assert.deepEqual(pick('medium'), ['photo', 800, 533])
    assert.deepEqual(pick('large'), ['photo', 1280, 853])
  })

  it('steps down below the byte limit', () => {
    const big = new Photo(rawPhoto([...SIZES.slice(0, 4), { _: 'photoSize', type: 'y', w: 1280, h: 853, size: MAX_IMAGE_BYTES + 1 }]))
    const p = pickImage(msg(1, big), 'large')
    assert.ok(!('skip' in p) && p.width === 800)
  })

  it('skips self-destructing photos, videos, GIFs, animated stickers and plain files', () => {
    const ttl = new Photo(rawPhoto(SIZES), { _: 'messageMediaPhoto', ttlSeconds: 10 })
    const videoAttr: tl.RawDocumentAttributeVideo = { _: 'documentAttributeVideo', duration: 3, w: 640, h: 360 }
    const video = new Video(rawDoc('video/mp4', 5_000_000, [videoAttr]), videoAttr)
    const stickerAttr: tl.RawDocumentAttributeSticker = { _: 'documentAttributeSticker', alt: '🙂', stickerset: { _: 'inputStickerSetEmpty' } }
    const animated = new Sticker(rawDoc('application/x-tgsticker', 30_000, [stickerAttr]), stickerAttr)
    const gifAttr: tl.RawDocumentAttributeImageSize = { _: 'documentAttributeImageSize', w: 200, h: 200 }
    const gif = new Video(rawDoc('image/gif', 50_000, [gifAttr]), gifAttr)
    const pdf = new Document(rawDoc('application/pdf', 10_000))
    for (const [media, reason] of [
      [ttl, /self-destructing/],
      [video, /video; only photos/],
      [gif, /^animation; only photos/],
      [animated, /animated sticker/],
      [pdf, /application\/pdf/],
      [null, /no media/],
    ] as const) {
      const p = pickImage(msg(1, media), 'medium')
      assert.ok('skip' in p, String(reason))
      assert.match(p.skip, reason)
    }
  })

  it('takes small image files and static stickers as they are, and a preview of large image files', () => {
    const png = new Document(rawDoc('image/png', 300_000, [{ _: 'documentAttributeImageSize', w: 1920, h: 1080 }]))
    const p = pickImage(msg(1, png), 'medium')
    assert.ok(!('skip' in p))
    assert.equal(p.location, png)
    assert.deepEqual([p.kind, p.width, p.height], ['image file', 1920, 1080])

    const huge = new Document(rawDoc('image/jpeg', 8_000_000, [], [{ _: 'photoSize', type: 'm', w: 320, h: 180, size: 15_000 }]))
    const q = pickImage(msg(1, huge), 'large')
    assert.ok(!('skip' in q) && q.width === 320)
    assert.match((pickImage(msg(1, new Document(rawDoc('image/jpeg', 8_000_000))), 'large') as { skip: string }).skip, /byte limit/)

    const stickerAttr: tl.RawDocumentAttributeSticker = { _: 'documentAttributeSticker', alt: '🙂', stickerset: { _: 'inputStickerSetEmpty' } }
    const sticker = new Sticker(rawDoc('image/webp', 30_000, [stickerAttr]), stickerAttr, { _: 'documentAttributeImageSize', w: 512, h: 512 })
    const s = pickImage(msg(1, sticker), 'medium')
    assert.ok(!('skip' in s) && s.kind === 'sticker' && s.width === 512)
  })
})

describe('sniffImage', () => {
  it('names JPEG, PNG and WebP by their bytes and nothing else', () => {
    assert.equal(sniffImage(new Uint8Array(JPEG)), 'image/jpeg')
    assert.equal(sniffImage(new Uint8Array(PNG)), 'image/png')
    assert.equal(sniffImage(new TextEncoder().encode('RIFF\0\0\0\0WEBPVP8 ')), 'image/webp')
    assert.equal(sniffImage(new TextEncoder().encode('GIF89a')), null)
    assert.equal(sniffImage(new TextEncoder().encode('<svg>')), null)
  })
})

describe('fetchImages', () => {
  it('returns one image block per shown photo, in order, with the reasons for the rest', async () => {
    const client = fakeClient()
    const photo = new Photo(rawPhoto(SIZES))
    const pdf = new Document(rawDoc('application/pdf', 10_000))
    const result = await fetchImages(client, [5, 6, 7, 8], [msg(5, photo, 'Look at this'), null, msg(7, pdf), msg(8, photo)], 'medium', 100)
    const data = result.data as { images: Record<string, unknown>[]; skipped: { message_id: number; reason: string }[] }
    assert.deepEqual(
      data.images.map((i) => [i.message_id, i.width, i.mime_type, i.size_bytes, i.caption]),
      [
        [5, 800, 'image/jpeg', 80_000, 'Look at this'],
        [8, 800, 'image/jpeg', 80_000, undefined],
      ],
    )
    assert.deepEqual(
      data.skipped.map((s) => s.message_id),
      [6, 7],
    )
    assert.equal(result.blocks.length, 2)
    const block = result.blocks[0] as { type: string; data: string; mimeType: string }
    assert.equal(block.type, 'image')
    assert.equal(block.mimeType, 'image/jpeg')
    assert.equal(Buffer.from(block.data, 'base64').length, 80_000)
  })

  it('refuses bytes that are not an image, whatever the file claims', async () => {
    const fake = new Document(rawDoc('image/png', 1_000))
    const result = await fetchImages(fakeClient([0x3c, 0x73, 0x76, 0x67]), [1], [msg(1, fake)], 'medium', 100)
    assert.equal(result.blocks.length, 0)
    assert.match(JSON.stringify(result.data), /not a JPEG, PNG or WebP/)
  })

  it('stops a download that grows past the per-image cap', async () => {
    const liar = new Photo(rawPhoto([{ _: 'photoSize', type: 'x', w: 800, h: 600, size: 400_001 }]))
    const result = await fetchImages(fakeClient(), [1], [msg(1, liar)], 'medium', 100)
    assert.equal(result.blocks.length, 0)
    assert.match(JSON.stringify(result.data), /above the byte limit/)
  })

  it('stops at the byte limit of one call', async () => {
    const big = new Photo(rawPhoto([{ _: 'photoSize', type: 'x', w: 800, h: 600, size: 900_000 }]))
    const ids = [1, 2, 3, 4, 5, 6, 7]
    const client = fakeClient()
    const result = await fetchImages(client, ids, ids.map((id) => msg(id, big)), 'medium', 100)
    assert.equal(result.blocks.length, 5)
    assert.equal(client.fetched.length, 5)
    assert.match(JSON.stringify(result.data), /limit of one call/)
  })
})

describe('tool results with content blocks', () => {
  it('sends the JSON text first, then the blocks', async () => {
    let handler: ((args: Record<string, unknown>) => Promise<unknown>) | undefined
    const server = { registerTool: (_n: string, _c: unknown, h: typeof handler) => (handler = h), server: { setRequestHandler: () => {} } }
    const ctx = { tg: {}, config: { accessLevel: 'full', allowedChats: [] }, server } as unknown as ToolContext
    registerTools(ctx, [
      {
        name: 'pic',
        title: 'Pic',
        description: 'A test tool',
        tier: 'always',
        annotations: { readOnlyHint: true },
        input: {},
        run: async () => new WithContent({ images: [1] }, [{ type: 'image', data: 'AAAA', mimeType: 'image/png' }]),
      },
    ])
    assert.deepEqual(await handler!({}), {
      content: [
        { type: 'text', text: '{"images":[1]}' },
        { type: 'image', data: 'AAAA', mimeType: 'image/png' },
      ],
    })
  })
})
