// The benchmark's synthetic set: procedural scenes nobody trained on. Seeds 0..999 show one page
// (A4, Letter, receipt or ID-1 card proportions, with the document, receipt or card layout of
// paper.ts) at a random size, turn and tilt over a procedural background; seeds 1000..1199 show the
// background alone, for false positives. 1080x1440, the 3:4 portrait camera frame. Deterministic: a
// seed always gives the same pixels.
//
// The look of a phone photo of paper: printed-like paper (paper.ts), a soft drop shadow around the
// page, a light gradient and a vignette, sometimes a cast shadow (a phone or a hand), then the
// camera: blur, exposure, sensor noise and a JPEG round trip.

import jpeg from 'jpeg-js'
import type { Pixels } from '@sivefunc/react-native-scanner/src/web/engine'
import type { Quad4 } from './metrics'
import { type PageKind, pageTexture, type Texture } from './paper'
import {
  type BackgroundKind,
  inverse,
  makeBackground,
  PAGE_RATIO,
  type PxQuad,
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

/**
 * The page proportions, height over width (A4, US Letter, a till receipt, an ID-1 card), and what
 * each prints.
 */
const PAGES: ReadonlyMap<number, PageKind> = new Map([
  [PAGE_RATIO, 'document'],
  [1.294, 'document'],
  [3.0, 'receipt'],
  [1.586, 'card'],
])

/** Page proportions, height over width; a seed draws one by its index, so their order is fixed. */
export const ASPECTS: readonly number[] = [...PAGES.keys()]

const BACKGROUNDS: readonly BackgroundKind[] = ['noise', 'wood', 'checker', 'gradient']

/**
 * How a scene was drawn. For a scene with no document `aspect`, `coverage`, `rotationDeg`,
 * `tiltDeg` and `pageShadow` are 0; the rest applies.
 */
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
  /** Light lost across the frame along the light's direction, 0..0.4 (0.4: the far side gets 60 %). */
  lightFalloff: number
  /** Darkening at the frame's corners, 0..0.35 (the corners get 1 - vignette of the light). */
  vignette: number
  /** Darkness of a soft shadow cast over part of the scene (a phone or a hand), 0.2..0.55; 0 for none (about one scene in three has one). */
  castShadow: number
  /** Darkness of the page's soft drop shadow on the surface just outside its edges, 0.15..0.45. */
  pageShadow: number
  /** Standard deviation of the sensor noise, in 8-bit levels, 1..5. */
  noiseSigma: number
  /** Quality of the JPEG round trip the frame goes through, 70..90. */
  jpegQuality: number
}

/**
 * A page's geometry chosen by the caller instead of drawn from the seed, for the `sizes` and `cut`
 * datasets (`sweeps.ts`). The rest of the scene (aspect, background, paper, light, camera) still
 * comes from the seed (its first draw, see `drawScene`), so one seed at several placements is the
 * same scene with the page moved.
 */
