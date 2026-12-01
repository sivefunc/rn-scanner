// Renders the synthetic frames of the example's Replay tab: a page (A4 proportions, made-up
// layout) seen at different positions, angles and tilts over a dark textured surface, 768x1024
// like the camera frames of `useDocumentDetector` (4:3 portrait). No photographs and no text:
// nothing here is, or comes from, a real document. Deterministic; needs no dependency.
//
//   bun apps/example/scripts/render-replay-frames.ts

import { writeFileSync } from 'node:fs'
import { deflateSync } from 'node:zlib'

const W = 768
const H = 1024
/** Samples per axis for each pixel (anti-aliasing of the page edge). */
const SS = 2
const OUT = new URL('../assets/replay/', import.meta.url)

type P = readonly [number, number]
type Quad = readonly [P, P, P, P]

/** The page in the frame: corners TL, TR, BR, BL in pixels. */
const FRAMES: Record<string, Quad> = {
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

/** Homography from the unit square (u right, v down) to `q` (Heckbert, "Fundamentals of Texture Mapping", 1989). */
function squareToQuad(q: Quad): number[] {
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = q
  const dx1 = x1 - x2
  const dx2 = x3 - x2
  const dy1 = y1 - y2
  const dy2 = y3 - y2
  const sx = x0 - x1 + x2 - x3
  const sy = y0 - y1 + y2 - y3
  const den = dx1 * dy2 - dx2 * dy1
  const g = (sx * dy2 - dx2 * sy) / den
  const h = (dx1 * sy - sx * dy1) / den
  return [x1 - x0 + g * x1, x3 - x0 + h * x3, x0, y1 - y0 + g * y1, y3 - y0 + h * y3, y0, g, h, 1]
}

function inverse(m: number[]): number[] {
  const [a, b, c, d, e, f, g, h, i] = m as [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
  ]
  const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g)
  return [
    (e * i - f * h) / det,
    (c * h - b * i) / det,
    (b * f - c * e) / det,
    (f * g - d * i) / det,
    (a * i - c * g) / det,
    (c * d - a * f) / det,
    (d * h - e * g) / det,
    (b * g - a * h) / det,
    (a * e - b * d) / det,
  ]
}

type RGB = readonly [number, number, number]

/** The dark surface: soft diagonal bands, brighter toward one corner, no noise (PNG-friendly). */
function surface(x: number, y: number): RGB {
  const band = 0.5 + 0.5 * Math.sin((x * 0.9 + y * 0.35) * 0.05) * Math.sin(y * 0.012)
  const light = 1 - (0.35 * (x + y)) / (W + H)
  const v = (34 + 22 * band) * light
  return [v * 1.0, v * 0.82, v * 0.68]
}

/** Page layout in page units (u in 0..1, v in 0..1.414): ink where a block or a line is. */
function ink(u: number, v: number): boolean {
  // A title bar, a block like a picture, text lines in two paragraphs and a small table.
  if (u > 0.1 && u < 0.62 && v > 0.1 && v < 0.15) return true
  if (u > 0.1 && u < 0.9 && v > 0.22 && v < 0.5) return true
  const line = (v0: number, v1: number, step: number, end: (n: number) => number) => {
    if (v < v0 || v > v1) return false
    const n = Math.floor((v - v0) / step)
    return (v - v0) % step < step * 0.45 && u > 0.1 && u < end(n)
  }
  if (line(0.56, 0.86, 0.04, (n) => (n % 5 === 4 ? 0.55 : 0.9))) return true
  if (line(0.92, 1.2, 0.04, (n) => (n % 6 === 5 ? 0.4 : 0.9))) return true
  if (v > 1.26 && v < 1.32 && u > 0.1 && u < 0.9) return Math.abs(((u - 0.1) * 5) % 1) < 0.07
  return false
}

const PAGE_RATIO = 1.414

function render(quad: Quad): Uint8Array {
  const toPage = inverse(squareToQuad(quad))
  const rgb = new Uint8Array(W * H * 3)
  for (let py = 0; py < H; py++) {
    for (let px = 0; px < W; px++) {
      let r = 0
      let g = 0
      let b = 0
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const x = px + (sx + 0.5) / SS
          const y = py + (sy + 0.5) / SS
          const w = toPage[6]! * x + toPage[7]! * y + toPage[8]!
          const u = (toPage[0]! * x + toPage[1]! * y + toPage[2]!) / w
          const v = (toPage[3]! * x + toPage[4]! * y + toPage[5]!) / w
          let c: RGB
          if (u >= 0 && u <= 1 && v >= 0 && v <= 1) {
            // v is 0..1 over the page's height; the layout uses page units (width 1).
            const vp = v * PAGE_RATIO
            const shade = 1 - 0.06 * v // light falls off a little toward the bottom
            c = ink(u, vp) ? [52, 56, 66] : [246 * shade, 243 * shade, 234 * shade]
          } else {
            c = surface(x, y)
            // A soft shadow below and to the right of the page.
            const sw = toPage[6]! * (x - 10) + toPage[7]! * (y - 12) + toPage[8]!
            const su = (toPage[0]! * (x - 10) + toPage[1]! * (y - 12) + toPage[2]!) / sw
            const sv = (toPage[3]! * (x - 10) + toPage[4]! * (y - 12) + toPage[5]!) / sw
            if (su >= 0 && su <= 1 && sv >= 0 && sv <= 1)
              c = [c[0] * 0.55, c[1] * 0.55, c[2] * 0.55]
          }
          r += c[0]
          g += c[1]
          b += c[2]
        }
      }
      const o = (py * W + px) * 3
      rgb[o] = Math.round(r / (SS * SS))
      rgb[o + 1] = Math.round(g / (SS * SS))
      rgb[o + 2] = Math.round(b / (SS * SS))
    }
  }
  return rgb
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
  writeFileSync(new URL(`${name}.png`, OUT), png(render(quad)))
  console.log(name)
}
