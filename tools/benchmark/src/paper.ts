// The synthetic set's page texture: paper (an off-white tint, fine grain, fibres, a slight falloff
// of brightness toward its edges) and a made-up printed layout: short strokes grouped like words
// in lines of text, headings, sometimes a table or a logo-like block. Strokes are random, so there
// are no glyphs and nothing can be read. Sizes are in millimetres of the printed page, so the text
// keeps the proportions of 10 to 12 pt type whatever the texture's resolution. Deterministic for
// a given generator; no dependency.

import { type RGB, valueNoise } from './render'

/** What is printed, which sets the page's width in mm and its layout. */
export type PageKind = 'document' | 'receipt' | 'card'

/** Width of the printed page in mm: A4 and Letter about 210, a till roll 80, an ID-1 card 54. */
export const PAGE_WIDTH_MM: Record<PageKind, number> = { document: 210, receipt: 80, card: 54 }

/** An RGB float image, channels 0..255, rows packed. */
export interface Texture {
  data: Float32Array
  w: number
  h: number
}

/** Draws in mm over a texture: shapes are anti-aliased by the fraction of each texel they cover. */
class Painter {
  constructor(
    readonly tex: Texture,
    /** Texels per mm. */
    readonly s: number,
  ) {}

  /** Blends `color` over the rectangle x0..x1, y0..y1 (mm) with opacity `alpha`. */
  rect(x0: number, y0: number, x1: number, y1: number, color: RGB, alpha = 1): void {
    const { w, h, data } = this.tex
    const [X0, Y0, X1, Y1] = [x0 * this.s, y0 * this.s, x1 * this.s, y1 * this.s]
    for (let ty = Math.max(0, Math.floor(Y0)); ty < Math.min(h, Math.ceil(Y1)); ty++) {
      const cy = Math.min(ty + 1, Y1) - Math.max(ty, Y0)
      for (let tx = Math.max(0, Math.floor(X0)); tx < Math.min(w, Math.ceil(X1)); tx++) {
        const a = alpha * cy * (Math.min(tx + 1, X1) - Math.max(tx, X0))
        const o = (ty * w + tx) * 3
        for (let c = 0; c < 3; c++)
          data[o + c] = (data[o + c] as number) * (1 - a) + (color[c] as number) * a
      }
    }
  }

  /** Blends `color` over the ellipse centered at cx, cy with radii rx, ry (mm). */
  ellipse(cx: number, cy: number, rx: number, ry: number, color: RGB, alpha = 1): void {
    const { w, h, data } = this.tex
    const edge = Math.min(rx, ry) * this.s
    for (
      let ty = Math.max(0, Math.floor((cy - ry) * this.s));
      ty < Math.min(h, Math.ceil((cy + ry) * this.s));
      ty++
    ) {
      for (
        let tx = Math.max(0, Math.floor((cx - rx) * this.s));
        tx < Math.min(w, Math.ceil((cx + rx) * this.s));
        tx++
      ) {
        const d = Math.hypot(((tx + 0.5) / this.s - cx) / rx, ((ty + 0.5) / this.s - cy) / ry)
        // Distance to the edge in texels, about (d - 1) times the smaller radius.
        const a = alpha * Math.min(1, Math.max(0, 0.5 - (d - 1) * edge))
        if (a <= 0) continue
        const o = (ty * w + tx) * 3
        for (let c = 0; c < 3; c++)
          data[o + c] = (data[o + c] as number) * (1 - a) + (color[c] as number) * a
      }
    }
  }
}

/**
 * One word of `n` characters from x, baseline y (mm): per character one or two random stems of
 * height `xh`, sometimes an ascender or a descender, sometimes a bar along the top or the bottom.
 * `weight` is the stem width over `xh`.
 */