export interface Placement {
  /** Area of the page's quad over the frame's area, 0..1. */
  coverage: number
  /** Turn of the page in the image plane, clockwise on screen, degrees. */
  rotationDeg: number
  /** Angle between the page and the image plane, degrees. */
  tiltDeg: number
  /**
   * Where the page is. Absent: its bounding box centered in the frame. Set: the page is cut by
   * that side of the frame, `share` of its bounding box's width (left, right) or height (top,
   * bottom) beyond it, and centered along that side.
   */
  cut?: { side: 'left' | 'right' | 'top' | 'bottom'; share: number }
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
function mulberry32(seed: number): () => number {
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
 * The light, the shadows and the camera come from a second generator of the seed (`look`), so the
 * page's geometry, the background and the exposure of a seed do not depend on them.
 *
 * With a `placement`, the page's coverage, turn, tilt and position are the placement's, and the
 * scene is the seed's first draw (sub-seed 0): the same at every placement, but not the background,
 * aspect or exposure of the seed without one when that page had to be drawn again. The second
 * generator's values (light, shadows, camera) are those of the seed either way. A page whose
 * bounding box is wider or taller than the frame gives a null quad instead of being drawn again.
 *
 * @returns `rng` is the generator left where the drawing continues (the background's colors);
 *   `look` the second one, left where the paper, the layout and the shadows' shapes continue.
 */
export function drawScene(
  seed: number,
  kind: 'page' | 'empty',
  placement?: Placement,
): { quad: Quad4 | null; params: SceneParams; rng: () => number; look: () => number } {
  const look = mulberry32(Math.imul(seed, 0x85ebca77) ^ 0x2f6b1d3a)
  const lightFalloff = 0.4 * look()
  const vignette = 0.35 * look()
  const castShadow = look() < 0.35 ? 0.2 + 0.35 * look() : 0
  const pageShadow = kind === 'page' ? 0.15 + 0.3 * look() : 0
  const noiseSigma = 1 + 4 * look()
  const jpegQuality = 70 + Math.floor(21 * look())
  const lookParams = { lightFalloff, vignette, castShadow, pageShadow, noiseSigma, jpegQuality }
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
        ...lookParams,
      }
      return { quad: null, params, rng, look }
    }
    // Every value is drawn even when a placement replaces it: skipping one would shift all that the
    // generator gives afterwards, and so change the pixels of the `sizes` and `cut` scenes.
    const params: SceneParams = {
      aspect: pick(rng, ASPECTS),
      coverage: 0.08 + 0.84 * rng(),
      rotationDeg: 360 * rng(),
      tiltDeg: 35 * rng(),
      background,
      gain,
      blurSigma,
      ...lookParams,
    }
    if (placement) {
      params.coverage = placement.coverage
      params.rotationDeg = placement.rotationDeg
      params.tiltDeg = placement.tiltDeg
    }
    const page = projectPage(params, 360 * rng())
    const scale = Math.sqrt((params.coverage * WIDTH * HEIGHT) / area(page))
    const xs = page.map((p) => p.x * scale)
    const ys = page.map((p) => p.y * scale)
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
    // Room left for the page's position: the quad must stay inside the frame.
    const roomX = WIDTH - (x1 - x0)
    const roomY = HEIGHT - (y1 - y0)
    const [rx, ry] = [rng(), rng()]
    if (roomX < 0 || roomY < 0) {
      if (placement) return { quad: null, params, rng, look }
      continue
    }
    const [tx, ty] = placement
      ? placedOffset(placement, x0, x1, y0, y1, roomX, roomY)
      : [roomX * rx - x0, roomY * ry - y0]
    const quad = page.map((p) => ({ x: p.x * scale + tx, y: p.y * scale + ty })) as unknown as Quad4
    return { quad, params, rng, look }
  }
}

/**
 * The translation that puts a page whose scaled bounding box is x0..x1, y0..y1 where `placement`
 * says: centered, or `cut.share` of its width or height beyond one side and centered along it.
 */
