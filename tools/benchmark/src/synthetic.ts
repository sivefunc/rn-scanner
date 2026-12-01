// The benchmark's synthetic set: procedural scenes nobody trained on. Seeds 0..999 show one page
// (A4, Letter, receipt or ID-1 card proportions, the `ink` layout) at a random size, turn and tilt
// over a procedural background; seeds 1000..1199 show the background alone, for false positives.
// 1080x1440, the 3:4 portrait camera frame. Deterministic: a seed always gives the same pixels.

import type { Pixels } from 'rn-scanner/src/web/engine'
import type { Quad4 } from './metrics'
import {
  type BackgroundKind,
  ink,
  inverse,
  makeBackground,
  PAGE_RATIO,
  type PxQuad,
  type RGB,
  squareToQuad,
} from './render'

/** Frame width in pixels. */
export const WIDTH = 1080
/** Frame height in pixels. */
export const HEIGHT = 1440
/** Seeds of the scenes with a page. */
export const PAGE_SEEDS = { first: 0, count: 1000 } as const
/** Seeds of the scenes with no document. */
export const EMPTY_SEEDS = { first: 1000, count: 200 } as const

/** Page proportions, height over width: A4, US Letter, a till receipt, an ID-1 card. */
export const ASPECTS = [PAGE_RATIO, 1.294, 3.0, 1.586] as const

const BACKGROUNDS: readonly BackgroundKind[] = ['noise', 'wood', 'checker', 'gradient']

/** How a scene was drawn. For a scene with no document only `background`, `gain` and `blurSigma` apply; the rest is 0. */
export interface SceneParams {
  /** Page height over width, one of `ASPECTS`. */
  aspect: number
  /** Area of the page's quad over the frame's area, 0.08..0.92. */
  coverage: number
  /** Turn of the page in the image plane, clockwise on screen, 0..360 degrees. */
  rotationDeg: number
  /** Angle between the page and the image plane, 0..35 degrees. */
  tiltDeg: number
  /** The procedural background. */
  background: BackgroundKind
  /** Exposure: every channel is multiplied by it, 0.3..1.2. */
  gain: number
  /** Gaussian blur of the whole frame, in pixels, 0..3 (below 0.3 none). */
  blurSigma: number
}

/** A rendered scene. */
export interface Scene {
  /** RGBA, `WIDTH` x `HEIGHT`, alpha 255. */
  pixels: Pixels
  /** The page's corners in pixels, TL, TR, BR, BL of the page itself; null with no document. */
  quad: Quad4 | null
  params: SceneParams
}

/** mulberry32 (Tommy Ettinger, public domain): a 32-bit seeded generator, values 0..1. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const pick = <T>(rng: () => number, xs: readonly T[]): T => xs[Math.floor(rng() * xs.length)] as T

type P2 = { x: number; y: number }

/** Area of a polygon in pixels (shoelace, absolute value). */
const area = (q: readonly P2[]) =>
  Math.abs(
    q.reduce((s, p, i) => {
      const n = q[(i + 1) % q.length] as P2
      return s + p.x * n.y - n.x * p.y
    }, 0),
  ) / 2

/**
 * The page's corners for `params`, centered on the origin, before scaling: the page (width 1)
 * turned by `rotationDeg`, tilted by `tiltDeg` about an axis in its plane at `axisDeg`, and seen
 * through a pinhole camera at 1.5 page diagonals.
 */
function projectPage(params: SceneParams, axisDeg: number): P2[] {
  const h = params.aspect
  const rot = (params.rotationDeg * Math.PI) / 180
  const tilt = (params.tiltDeg * Math.PI) / 180
  const axis = (axisDeg * Math.PI) / 180
  const [ax, ay] = [Math.cos(axis), Math.sin(axis)]
  const distance = 1.5 * Math.hypot(1, h)
  const corners: P2[] = [
    { x: -0.5, y: -h / 2 },
    { x: 0.5, y: -h / 2 },
    { x: 0.5, y: h / 2 },
    { x: -0.5, y: h / 2 },
  ]
  return corners.map(({ x: x0, y: y0 }) => {
    // In-plane turn; with y down, a positive angle turns clockwise on screen.
    const x = x0 * Math.cos(rot) - y0 * Math.sin(rot)
    const y = x0 * Math.sin(rot) + y0 * Math.cos(rot)
    // Rodrigues' rotation about the in-plane axis (ax, ay, 0); z points away from the camera.
    const along = x * ax + y * ay
    const px = x - along * ax
    const py = y - along * ay
    const X = along * ax + px * Math.cos(tilt)
    const Y = along * ay + py * Math.cos(tilt)
    const Z = (ax * py - ay * px) * Math.sin(tilt)
    const s = distance / (distance + Z)
    return { x: X * s, y: Y * s }
  })
}

