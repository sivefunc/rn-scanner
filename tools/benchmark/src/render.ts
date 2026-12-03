// Drawing of synthetic documents: a page with a made-up layout (bars for a title, a picture, lines
// of text and a table; no readable text), procedural backgrounds, and the perspective that puts a
// page into a frame. No photographs: nothing drawn here is, or comes from, a real document.
// Deterministic, no dependency. Used by the example's replay frames
// (apps/example/scripts/render-replay-frames.ts) and the benchmark's synthetic set (synthetic.ts).

/** A point in pixels, `[x, y]`: x right, y down. */
export type P = readonly [number, number]

/** Four corners in pixels, TL, TR, BR, BL of the page itself. */
export type PxQuad = readonly [P, P, P, P]

/** A color, each channel 0..255 (not rounded). */
export type RGB = readonly [number, number, number]

/**
 * Homography from the unit square (u right, v down) to `q`, as a row-major 3x3 matrix (Heckbert,
 * "Fundamentals of Texture Mapping", 1989).
 */
export function squareToQuad(q: PxQuad): number[] {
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

/** Inverse of a row-major 3x3 matrix (adjugate over determinant). */
export function inverse(m: number[]): number[] {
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

/** Height over width of the page layout `ink` draws (A4). */
export const PAGE_RATIO = 1.414

/**
 * Page layout in page units (u in 0..1 across, v in 0..`PAGE_RATIO` down): true where there is
 * ink (a block or a line), false on bare paper.
 */
export function ink(u: number, v: number): boolean {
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

/**
 * A dark surface of a `width` x `height` frame: soft diagonal bands, brighter toward the top left,
 * no noise (PNG-friendly). The replay frames' background.
 */
export function darkSurface(x: number, y: number, width: number, height: number): RGB {
  const band = 0.5 + 0.5 * Math.sin((x * 0.9 + y * 0.35) * 0.05) * Math.sin(y * 0.012)
  const light = 1 - (0.35 * (x + y)) / (width + height)
  const v = (34 + 22 * band) * light
  return [v * 1.0, v * 0.82, v * 0.68]
}

/**
 * The replay frames' look: an A4 page with the `ink` layout at `quad`, light falling off toward
 * its bottom, a soft shadow below and to the right, over `darkSurface`. `ss` samples per axis
 * anti-alias the page edge.
 *
 * @returns `width * height * 3` bytes, RGB, rows packed.
 */
export function renderPageOnSurface(
  quad: PxQuad,
  width: number,
  height: number,
  ss: number,
): Uint8Array {
  const toPage = inverse(squareToQuad(quad))
  const rgb = new Uint8Array(width * height * 3)
  for (let py = 0; py < height; py++) {
    for (let px = 0; px < width; px++) {
      let r = 0
      let g = 0
      let b = 0
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const x = px + (sx + 0.5) / ss
          const y = py + (sy + 0.5) / ss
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
            c = darkSurface(x, y, width, height)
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
      const o = (py * width + px) * 3
      rgb[o] = Math.round(r / (ss * ss))
      rgb[o + 1] = Math.round(g / (ss * ss))
      rgb[o + 2] = Math.round(b / (ss * ss))
    }
  }
  return rgb
}

/** The procedural backgrounds of the synthetic set. */
export type BackgroundKind = 'noise' | 'wood' | 'checker' | 'gradient'

/**
 * Smooth value noise, 0..1: random values on an integer lattice, interpolated with a smoothstep.
 * The lattice values come from an integer hash of `seed` and the cell, so the noise is
 * deterministic and needs no table.
 */
export function valueNoise(seed: number): (x: number, y: number) => number {
  const lattice = (i: number, j: number) => {
    let h = Math.imul(i, 0x27d4eb2d) ^ Math.imul(j, 0x165667b1) ^ Math.imul(seed, 0x9e3779b1)
    h = Math.imul(h ^ (h >>> 15), 0x85ebca6b)
    h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35)
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296
  }
  return (x, y) => {
    const i = Math.floor(x)
    const j = Math.floor(y)
    const fx = x - i
    const fy = y - j
    const sx = fx * fx * (3 - 2 * fx)
    const sy = fy * fy * (3 - 2 * fy)
    const top = lattice(i, j) + (lattice(i + 1, j) - lattice(i, j)) * sx
    const bottom = lattice(i, j + 1) + (lattice(i + 1, j + 1) - lattice(i, j + 1)) * sx
    return top + (bottom - top) * sy
  }
}

const mix = (a: RGB, b: RGB, t: number): RGB => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
]

/** A random color with each channel in `lo..hi`. */
const color = (rng: () => number, lo: number, hi: number): RGB => [
  lo + (hi - lo) * rng(),
  lo + (hi - lo) * rng(),
  lo + (hi - lo) * rng(),
]

/**
 * A procedural background, as a function of the pixel position: `noise` (fractal value noise
 * between two colors), `wood` (warped bands in browns), `checker` (a turned checkerboard of two
 * colors, like a tablecloth) or `gradient` (two colors along a random direction, with a faint
 * surface texture of a few levels). Its colors, scales and directions are drawn from `rng`;
 * channels stay in about 15..215, below white paper.
 */
export function makeBackground(
  kind: BackgroundKind,
  rng: () => number,
  width: number,
  height: number,
): (x: number, y: number) => RGB {
  const angle = rng() * Math.PI
  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  switch (kind) {
    case 'noise': {
      const a = color(rng, 20, 200)
      const b = color(rng, 20, 200)
      const scale = 20 + 180 * rng()
      const n = valueNoise(Math.floor(rng() * 2 ** 31))
      return (x, y) => {
        const t =
          (n(x / scale, y / scale) * 4 +
            n((2 * x) / scale + 17, (2 * y) / scale) * 2 +
            n((4 * x) / scale, (4 * y) / scale + 31)) /
          7
        return mix(a, b, t)
      }
    }
    case 'wood': {
      const light: RGB = [150 + 50 * rng(), 100 + 40 * rng(), 50 + 30 * rng()]
      const dark: RGB = [light[0] * 0.55, light[1] * 0.5, light[2] * 0.45]
      const period = 15 + 45 * rng()
      const n = valueNoise(Math.floor(rng() * 2 ** 31))
      return (x, y) => {
        const along = x * cos + y * sin
        const across = -x * sin + y * cos
        const warp = 6 * n(along / 300, across / 40)
        const t = 0.5 + 0.5 * Math.sin((across / period + warp) * Math.PI)
        return mix(dark, light, t * t)
      }
    }
    case 'checker': {
      const a = color(rng, 20, 210)
      const b = color(rng, 20, 210)
      const size = 30 + 120 * rng()
      return (x, y) => {
        const i = Math.floor((x * cos + y * sin) / size)
        const j = Math.floor((-x * sin + y * cos) / size)
        return (i + j) & 1 ? a : b
      }
    }
    case 'gradient': {
      const a = color(rng, 20, 210)
      const b = color(rng, 20, 210)
      // Projection of the frame's corners on the direction, to span 0..1 over the frame.
      const ends = [0, width * cos, height * sin, width * cos + height * sin]
      const lo = Math.min(...ends)
      const span = Math.max(...ends) - lo
      // A faint surface texture, like a plain table's: fine grain and slow blotches, a few levels.
      const n = valueNoise(Math.floor(rng() * 2 ** 31))
      const fine = 3 + 4 * rng()
      const coarse = 4 + 6 * rng()
      return (x, y) => {
        const c = mix(a, b, (x * cos + y * sin - lo) / span)
        const t = fine * (n(x / 1.7, y / 1.7) - 0.5) + coarse * (n(x / 90 + 51, y / 90) - 0.5)
        return [c[0] + t, c[1] + t, c[2] + t]
      }
    }
  }
}