function word(
  p: Painter,
  rng: () => number,
  x: number,
  y: number,
  n: number,
  cw: number,
  xh: number,
  ink: RGB,
  weight: number,
): void {
  const sw = xh * weight
  const top = y - xh
  for (let i = 0; i < n; i++) {
    const cx = x + i * cw
    const t = rng()
    if (t < 0.16) {
      p.rect(cx + 0.35 * cw, top - 0.5 * xh, cx + 0.35 * cw + sw, y, ink) // ascender
      continue
    }
    if (t < 0.24) {
      p.rect(cx + 0.15 * cw, top, cx + 0.15 * cw + sw, y + 0.45 * xh, ink) // descender
      p.rect(cx + 0.75 * cw - sw, top, cx + 0.75 * cw, y, ink)
      p.rect(cx + 0.15 * cw, top, cx + 0.75 * cw, top + sw * 0.8, ink)
      continue
    }
    if (t < 0.32) {
      p.rect(cx + 0.3 * cw, top, cx + 0.3 * cw + sw, y, ink) // a single short stem
      continue
    }
    const l = cx + 0.1 * cw
    const r = cx + 0.82 * cw
    p.rect(l, top, l + sw, y, ink)
    if (rng() < 0.7) p.rect(r - sw, top, r, y, ink)
    const bars = rng()
    if (bars < 0.45) p.rect(l, top, r, top + sw * 0.8, ink)
    else if (bars < 0.75) p.rect(l, y - sw * 0.8, r, y, ink)
    else if (bars < 0.9) p.rect(l, top + xh * 0.45, r, top + xh * 0.45 + sw * 0.7, ink)
  }
}

/**
 * A line of words from x0 (mm), baseline y, x-height xh, ending at the last word that fits
 * before x1. Words have 1 to 11 characters, most 2 to 6; a character advances about one
 * x-height, a space about half of one.
 *
 * @returns where the last word ended, in mm.
 */
function textLine(
  p: Painter,
  rng: () => number,
  x0: number,
  x1: number,
  y: number,
  xh: number,
  ink: RGB,
  weight = 0.12,
): number {
  const cw = xh * (0.68 + 0.12 * rng())
  let x = x0
  let end = x0
  for (;;) {
    const n = 1 + Math.floor(rng() * rng() * 11) + (rng() < 0.7 ? 1 : 0)
    if (x + n * cw > x1) return end
    word(p, rng, x, y, n, cw, xh, ink, weight)
    end = x + n * cw
    x = end + cw * (0.45 + 0.15 * rng())
  }
}

/** A line of `words` words, or fewer when they do not fit before x1; returns where it ended. */
function shortLine(
  p: Painter,
  rng: () => number,
  x0: number,
  x1: number,
  y: number,
  xh: number,
  ink: RGB,
  words: number,
  weight = 0.12,
): number {
  const cw = xh * 0.74
  let x = x0
  for (let i = 0; i < words; i++) {
    const n = 2 + Math.floor(rng() * 7)
    if (x + n * cw > x1) break
    word(p, rng, x, y, n, cw, xh, ink, weight)
    x += n * cw + cw * 0.5
  }
  return x - cw * 0.5
}

/** Accent colors of headings, logos and table headers. */
const ACCENTS: readonly RGB[] = [
  [28, 64, 140],
  [160, 36, 40],
  [24, 110, 76],
  [196, 112, 24],
  [86, 48, 130],
  [40, 40, 44],
]

const pick = <T>(rng: () => number, xs: readonly T[]): T => xs[Math.floor(rng() * xs.length)] as T

/** A logo-like block at x, y (mm) of size `s`: a disc, a square or two overlapping shapes. */
function logo(p: Painter, rng: () => number, x: number, y: number, s: number, accent: RGB): void {
  const t = rng()
  if (t < 0.35) p.ellipse(x + s / 2, y + s / 2, s / 2, s / 2, accent)
  else if (t < 0.7) {
    p.rect(x, y, x + s, y + s, accent)
    p.rect(x + s * 0.25, y + s * 0.25, x + s * 0.75, y + s * 0.75, [250, 250, 248], 0.9)
  } else {
    p.ellipse(x + s * 0.35, y + s / 2, s * 0.35, s * 0.35, accent)
    p.ellipse(x + s * 0.65, y + s / 2, s * 0.35, s * 0.35, pick(rng, ACCENTS), 0.75)
  }
}