function placedOffset(
  placement: Placement,
  x0: number,
  x1: number,
  y0: number,
  y1: number,
  roomX: number,
  roomY: number,
): [number, number] {
  const cx = roomX / 2 - x0
  const cy = roomY / 2 - y0
  const cut = placement.cut
  if (!cut) return [cx, cy]
  const out = cut.share * (cut.side === 'left' || cut.side === 'right' ? x1 - x0 : y1 - y0)
  switch (cut.side) {
    case 'left':
      return [-out - x0, cy]
    case 'right':
      return [WIDTH + out - x1, cy]
    case 'top':
      return [cx, -out - y0]
    case 'bottom':
      return [cx, HEIGHT + out - y1]
  }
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
 * Box blur of a one-channel image of radius `r`, in place, horizontal then vertical, with running
 * sums (cost independent of `r`); pixels outside count as 0. Three passes approach a Gaussian of
 * sigma about `r`.
 */
function boxBlur(img: Float32Array, w: number, h: number, r: number): void {
  const line = new Float32Array(Math.max(w, h))
  const pass = (n: number, count: number, at: (k: number, i: number) => number) => {
    for (let k = 0; k < count; k++) {
      for (let i = 0; i < n; i++) line[i] = img[at(k, i)] as number
      let sum = 0
      for (let i = 0; i < Math.min(r, n); i++) sum += line[i] as number
      for (let i = 0; i < n; i++) {
        if (i + r < n) sum += line[i + r] as number
        if (i - r - 1 >= 0) sum -= line[i - r - 1] as number
        img[at(k, i)] = sum / (2 * r + 1)
      }
    }
  }
  pass(w, h, (y, x) => y * w + x)
  pass(h, w, (x, y) => y * w + x)
}

/** Inverse homography of `quad` (pixels to the unit square). */
const toUnitSquare = (quad: readonly P2[]) =>
  inverse(squareToQuad(quad.map((p) => [p.x, p.y]) as unknown as PxQuad))

/** Width of the page's texture in texels: about one texel per pixel where the page is nearest. */
function textureWidth(quad: Quad4, aspect: number): number {
  const d = (a: P2, b: P2) => Math.hypot(a.x - b.x, a.y - b.y)
  const [tl, tr, br, bl] = quad
  const widest = Math.max(d(tl, tr), d(bl, br), d(tl, bl) / aspect, d(tr, br) / aspect)
  return Math.min(1400, Math.max(120, Math.ceil(widest)))
}

/** Bilinear sample of channel `ch` of `tex` at u, v in 0..1 (clamped to the edges). */
function sample(tex: Texture, u: number, v: number, ch: number): number {
  const x = Math.min(1, Math.max(0, u)) * tex.w - 0.5
  const y = Math.min(1, Math.max(0, v)) * tex.h - 0.5
  const x0 = Math.min(tex.w - 1, Math.max(0, Math.floor(x)))
  const y0 = Math.min(tex.h - 1, Math.max(0, Math.floor(y)))
  const x1 = Math.min(tex.w - 1, x0 + 1)
  const y1 = Math.min(tex.h - 1, y0 + 1)
  const fx = Math.min(1, Math.max(0, x - x0))
  const fy = Math.min(1, Math.max(0, y - y0))
  const t = (tx: number, ty: number) => tex.data[(ty * tex.w + tx) * 3 + ch] as number
  const top = t(x0, y0) + (t(x1, y0) - t(x0, y0)) * fx
  const bottom = t(x0, y1) + (t(x1, y1) - t(x0, y1)) * fx
  return top + (bottom - top) * fy
}

/**
 * Darkens the surface around the page: the page's shape moved `ox`, `oy` pixels away from the
 * light, grown by `grow` pixels, blurred, times `darkness`. Drawn before the page, so only the
 * part outside the page stays visible.
 */
function dropShadow(
  img: Float32Array,
  quad: Quad4,
  ox: number,
  oy: number,
  grow: number,
  blur: number,
  darkness: number,
): void {
  const cx = quad.reduce((s, p) => s + p.x, 0) / 4
  const cy = quad.reduce((s, p) => s + p.y, 0) / 4
  const shifted = quad.map((p) => {
    const len = Math.hypot(p.x - cx, p.y - cy)
    return { x: p.x + ox + ((p.x - cx) / len) * grow, y: p.y + oy + ((p.y - cy) / len) * grow }
  })
  const [a, b, c, d, e, f, g, h, i] = toUnitSquare(shifted)
  const mask = new Float32Array(WIDTH * HEIGHT)
  const xs = shifted.map((p) => p.x)
  const ys = shifted.map((p) => p.y)
  for (
    let py = Math.max(0, Math.floor(Math.min(...ys)));
    py < Math.min(HEIGHT, Math.ceil(Math.max(...ys)));
    py++
  ) {
    for (
      let px = Math.max(0, Math.floor(Math.min(...xs)));
      px < Math.min(WIDTH, Math.ceil(Math.max(...xs)));
      px++
    ) {
      const x = px + 0.5
      const y = py + 0.5
      const w = g * x + h * y + i
      const u = (a * x + b * y + c) / w
      const v = (d * x + e * y + f) / w
      if (u >= 0 && u <= 1 && v >= 0 && v <= 1) mask[py * WIDTH + px] = 1
    }
  }
  const r = Math.max(1, Math.round(blur))
  for (let k = 0; k < 3; k++) boxBlur(mask, WIDTH, HEIGHT, r)
  for (let p = 0; p < mask.length; p++) {
    const s = 1 - darkness * (mask[p] as number)
    img[p * 3] = (img[p * 3] as number) * s
    img[p * 3 + 1] = (img[p * 3 + 1] as number) * s
    img[p * 3 + 2] = (img[p * 3 + 2] as number) * s
  }
}

/**
 * A soft shadow cast over part of the scene, like a phone's or a hand's from a light behind the
 * photographer: a turned ellipse coming from beyond one corner of the page (from a random point
 * with no page), with a wide penumbra. Slightly bluish, as shadows are lit by the sky or the room.
 */
function castShadow(
  img: Float32Array,
  quad: Quad4 | null,
  darkness: number,
  look: () => number,
): void {
  const anchor = quad
    ? (quad[Math.floor(look() * 4)] as P2)
    : { x: WIDTH * look(), y: HEIGHT * look() }
  const cx = quad ? quad.reduce((s, p) => s + p.x, 0) / 4 : WIDTH / 2
  const cy = quad ? quad.reduce((s, p) => s + p.y, 0) / 4 : HEIGHT / 2
  const len = Math.hypot(anchor.x - cx, anchor.y - cy) || 1
  const [dx, dy] = [(anchor.x - cx) / len, (anchor.y - cy) / len]
  const rx = (0.3 + 0.35 * look()) * WIDTH // across the direction
  const ry = (0.25 + 0.25 * look()) * HEIGHT // along it
  // The ellipse's center lies beyond the corner, so 0.4 to 0.85 of `ry` falls over the page.
  const reach = ry * (0.15 + 0.45 * look())
  const [ex, ey] = [anchor.x + dx * reach, anchor.y + dy * reach]
  const soft = 0.1 + 0.2 * look()
  for (let y = 0; y < HEIGHT; y++) {
    for (let x = 0; x < WIDTH; x++) {
      const along = (x - ex) * dx + (y - ey) * dy
      const across = -(x - ex) * dy + (y - ey) * dx
      const dist = Math.hypot(across / rx, along / ry)
      if (dist >= 1 + soft) continue
      const t = Math.min(1, (1 + soft - dist) / (2 * soft))
      const s = darkness * t * t * (3 - 2 * t)
      const o = (y * WIDTH + x) * 3
      img[o] = (img[o] as number) * (1 - s)
      img[o + 1] = (img[o + 1] as number) * (1 - 0.96 * s)
      img[o + 2] = (img[o + 2] as number) * (1 - 0.88 * s)
    }
  }
}

/**
 * Renders scene `seed`: a page (`kind: 'page'`) or the background alone (`'empty'`), in this order:
 * the background; the page's drop shadow; the page, sampled from its texture through the inverse
 * homography (2x2 samples per pixel, bilinear, which also anti-aliases its edge); a cast shadow;
 * the light gradient and the vignette; then the camera: blur, gain, sensor noise and a JPEG round
 * trip. With a `placement` (see `drawScene`) whose page does not fit, the scene has no page.
 */
export function renderScene(seed: number, kind: 'page' | 'empty', placement?: Placement): Scene {
  const { quad, params, rng, look } = drawScene(seed, kind, placement)
  const background = makeBackground(params.background, rng, WIDTH, HEIGHT)
  const img = new Float32Array(WIDTH * HEIGHT * 3)
  for (let y = 0; y < HEIGHT; y++) {
    for (let x = 0; x < WIDTH; x++) img.set(background(x + 0.5, y + 0.5), (y * WIDTH + x) * 3)
  }
  // Direction the light falls toward (the frame gets darker that way, and shadows fall that way).
  const lightAngle = 2 * Math.PI * look()
  const [lx, ly] = [Math.cos(lightAngle), Math.sin(lightAngle)]
  if (quad) {
    const diag = Math.hypot(quad[2].x - quad[0].x, quad[2].y - quad[0].y)
    const offset = (0.002 + 0.006 * look()) * diag
    const blur = 2 + (0.004 + 0.008 * look()) * diag
    dropShadow(img, quad, lx * offset, ly * offset, 0.3 * blur, blur, params.pageShadow)
    const pageKind = PAGES.get(params.aspect) as PageKind
    const tex = pageTexture(pageKind, params.aspect, textureWidth(quad, params.aspect), look)
    const [a, b, c, d, e, f, g, h, i] = toUnitSquare(quad)
    const xs = quad.map((p) => p.x)
    const ys = quad.map((p) => p.y)
    const [x0, x1] = [Math.floor(Math.min(...xs)), Math.ceil(Math.max(...xs))]
    const [y0, y1] = [Math.floor(Math.min(...ys)), Math.ceil(Math.max(...ys))]
    const sum = [0, 0, 0]
    for (let py = Math.max(0, y0); py < Math.min(HEIGHT, y1); py++) {
      for (let px = Math.max(0, x0); px < Math.min(WIDTH, x1); px++) {
        // The page's color averaged over the 2x2 samples inside it, and its coverage of the pixel.
        let inside = 0
        sum[0] = sum[1] = sum[2] = 0
        for (const [ox, oy] of SUBSAMPLES) {
          const x = px + ox
          const y = py + oy
          const w = g * x + h * y + i
          const u = (a * x + b * y + c) / w
          const v = (d * x + e * y + f) / w
          if (u < 0 || u > 1 || v < 0 || v > 1) continue
          inside++
          for (let ch = 0; ch < 3; ch++) sum[ch] = (sum[ch] as number) + sample(tex, u, v, ch)
        }
        if (inside === 0) continue
        const t = inside / 4
        const o = (py * WIDTH + px) * 3
        for (let ch = 0; ch < 3; ch++) {
          img[o + ch] = (img[o + ch] as number) * (1 - t) + ((sum[ch] as number) / inside) * t
        }
      }
    }
  }
  if (params.castShadow > 0) castShadow(img, quad, params.castShadow, look)
  // Light: falls off along (lx, ly) by up to `lightFalloff`, and toward the corners by `vignette`.
  const half = 0.5 * (WIDTH * Math.abs(lx) + HEIGHT * Math.abs(ly))
  for (let y = 0; y < HEIGHT; y++) {
    const ny = (2 * (y + 0.5)) / HEIGHT - 1
    for (let x = 0; x < WIDTH; x++) {
      const nx = (2 * (x + 0.5)) / WIDTH - 1
      const along = ((x + 0.5 - WIDTH / 2) * lx + (y + 0.5 - HEIGHT / 2) * ly) / half // -1..1
      const light =
        (1 - params.lightFalloff * 0.5 * (along + 1)) *
        (1 - params.vignette * 0.5 * (nx * nx + ny * ny))
      const o = (y * WIDTH + x) * 3
      img[o] = (img[o] as number) * light
      img[o + 1] = (img[o + 1] as number) * light
      img[o + 2] = (img[o + 2] as number) * light
    }
  }
  if (params.blurSigma >= 0.3) gaussianBlur(img, WIDTH, HEIGHT, params.blurSigma)
  // Exposure, then sensor noise: a shared (luma) part and a smaller per-channel (chroma) part,
  // Gaussian by Box-Muller.
  const gauss = () => Math.sqrt(-2 * Math.log(1 - look())) * Math.cos(2 * Math.PI * look())
  const chroma = 0.4 * params.noiseSigma
  const rgba = new Uint8ClampedArray(WIDTH * HEIGHT * 4)
  for (let p = 0, q = 0; p < img.length; p += 3, q += 4) {
    const n = params.noiseSigma * gauss()
    // Uint8ClampedArray rounds and clamps to 0..255.
    rgba[q] = (img[p] as number) * params.gain + n + chroma * gauss()
    rgba[q + 1] = (img[p + 1] as number) * params.gain + n + chroma * gauss()
    rgba[q + 2] = (img[p + 2] as number) * params.gain + n + chroma * gauss()
    rgba[q + 3] = 255
  }
  // The JPEG round trip of a camera frame: block artifacts and chroma subsampling.
  const encoded = jpeg.encode({ data: rgba, width: WIDTH, height: HEIGHT }, params.jpegQuality)
  const decoded = jpeg.decode(encoded.data, { useTArray: true, formatAsRGBA: true })
  const data = new Uint8ClampedArray(
    decoded.data.buffer,
    decoded.data.byteOffset,
    decoded.data.length,
  )
  return { pixels: { data, width: WIDTH, height: HEIGHT }, quad, params }
}

/** Sample offsets inside a pixel for the page's edge coverage (2x2 grid). */
const SUBSAMPLES: readonly (readonly [number, number])[] = [
  [0.25, 0.25],
  [0.75, 0.25],
  [0.75, 0.75],
  [0.25, 0.75],
]
