// Pictures from other people's datasets as upright RGBA pixels: PNG and JPEG decoding, the camera's
// rotation flag, and a size limit. Datasets come in both formats; everything after this file sees
// pixels only.

import { inflateSync } from 'node:zlib'
import jpeg from 'jpeg-js'
import type { Pixels } from './pipeline'

/**
 * The longer side a picture may have, pixels. A phone photo of 12 MP is averaged down to a size like
 * a camera frame's: the models read 256x256, and shrinking 12 MP to that in one step skips most
 * pixels.
 */
export const MAX_SIDE = 1920

/** A picture ready for a detector, and how its annotations map onto it. */
export interface Picture {
  readonly pixels: Pixels
  /** Multiply coordinates in pixels of the upright original by this. */
  readonly scale: number
}

/**
 * Decodes an 8-bit PNG without interlace, color type 0 (gray), 2 (RGB) or 6 (RGBA), into RGBA.
 * Filters from the PNG specification (ISO/IEC 15948, clause 9).
 *
 * @throws for any other kind of PNG.
 */
export function decodePng(bytes: Uint8Array): Pixels {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (view.getUint32(0) !== 0x89504e47) throw new Error('not a PNG')
  let width = 0
  let height = 0
  let channels = 0
  const parts: Uint8Array[] = []
  for (let at = 8; at < bytes.length;) {
    const length = view.getUint32(at)
    const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8))
    if (type === 'IHDR') {
      width = view.getUint32(at + 8)
      height = view.getUint32(at + 12)
      const [depth, color, , , interlace] = bytes.subarray(at + 16, at + 21)
      channels = color === 0 ? 1 : color === 2 ? 3 : color === 6 ? 4 : 0
      if (depth !== 8 || channels === 0 || interlace !== 0) {
        throw new Error(`PNG of bit depth ${depth}, color type ${color}, interlace ${interlace}`)
      }
    } else if (type === 'IDAT') parts.push(bytes.subarray(at + 8, at + 8 + length))
    else if (type === 'IEND') break
    at += 12 + length
  }
  const raw = inflateSync(Buffer.concat(parts))
  const stride = width * channels
  const data = new Uint8ClampedArray(width * height * 4)
  let above = new Uint8Array(stride)
  let row = new Uint8Array(stride)
  for (let y = 0; y < height; y++) {
    const start = y * (stride + 1)
    const filter = raw[start] as number
    for (let i = 0; i < stride; i++) {
      const left = i >= channels ? (row[i - channels] as number) : 0
      const up = above[i] as number
      const upLeft = i >= channels ? (above[i - channels] as number) : 0
      row[i] = (raw[start + 1 + i] as number) + predict(filter, left, up, upLeft)
    }
    for (let x = 0; x < width; x++) {
      const s = x * channels
      const d = (y * width + x) * 4
      data[d] = row[s] as number
      data[d + 1] = row[channels === 1 ? s : s + 1] as number
      data[d + 2] = row[channels === 1 ? s : s + 2] as number
      data[d + 3] = channels === 4 ? (row[s + 3] as number) : 255
    }
    ;[above, row] = [row, above]
  }
  return { data, width, height }
}

/** What a PNG filter (0 None, 1 Sub, 2 Up, 3 Average, 4 Paeth) adds to a byte. */
function predict(filter: number, left: number, up: number, upLeft: number): number {
  if (filter === 0) return 0
  if (filter === 1) return left
  if (filter === 2) return up
  if (filter === 3) return (left + up) >> 1
  if (filter !== 4) throw new Error(`PNG filter ${filter}`)
  const p = left + up - upLeft
  const a = Math.abs(p - left)
  const b = Math.abs(p - up)
  const c = Math.abs(p - upLeft)
  return a <= b && a <= c ? left : b <= c ? up : upLeft
}

/**
 * The EXIF orientation of a JPEG (1 to 8; 1 when it has none). Phones store the sensor's rows as
 * they are and say here how to turn them; viewers do, and annotations are made on what they show.
 */
export function jpegOrientation(bytes: Uint8Array): number {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  for (let at = 2; at + 4 <= bytes.length && bytes[at] === 0xff;) {
    const marker = bytes[at + 1]
    if (marker === 0xda) break // the scan starts: no more headers
    const isExif = marker === 0xe1 && view.getUint32(at + 4) === 0x45786966 // "Exif"
    if (isExif) {
      const tiff = at + 10
      const little = view.getUint16(tiff) === 0x4949
      const ifd = tiff + view.getUint32(tiff + 4, little)
      for (let i = 0; i < view.getUint16(ifd, little); i++) {
        const entry = ifd + 2 + 12 * i
        if (view.getUint16(entry, little) === 0x0112) return view.getUint16(entry + 8, little)
      }
    }
    at += 2 + view.getUint16(at + 2)
  }
  return 1
}

/** `px` turned (and mirrored, for 2, 4, 5 and 7) as EXIF `orientation` says. */
export function orient(px: Pixels, orientation: number): Pixels {
  if (orientation === 1) return px
  const { width: w, height: h } = px
  const swap = orientation >= 5
  const [width, height] = swap ? [h, w] : [w, h]
  const from = new Uint32Array(px.data.buffer, px.data.byteOffset, w * h)
  const to = new Uint32Array(w * h)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      // The stored pixel shown at (x, y): EXIF 2.32, tag 0x0112.
      const u = swap ? y : x
      const v = swap ? x : y
      const sx = [2, 3, 7, 8].includes(orientation) ? w - 1 - u : u
      const sy = [3, 4, 6, 7].includes(orientation) ? h - 1 - v : v
      to[y * width + x] = from[sy * w + sx] as number
    }
  }
  return { data: new Uint8ClampedArray(to.buffer), width, height }
}

/** `px` with every `k` x `k` block averaged into one pixel; the rest of a division is dropped. */
export function shrink(px: Pixels, k: number): Pixels {
  if (k === 1) return px
  const width = Math.floor(px.width / k)
  const height = Math.floor(px.height / k)
  const data = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const sum = [0, 0, 0, 0]
      for (let j = 0; j < k; j++) {
        let s = ((y * k + j) * px.width + x * k) * 4
        for (let i = 0; i < k; i++) {
          for (let c = 0; c < 4; c++) sum[c] = (sum[c] as number) + (px.data[s++] as number)
        }
      }
      for (let c = 0; c < 4; c++) data[(y * width + x) * 4 + c] = (sum[c] as number) / (k * k)
    }
  }
  return { data, width, height }
}

/**
 * A PNG or JPEG file as upright pixels of at most `MAX_SIDE` on the longer side, averaged down by
 * the smallest whole factor that fits.
 */
export function readPicture(bytes: Uint8Array): Picture {
  let pixels: Pixels
  if (bytes[0] === 0x89) pixels = decodePng(bytes)
  else {
    const j = jpeg.decode(bytes, { useTArray: true, formatAsRGBA: true, maxMemoryUsageInMB: 1024 })
    const data = new Uint8ClampedArray(j.data.buffer, j.data.byteOffset, j.data.length)
    pixels = orient({ data, width: j.width, height: j.height }, jpegOrientation(bytes))
  }
  const k = Math.ceil(Math.max(pixels.width, pixels.height) / MAX_SIDE)
  return { pixels: shrink(pixels, k), scale: 1 / k }
}