/**
 * The parameters and the quad of a scene, without drawing it. A page whose quad would leave the
 * frame is drawn again from the next sub-seed of the same seed.
 *
 * @returns `rng` is the generator left where the drawing continues (the background's colors).
 */
export function drawScene(
  seed: number,
  kind: 'page' | 'empty',
): { quad: Quad4 | null; params: SceneParams; rng: () => number } {
  for (let sub = 0; ; sub++) {
    const rng = mulberry32(Math.imul(seed, 0x9e3779b1) + sub)
    const background = pick(rng, BACKGROUNDS)
    const gain = 0.3 + 0.9 * rng()
    const blurSigma = 3 * rng()
    if (kind === 'empty') {
      const params = {
        aspect: 0,
        coverage: 0,
        rotationDeg: 0,
        tiltDeg: 0,
        background,
        gain,
        blurSigma,
      }
      return { quad: null, params, rng }
    }
    const params: SceneParams = {
      aspect: pick(rng, ASPECTS),
      coverage: 0.08 + 0.84 * rng(),
      rotationDeg: 360 * rng(),
      tiltDeg: 35 * rng(),
      background,
      gain,
      blurSigma,
    }
    const page = projectPage(params, 360 * rng())
    const scale = Math.sqrt((params.coverage * WIDTH * HEIGHT) / area(page))
    const xs = page.map((p) => p.x * scale)
    const ys = page.map((p) => p.y * scale)
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
    // Room left for the page's position: the quad must stay inside the frame.
    const roomX = WIDTH - (x1 - x0)
    const roomY = HEIGHT - (y1 - y0)
    if (roomX < 0 || roomY < 0) continue
    const tx = roomX * rng() - x0
    const ty = roomY * rng() - y0
    const quad = page.map((p) => ({ x: p.x * scale + tx, y: p.y * scale + ty })) as unknown as Quad4
    return { quad, params, rng }
  }
}

/** Texture width of the page in pixels; its height follows the aspect. */
const TEXTURE_WIDTH = 600

/** The page's texture: off-white paper with the `ink` layout, RGB floats, rows packed. */
function pageTexture(aspect: number, paper: RGB): { data: Float32Array; w: number; h: number } {
  const w = TEXTURE_WIDTH
  const h = Math.round(TEXTURE_WIDTH * aspect)
  const data = new Float32Array(w * h * 3)
  for (let y = 0; y < h; y++) {
    // The layout is one A4 page tall; longer pages (receipts) repeat it.
    const v = ((((y + 0.5) / w) % PAGE_RATIO) + PAGE_RATIO) % PAGE_RATIO
    for (let x = 0; x < w; x++) {
      const c: RGB = ink((x + 0.5) / w, v) ? [52, 56, 66] : paper
      data.set(c, (y * w + x) * 3)
    }
  }
  return { data, w, h }
}

/** Separable Gaussian blur of an RGB float image, in place; radius 3 sigma, edges clamped. */
function gaussianBlur(img: Float32Array, w: number, h: number, sigma: number): void {
  const r = Math.ceil(3 * sigma)
  const kernel = Array.from({ length: 2 * r + 1 }, (_, i) =>
    Math.exp(-((i - r) ** 2) / (2 * sigma * sigma)),
  )
  const sum = kernel.reduce((a, b) => a + b, 0)
  const k = kernel.map((v) => v / sum)
  const tmp = new Float32Array(img.length)
  const pass = (src: Float32Array, dst: Float32Array, horizontal: boolean) => {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let r0 = 0
        let g0 = 0
        let b0 = 0
        for (let i = -r; i <= r; i++) {
          const sx = horizontal ? Math.min(w - 1, Math.max(0, x + i)) : x
          const sy = horizontal ? y : Math.min(h - 1, Math.max(0, y + i))
          const o = (sy * w + sx) * 3
          const kv = k[i + r] as number
          r0 += (src[o] as number) * kv
          g0 += (src[o + 1] as number) * kv
          b0 += (src[o + 2] as number) * kv
        }
        const o = (y * w + x) * 3
        dst[o] = r0
        dst[o + 1] = g0
        dst[o + 2] = b0
      }
    }
  }
  pass(img, tmp, true)
  pass(tmp, img, false)
}