/** A table at x, y (mm), `width` wide: a grid of thin rules, a shaded header, a word or two per cell. */
function table(
  p: Painter,
  rng: () => number,
  x: number,
  y: number,
  width: number,
  maxH: number,
  xh: number,
  ink: RGB,
  accent: RGB,
): number {
  const cols = 3 + Math.floor(rng() * 3)
  const rowH = xh * (3.2 + 0.8 * rng())
  const rows = Math.min(3 + Math.floor(rng() * 7), Math.floor(maxH / rowH))
  if (rows < 2) return y
  const weights = Array.from({ length: cols }, (_, i) => (i === 0 ? 1.6 : 0.7) + rng())
  const total = weights.reduce((a, b) => a + b, 0)
  const edges = [x]
  for (const wgt of weights) edges.push((edges.at(-1) as number) + (wgt / total) * width)
  const rule = 0.2 + 0.15 * rng()
  if (rng() < 0.7)
    p.rect(x, y, x + width, y + rowH, rng() < 0.5 ? accent : [120, 120, 120], 0.18 + 0.12 * rng())
  for (let r = 0; r <= rows; r++)
    p.rect(x, y + r * rowH - rule / 2, x + width, y + r * rowH + rule / 2, ink, 0.85)
  const vertical = rng() < 0.7
  for (let c = 0; c < edges.length; c++) {
    if (!vertical && c > 0 && c < edges.length - 1) continue
    const ex = edges[c] as number
    p.rect(ex - rule / 2, y, ex + rule / 2, y + rows * rowH, ink, 0.85)
  }
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const cx0 = (edges[c] as number) + 1.5
      const cx1 = (edges[c + 1] as number) - 1.5
      const base = y + r * rowH + (rowH + xh) / 2
      shortLine(
        p,
        rng,
        cx0,
        cx1,
        base,
        xh,
        ink,
        r === 0 ? 1 : 1 + Math.floor(rng() * 2),
        r === 0 ? 0.2 : 0.12,
      )
    }
  }
  return y + rows * rowH
}

/** A letter or report: a heading or a logo, an address block, paragraphs, subheadings, maybe a table, a page number. */
function documentLayout(
  p: Painter,
  rng: () => number,
  W: number,
  H: number,
  ink: RGB,
  accent: RGB,
): void {
  const m = 18 + 10 * rng()
  const xh = 1.6 + 0.5 * rng() // 10 to 12 pt type
  const pitch = xh * (2.3 + 0.35 * rng())
  const right = W - m
  const bottom = H - m
  let y = m
  if (rng() < 0.45) {
    const s = 12 + 12 * rng()
    logo(p, rng, m, y, s, accent)
    shortLine(
      p,
      rng,
      m + s + 5,
      right,
      y + s * 0.65,
      xh * 1.8,
      accent,
      2 + Math.floor(rng() * 2),
      0.2,
    )
    y += s + 8
  } else {
    const hxh = 2.8 + 1.6 * rng()
    const heading = rng() < 0.5 ? accent : ink
    const lines = rng() < 0.3 ? 2 : 1
    for (let i = 0; i < lines; i++) {
      y += hxh * 1.8
      textLine(p, rng, m, m + (right - m) * (0.4 + 0.45 * rng()), y, hxh, heading, 0.2)
    }
    y += hxh * 2
  }
  if (rng() < 0.5) {
    // An address or date block, right-aligned.
    for (let i = 0, n = 2 + Math.floor(rng() * 3); i < n; i++) {
      y += pitch
      textLine(p, rng, right - 45 - 15 * rng(), right, y, xh, ink)
    }
    y += pitch
  }
  let hasTable = rng() < 0.4
  let paragraphs = 0
  let afterHeading = false
  while (y + pitch < bottom) {
    const r = rng()
    if (hasTable && paragraphs > 0 && r < 0.4) {
      hasTable = false
      y =
        table(p, rng, m, y + pitch * 0.6, right - m, bottom - y - pitch, xh, ink, accent) +
        pitch * 0.8
      continue
    }
    if (paragraphs > 0 && !afterHeading && r < 0.18) {
      y += pitch * 1.6
      if (y >= bottom) break
      shortLine(
        p,
        rng,
        m,
        right,
        y,
        xh * 1.25,
        rng() < 0.5 ? accent : ink,
        2 + Math.floor(rng() * 4),
        0.2,
      )
      y += pitch * 0.4
      afterHeading = true
      continue
    }
    const n = 2 + Math.floor(rng() * 7)
    const indent = rng() < 0.3 ? 8 : 0
    for (let i = 0; i < n && y + pitch < bottom; i++) {
      y += pitch
      const last = i === n - 1
      textLine(
        p,
        rng,
        m + (i === 0 ? indent : 0),
        last ? m + (right - m) * (0.2 + 0.6 * rng()) : right,
        y,
        xh,
        ink,
      )
    }
    y += pitch * (0.4 + 0.6 * rng())
    paragraphs++
    afterHeading = false
  }
  if (rng() < 0.6) shortLine(p, rng, W / 2 - 3, W / 2 + 6, H - m / 2, xh * 0.9, ink, 1)
}

