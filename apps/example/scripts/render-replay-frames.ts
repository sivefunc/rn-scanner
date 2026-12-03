// Renders the synthetic frames of the example's Replay tab: a page (A4 proportions, made-up
// layout) seen at different positions, angles and tilts over a dark textured surface, 768x1024
// like the camera frames of `useDocumentDetector` (4:3 portrait). No photographs and no text:
// nothing here is, or comes from, a real document. Deterministic; needs no dependency. The drawing
// is shared with the benchmark's synthetic set (tools/benchmark/src/render.ts).
//
//   bun apps/example/scripts/render-replay-frames.ts

import { writeFileSync } from 'node:fs'
import { deflateSync } from 'node:zlib'
import { type PxQuad, renderPageOnSurface } from '../../../tools/benchmark/src/render'

const W = 768
const H = 1024
/** Samples per axis for each pixel (anti-aliasing of the page edge). */
const SS = 2
const OUT = new URL('../assets/replay/', import.meta.url)

/** The page in the frame: corners TL, TR, BR, BL in pixels. */
const FRAMES: Record<string, PxQuad> = {
  'page-straight': [
    [150, 170],
    [618, 170],
    [618, 830],
    [150, 830],
  ],
  'page-rotated': [
    [250, 120],
    [690, 215],
    [560, 845],
    [120, 750],
  ],
  'page-tilted': [
    [200, 190],
    [550, 200],
    [650, 820],
    [110, 810],
  ],
  'page-small': [
    [190, 320],
    [540, 260],
    [620, 700],
    [270, 760],
  ],
}

const CRC = new Uint32Array(256).map((_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length)
  const view = new DataView(out.buffer)
  view.setUint32(0, data.length)
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i)
  out.set(data, 8)
  let c = 0xffffffff
  for (let i = 4; i < 8 + data.length; i++) c = CRC[(c ^ out[i]!) & 0xff]! ^ (c >>> 8)
  view.setUint32(8 + data.length, (c ^ 0xffffffff) >>> 0)
  return out
}

/** 8-bit RGB PNG. */
function png(rgb: Uint8Array): Uint8Array {
  const raw = new Uint8Array(H * (1 + W * 3))
  for (let y = 0; y < H; y++) {
    raw[y * (1 + W * 3)] = 0 // filter: none
    raw.set(rgb.subarray(y * W * 3, (y + 1) * W * 3), y * (1 + W * 3) + 1)
  }
  const head = new Uint8Array(13)
  const hv = new DataView(head.buffer)
  hv.setUint32(0, W)
  hv.setUint32(4, H)
  head.set([8, 2, 0, 0, 0], 8)
  const parts = [
    Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a),
    chunk('IHDR', head),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', new Uint8Array(0)),
  ]
  return Buffer.concat(parts)
}

for (const [name, quad] of Object.entries(FRAMES)) {
  writeFileSync(new URL(`${name}.png`, OUT), png(renderPageOnSurface(quad, W, H, SS)))
  console.log(name)
}
