// Makes the dashboard's pictures small before they go to the pane.
//
// Every redraw of a pane sends its whole tree, pictures included, and the desktop app drops a tree that
// grows too large (twenty 160 px chat photos, about 300 KB of base64, already did). So a chat photo is cut
// to a 64 px square and a message photo to 240 px at most: a few kilobytes each. jpeg-js is plain
// JavaScript, bundled like the rest, so the server still needs nothing installed.

import jpeg from 'jpeg-js'

/** A JPEG made at most `box` pixels on its longer side (`square` crops it to a centred square first). */
export function shrinkJpeg(bytes: Uint8Array, box: number, square = false, quality = 72): Uint8Array {
  const img = jpeg.decode(bytes, { useTArray: true, formatAsRGBA: true, maxResolutionInMP: 4, maxMemoryUsageInMB: 64 })
  let { width: sw, height: sh } = img
  let sx = 0
  let sy = 0
  if (square) {
    const side = Math.min(sw, sh)
    sx = Math.floor((sw - side) / 2)
    sy = Math.floor((sh - side) / 2)
    sw = sh = side
  }
  const scale = Math.min(1, box / Math.max(sw, sh))
  const w = Math.max(1, Math.round(sw * scale))
  const h = Math.max(1, Math.round(sh * scale))
  const out = new Uint8Array(w * h * 4)
  // Box filter: each output pixel is the mean of the source pixels it covers.
  for (let y = 0; y < h; y++) {
    const y0 = sy + Math.floor((y * sh) / h)
    const y1 = Math.max(y0 + 1, sy + Math.floor(((y + 1) * sh) / h))
    for (let x = 0; x < w; x++) {
      const x0 = sx + Math.floor((x * sw) / w)
      const x1 = Math.max(x0 + 1, sx + Math.floor(((x + 1) * sw) / w))
      let r = 0
      let g = 0
      let b = 0
      for (let yy = y0; yy < y1; yy++) {
        for (let xx = x0; xx < x1; xx++) {
          const i = (yy * img.width + xx) * 4
          r += img.data[i]!
          g += img.data[i + 1]!
          b += img.data[i + 2]!
        }
      }
      const n = (y1 - y0) * (x1 - x0)
      const o = (y * w + x) * 4
      out[o] = r / n
      out[o + 1] = g / n
      out[o + 2] = b / n
      out[o + 3] = 255
    }
  }
  return jpeg.encode({ data: out, width: w, height: h }, quality).data
}