/** A till receipt: a centered header, items with a word on the left and an amount on the right, dashed rules, a total, maybe a barcode. */
function receiptLayout(p: Painter, rng: () => number, W: number, H: number, ink: RGB): void {
  const m = 4 + 2 * rng()
  const xh = 1.4 + 0.3 * rng()
  const pitch = xh * 2.4
  const right = W - m
  const centered = (y: number, width: number, x: number, weight = 0.12) => {
    const x0 = W / 2 - width / 2
    textLine(p, rng, x0, x0 + width, y, x, ink, weight)
  }
  const dashes = (y: number) => {
    for (let x = m; x < right; x += 2.4)
      p.rect(x, y - 0.25, Math.min(right, x + 1.3), y + 0.25, ink, 0.9)
  }
  let y = m + 6
  centered(y, 30 + 20 * rng(), xh * 1.8, 0.21)
  for (let i = 0, n = 2 + Math.floor(rng() * 3); i < n; i++) {
    y += pitch
    centered(y, 25 + 30 * rng(), xh)
  }
  const bottom = H - m
  while (y + pitch * 4 < bottom) {
    y += pitch
    dashes(y)
    for (let i = 0, n = 3 + Math.floor(rng() * 10); i < n && y + pitch * 3 < bottom; i++) {
      y += pitch
      shortLine(p, rng, m, m + (right - m) * 0.62, y, xh, ink, 1 + Math.floor(rng() * 3))
      const n = 3 + Math.floor(rng() * 3)
      word(p, rng, right - n * xh * 0.74, y, n, xh * 0.74, xh, ink, 0.12) // the amount
    }
    y += pitch
    dashes(y)
    y += pitch * 1.3
    shortLine(p, rng, m, m + 20, y, xh * 1.3, ink, 1, 0.21)
    word(p, rng, right - 6 * xh * 1.2, y, 6, xh * 1.2, xh * 1.3, ink, 0.21)
    y += pitch
    if (rng() < 0.3 && y + 16 < bottom) {
      // A barcode: bars of random widths.
      const x1 = W / 2 + 22
      for (let x = W / 2 - 22; x < x1;) {
        const bw = 0.25 + 0.6 * rng()
        p.rect(x, y + 2, Math.min(x1, x + bw), y + 14, ink)
        x += bw + 0.25 + 0.6 * rng()
      }
      y += 16
    }
  }
}