/**
 * Renders scene `seed`: a page (`kind: 'page'`) or the background alone (`'empty'`). The page is
 * sampled from its texture through the inverse homography with bilinear filtering; its edge is
 * anti-aliased with 2x2 samples per pixel. Then the whole frame is blurred and multiplied by the
 * gain.
 */
export function renderScene(seed: number, kind: 'page' | 'empty'): Scene {
  const { quad, params, rng } = drawScene(seed, kind)
  const background = makeBackground(params.background, rng, WIDTH, HEIGHT)
  const img = new Float32Array(WIDTH * HEIGHT * 3)
  for (let y = 0; y < HEIGHT; y++) {
    for (let x = 0; x < WIDTH; x++) img.set(background(x + 0.5, y + 0.5), (y * WIDTH + x) * 3)
  }
  if (quad) {
    const paper: RGB = [235 + 20 * rng(), 232 + 20 * rng(), 222 + 25 * rng()]
    const tex = pageTexture(params.aspect, paper)
    const pq = quad.map((p) => [p.x, p.y]) as unknown as PxQuad
    const [a, b, c, d, e, f, g, h, i] = inverse(squareToQuad(pq)) as [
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
    const texel = (tx: number, ty: number, ch: number) =>
      tex.data[(ty * tex.w + tx) * 3 + ch] as number
    const xs = quad.map((p) => p.x)
    const ys = quad.map((p) => p.y)
    const [x0, x1] = [Math.floor(Math.min(...xs)), Math.ceil(Math.max(...xs))]
    const [y0, y1] = [Math.floor(Math.min(...ys)), Math.ceil(Math.max(...ys))]
    for (let py = Math.max(0, y0); py < Math.min(HEIGHT, y1); py++) {
      for (let px = Math.max(0, x0); px < Math.min(WIDTH, x1); px++) {
        // Coverage of the pixel by the page, from 2x2 samples.
        let inside = 0
        for (const [ox, oy] of SUBSAMPLES) {
          const x = px + ox
          const y = py + oy
          const w = g * x + h * y + i
          const u = (a * x + b * y + c) / w
          const v = (d * x + e * y + f) / w
          if (u >= 0 && u <= 1 && v >= 0 && v <= 1) inside++
        }
        if (inside === 0) continue
        // Bilinear sample of the texture at the pixel's center, clamped to the page.
        const x = px + 0.5
        const y = py + 0.5
        const w = g * x + h * y + i
        const u = Math.min(1, Math.max(0, (a * x + b * y + c) / w)) * tex.w - 0.5
        const v = Math.min(1, Math.max(0, (d * x + e * y + f) / w)) * tex.h - 0.5
        const tx0 = Math.min(tex.w - 1, Math.max(0, Math.floor(u)))
        const ty0 = Math.min(tex.h - 1, Math.max(0, Math.floor(v)))
        const tx1 = Math.min(tex.w - 1, tx0 + 1)
        const ty1 = Math.min(tex.h - 1, ty0 + 1)
        const fx = Math.min(1, Math.max(0, u - tx0))
        const fy = Math.min(1, Math.max(0, v - ty0))
        const t = inside / 4
        const o = (py * WIDTH + px) * 3
        for (let ch = 0; ch < 3; ch++) {
          const top = texel(tx0, ty0, ch) + (texel(tx1, ty0, ch) - texel(tx0, ty0, ch)) * fx
          const bottom = texel(tx0, ty1, ch) + (texel(tx1, ty1, ch) - texel(tx0, ty1, ch)) * fx
          const page = top + (bottom - top) * fy
          img[o + ch] = (img[o + ch] as number) * (1 - t) + page * t
        }
      }
    }
  }
  if (params.blurSigma >= 0.3) gaussianBlur(img, WIDTH, HEIGHT, params.blurSigma)
  const data = new Uint8ClampedArray(WIDTH * HEIGHT * 4)
  for (let p = 0, q = 0; p < img.length; p += 3, q += 4) {
    // Uint8ClampedArray rounds and clamps to 0..255.
    data[q] = (img[p] as number) * params.gain
    data[q + 1] = (img[p + 1] as number) * params.gain
    data[q + 2] = (img[p + 2] as number) * params.gain
    data[q + 3] = 255
  }
  return { pixels: { data, width: WIDTH, height: HEIGHT }, quad, params }
}

/** Sample offsets inside a pixel for the page's edge coverage (2x2 grid). */
const SUBSAMPLES: readonly (readonly [number, number])[] = [
  [0.25, 0.25],
  [0.75, 0.25],
  [0.25, 0.75],
  [0.75, 0.75],
]