/** An ID-1 card held upright: a pastel ground, a colored band with a title, a plain picture block, a few lines. */
function cardLayout(
  p: Painter,
  rng: () => number,
  W: number,
  H: number,
  ink: RGB,
  accent: RGB,
): void {
  const band = 10 + 5 * rng()
  p.rect(0, 0, W, band, accent, 0.85)
  shortLine(p, rng, 4, W - 4, band * 0.68, 2.2, [245, 245, 245], 2, 0.2)
  // A faint fine pattern over the ground, like a card's printed background.
  for (let y = band + 1; y < H; y += 1.6) p.rect(0, y, W, y + 0.25, accent, 0.06)
  const px = 4
  const py = band + 5
  const pw = 20 + 3 * rng()
  const ph = pw * 1.3
  p.rect(px, py, px + pw, py + ph, [150 + 40 * rng(), 155 + 40 * rng(), 160 + 40 * rng()])
  let y = py + 2
  const xh = 1.3 + 0.3 * rng()
  while (y + 6 < py + ph) {
    y += xh * 1.6
    shortLine(p, rng, px + pw + 3, W - 3, y, xh * 0.75, accent, 1, 0.16)
    y += xh * 2.2
    shortLine(p, rng, px + pw + 3, W - 3, y, xh, ink, 1 + Math.floor(rng() * 2), 0.17)
  }
  y = py + ph + 3
  while (y + 8 < H) {
    y += xh * 2.6
    textLine(p, rng, 4, W - 4 - 10 * rng(), y, xh, ink)
  }
}

/**
 * The page's texture, `w` texels wide and `w * aspect` tall: paper tinted off-white (a pastel
 * ground for a card), the layout of `kind` in near-black ink, then grain, fibres, a faint
 * cloudiness and a slight falloff toward the edges.
 */
export function pageTexture(kind: PageKind, aspect: number, w: number, rng: () => number): Texture {
  const h = Math.round(w * aspect)
  const W = PAGE_WIDTH_MM[kind]
  const H = W * aspect
  const tex: Texture = { data: new Float32Array(w * h * 3), w, h }
  const L = 236 + 16 * rng()
  const warmth = rng() < 0.75 ? 2 + 14 * rng() : -3 * rng()
  const paper: RGB =
    kind === 'card'
      ? [200 + 45 * rng(), 205 + 40 * rng(), 205 + 45 * rng()]
      : [L, L - 0.4 * warmth - 2 * rng(), L - warmth]
  for (let o = 0; o < tex.data.length; o += 3) tex.data.set(paper, o)
  const v = 25 + 30 * rng()
  const ink: RGB = [v, v + 2 * rng(), v + 8 * rng()]
  const accent = pick(rng, ACCENTS)
  const p = new Painter(tex, w / W)
  if (kind === 'document') documentLayout(p, rng, W, H, ink, accent)
  else if (kind === 'receipt') receiptLayout(p, rng, W, H, ink)
  else cardLayout(p, rng, W, H, ink, accent)

  // Paper: texel grain, fibres along the paper's grain (longer down the page), cloudiness over
  // about 1 cm, and light falling off toward the edges. A card is plastic: less of the first three.
  const grain = kind === 'card' ? 0.3 : 1
  const seed = Math.floor(rng() * 2 ** 31)
  const fibre = valueNoise(seed)
  const cloud = valueNoise(seed ^ 0x5a5a5a5)
  const falloff = 0.03 + 0.07 * rng()
  const mm = W / w
  for (let ty = 0; ty < h; ty++) {
    const ymm = (ty + 0.5) * mm
    const vy = (2 * (ty + 0.5)) / h - 1
    for (let tx = 0; tx < w; tx++) {
      const xmm = (tx + 0.5) * mm
      const vx = (2 * (tx + 0.5)) / w - 1
      let hsh = Math.imul(tx, 0x27d4eb2d) ^ Math.imul(ty, 0x165667b1) ^ seed
      hsh = Math.imul(hsh ^ (hsh >>> 15), 0x85ebca6b)
      hsh = ((hsh ^ (hsh >>> 13)) >>> 0) / 4294967296
      const f =
        1 +
        grain *
          (0.016 * (hsh - 0.5) +
            0.03 * (fibre(xmm / 0.35, ymm / 2.2) - 0.5) +
            0.03 * (cloud(xmm / 9, ymm / 9) - 0.5)) -
        falloff * 0.5 * (vx * vx + vy * vy)
      const o = (ty * w + tx) * 3
      tex.data[o] = (tex.data[o] as number) * f
      tex.data[o + 1] = (tex.data[o + 1] as number) * f
      tex.data[o + 2] = (tex.data[o + 2] as number) * f
    }
  }
  return tex
}
