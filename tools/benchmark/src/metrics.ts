// Accuracy metrics of the benchmark: the Jaccard index of SmartDoc 2015 Challenge 1 and the corner
// error, plus their aggregation over a run. Plain geometry, no dependency.
//
// SmartDoc's protocol ("ICDAR2015 Competition on Smartphone Document Capture and OCR (SmartDoc)",
// section on Challenge 1): both quadrilaterals are mapped into the document's own frame by the
// homography that takes the ground truth to the document's rectangle, and the Jaccard index is
// taken there. A prediction is thus judged in document units, whatever the perspective of the
// frame.

/** A point in pixels: x right, y down. */
export interface Pt {
  readonly x: number
  readonly y: number
}

/** A quadrilateral in pixels, corners TL, TR, BR, BL of the document itself. */
export type Quad4 = readonly [Pt, Pt, Pt, Pt]

/** A 3x3 matrix, row-major: `[h00, h01, h02, h10, h11, h12, h20, h21, h22]`. */
export type Mat3 = readonly [number, number, number, number, number, number, number, number, number]

/**
 * The homography that maps each corner of `from` to the same corner of `to`, with h22 = 1: the
 * 8x8 direct linear transform, solved by Gauss–Jordan elimination with partial pivoting.
 *
 * @throws when the corners are degenerate (three on a line).
 */
export function homography(from: Quad4, to: Quad4): Mat3 {
  // The augmented 8x9 system, row-major. Each corner gives two rows:
  // [x y 1 0 0 0 -X*x -X*y | X] and [0 0 0 x y 1 -Y*x -Y*y | Y].
  const m = new Float64Array(8 * 9)
  const at = (r: number, c: number) => m[r * 9 + c] ?? 0
  for (let i = 0; i < 4; i++) {
    const { x, y } = from[i] as Pt
    const { x: X, y: Y } = to[i] as Pt
    m.set([x, y, 1, 0, 0, 0, -X * x, -X * y, X], 2 * i * 9)
    m.set([0, 0, 0, x, y, 1, -Y * x, -Y * y, Y], (2 * i + 1) * 9)
  }
  for (let col = 0; col < 8; col++) {
    let pivot = col
    for (let r = col + 1; r < 8; r++) {
      if (Math.abs(at(r, col)) > Math.abs(at(pivot, col))) pivot = r
    }
    if (Math.abs(at(pivot, col)) < 1e-12) throw new Error('homography: degenerate corners')
    if (pivot !== col) {
      const row = m.slice(pivot * 9, pivot * 9 + 9)
      m.copyWithin(pivot * 9, col * 9, col * 9 + 9)
      m.set(row, col * 9)
    }
    for (let r = 0; r < 8; r++) {
      const f = r === col ? 0 : at(r, col) / at(col, col)
      if (f === 0) continue
      for (let c = col; c < 9; c++) m[r * 9 + c] = at(r, c) - f * at(col, c)
    }
  }
  const h = (i: number) => at(i, 8) / at(i, i)
  return [h(0), h(1), h(2), h(3), h(4), h(5), h(6), h(7), 1]
}

/** The homogeneous divisor of `p` under `h`: its sign tells which side of the horizon `p` is. */
const divisor = (h: Mat3, p: Pt) => h[6] * p.x + h[7] * p.y + h[8]

/** `p` mapped by `h`. */
function applyH(h: Mat3, p: Pt): Pt {
  const w = divisor(h, p)
  return { x: (h[0] * p.x + h[1] * p.y + h[2]) / w, y: (h[3] * p.x + h[4] * p.y + h[5]) / w }
}

/** Signed area (shoelace): positive when the vertices turn clockwise on screen (y down). */
function signedArea(poly: readonly Pt[]): number {
  let s = 0
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i] as Pt
    const b = poly[(i + 1) % poly.length] as Pt
    s += a.x * b.y - b.x * a.y
  }
  return s / 2
}

/** Area of a simple polygon, either winding (shoelace formula, absolute value). */
export function polygonArea(poly: readonly Pt[]): number {
  return Math.abs(signedArea(poly))
}

/**
 * The part of `subject` inside the convex polygon `clip` (Sutherland–Hodgman). `clip` may wind
 * either way; `subject` must be convex too for the result to be exact.
 */
export function clipConvex(subject: readonly Pt[], clip: readonly Pt[]): Pt[] {
  const orientation = Math.sign(signedArea(clip))
  let out: Pt[] = [...subject]
  for (let i = 0; i < clip.length && out.length > 0; i++) {
    const a = clip[i] as Pt
    const b = clip[(i + 1) % clip.length] as Pt
    // > 0 inside: the side of edge a->b where the rest of the clip polygon lies.
    const side = (p: Pt) => orientation * ((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x))
    const input = out
    out = []
    for (let j = 0; j < input.length; j++) {
      const p = input[j] as Pt
      const q = input[(j + 1) % input.length] as Pt
      const sp = side(p)
      const sq = side(q)
      if (sp >= 0) out.push(p)
      if (sp >= 0 !== sq >= 0) {
        const t = sp / (sp - sq)
        out.push({ x: p.x + t * (q.x - p.x), y: p.y + t * (q.y - p.y) })
      }
    }
  }
  return out
}

/**
 * The Jaccard index of SmartDoc 2015 Challenge 1: `pred` is mapped through the homography that
 * takes `gt` to the rectangle (0,0) (docW,0) (docW,docH) (0,docH), and compared with that
 * rectangle. 0 when `pred` is null, and when a predicted corner lies on or beyond the horizon of
 * that homography (the mapped prediction is then unbounded).
 *
 * @param pred The predicted quad in pixels, or null when the detector found none.
 * @param gt The annotated quad in pixels, corners in the document's own order.
 * @param docW Width of the document in its own units (SmartDoc's `model_width`).
 * @param docH Height of the document in the same units.
 * @returns 0..1.
 */
export function jaccardSmartDoc(pred: Quad4 | null, gt: Quad4, docW: number, docH: number): number {
  if (pred === null) return 0
  const target: Quad4 = [
    { x: 0, y: 0 },
    { x: docW, y: 0 },
    { x: docW, y: docH },
    { x: 0, y: docH },
  ]
  // Solved with the annotated TL at the origin: it maps to (0, 0), so h22 of that homography is
  // never 0, which `homography` cannot represent. In the image's own coordinates it is 0 when the
  // horizon passes through the image's (0, 0), for example for (8,8) (16,8) (16,16) (8,12).
  const origin = gt[0]
  const shift = (p: Pt): Pt => ({ x: p.x - origin.x, y: p.y - origin.y })
  const h = homography(gt.map(shift) as unknown as Quad4, target)
  // The annotated TL is the origin, where the divisor is h22 = 1: the near side is the positive one.
  if (pred.some((p) => !(divisor(h, shift(p)) > 0))) return 0
  const mapped = pred.map((p) => applyH(h, shift(p)))
  const inter = polygonArea(clipConvex(mapped, target))
  const union = polygonArea(mapped) + docW * docH - inter
  return union > 0 ? inter / union : 0
}

/**
 * Mean distance between each predicted corner and its annotated corner, as a percentage of the
 * image diagonal. Corners are paired by place, not by name: of the four ways to start the
 * annotated quad (keeping its order), the closest is used. A detector names corners by their
 * place in the image (see `Quad` in the library), while datasets name the page's own corners, so
 * a page turned a quarter turn would otherwise count every corner as wrong.
 *
 * @param pred The predicted quad in pixels.
 * @param gt The annotated quad in pixels.
 * @param imgW Image width in pixels.
 * @param imgH Image height in pixels.
 */
export function cornerErrorPct(pred: Quad4, gt: Quad4, imgW: number, imgH: number): number {
  let best = Number.POSITIVE_INFINITY
  for (let shift = 0; shift < 4; shift++) {
    let sum = 0
    for (let i = 0; i < 4; i++) {
      const p = pred[i] as Pt
      const g = gt[(i + shift) % 4] as Pt
      sum += Math.hypot(p.x - g.x, p.y - g.y)
    }
    best = Math.min(best, sum)
  }
  return (best / 4 / Math.hypot(imgW, imgH)) * 100
}

/**
 * `quad`, clockwise on screen, started at its corner nearest the image's top left (smallest
 * x + y): its corners named by place, TL, TR, BR, BL, as the built-in models name them. A page
 * turned close to 45 degrees has two corners almost as near, and either may come first.
 */
export function byPlace(quad: Quad4): Quad4 {
  const sums = quad.map((p) => p.x + p.y)
  const tl = sums.indexOf(Math.min(...sums))
  return [0, 1, 2, 3].map((i) => quad[(tl + i) % 4] as Pt) as unknown as Quad4
}

/**
 * Mean distance between each predicted corner and the annotated corner at the same place
 * (`byPlace`), as a percentage of the image diagonal. Unlike `cornerErrorPct`, a prediction whose
 * corners are named from another corner counts as wrong: model:check's smoke uses it, so that a
 * manifest that reads the model's corners in a turned order fails.
 *
 * @param pred The predicted quad in pixels, corners as the detector named them.
 * @param gt The annotated quad in pixels, clockwise on screen, starting at any corner.
 * @param imgW Image width in pixels.
 * @param imgH Image height in pixels.
 */
export function cornerErrorByPlacePct(pred: Quad4, gt: Quad4, imgW: number, imgH: number): number {
  const placed = byPlace(gt)
  let sum = 0
  for (let i = 0; i < 4; i++) {
    const p = pred[i] as Pt
    const g = placed[i] as Pt
    sum += Math.hypot(p.x - g.x, p.y - g.y)
  }
  return (sum / 4 / Math.hypot(imgW, imgH)) * 100
}

/** The scores of one frame, as the aggregation reads them. */
export interface FrameScore {
  /** Group the frame's JI is averaged in (SmartDoc's background, or the synthetic background). */
  readonly background: string
  /** False for a scene with no document (synthetic set): it only counts for false positives. */
  readonly hasDocument: boolean
  /** Whether the detector reported a quad. */
  readonly found: boolean
  /** Jaccard index, 0 when nothing was found; null for a scene with no document. */
  readonly ji: number | null
  /** Corner error in % of the diagonal; null when nothing was found or there is no document. */
  readonly cornerErrPct: number | null
}

/** What `aggregate` computes over a run. */
export interface Aggregate {
  /** Frames with a document. */
  frames: number
  /** Frames with a document where the detector reported a quad. */
  found: number
  /** Mean JI over the frames with a document, a frame without a quad counting 0. */
  meanJI: number
  /** `meanJI` per background. */
  meanJIByBackground: Record<string, number>
  /** Percentiles of the corner error over the frames with a document and a quad. */
  cornerErrPct: { p50: number; p95: number }
  /** Scenes with no document where a quad was reported, over those scenes; null without any. */
  falsePositiveRate: number | null
}

/**
 * Percentile `p` (0..100) of `values`, linear between the closest ranks; NaN when empty.
 * `Infinity` is a value like any other (`model:check` counts a missed page as it).
 */
export function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) return Number.NaN
  const sorted = [...values].sort((a, b) => a - b)
  const rank = (p / 100) * (sorted.length - 1)
  const lo = sorted[Math.floor(rank)] ?? Number.NaN
  const hi = sorted[Math.ceil(rank)] ?? Number.NaN
  // Equal ranks as they are: between two infinities the difference would be NaN.
  return lo === hi ? lo : lo + (hi - lo) * (rank - Math.floor(rank))
}

/** Aggregates the per-frame scores of a run. */
export function aggregate(rows: readonly FrameScore[]): Aggregate {
  const docs = rows.filter((r) => r.hasDocument)
  const empty = rows.filter((r) => !r.hasDocument)
  const mean = (xs: readonly number[]) => xs.reduce((s, x) => s + x, 0) / xs.length
  const groups = new Map<string, number[]>()
  for (const r of docs) {
    const g = groups.get(r.background) ?? []
    g.push(r.ji ?? 0)
    groups.set(r.background, g)
  }
  const errors = docs.flatMap((r) => (r.cornerErrPct === null ? [] : [r.cornerErrPct]))
  return {
    frames: docs.length,
    found: docs.filter((r) => r.found).length,
    meanJI: mean(docs.map((r) => r.ji ?? 0)),
    meanJIByBackground: Object.fromEntries(
      [...groups.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => [k, mean(v)]),
    ),
    cornerErrPct: { p50: percentile(errors, 50), p95: percentile(errors, 95) },
    falsePositiveRate:
      empty.length === 0 ? null : empty.filter((r) => r.found).length / empty.length,
  }
}

/** What `aggregateGroups` computes for one group of frames. */
export interface GroupAggregate {
  /** Frames with a document in the group. */
  frames: number
  /** Of those, frames where the detector reported a quad. */
  found: number
  /** Mean JI over the group's frames, a frame without a quad counting 0. */
  meanJI: number
}

/**
 * `found` and mean JI per group (the `sizes` and `cut` datasets report one per page size and pose
 * or cut share), in the order the groups first appear. Frames with no document are left out.
 */
export function aggregateGroups(
  rows: readonly (FrameScore & { readonly group: string })[],
): Record<string, GroupAggregate> {
  const out = new Map<string, { frames: number; found: number; jiSum: number }>()
  for (const r of rows) {
    if (!r.hasDocument) continue
    const g = out.get(r.group) ?? { frames: 0, found: 0, jiSum: 0 }
    g.frames++
    if (r.found) g.found++
    g.jiSum += r.ji ?? 0
    out.set(r.group, g)
  }
  return Object.fromEntries(
    [...out.entries()].map(([k, g]) => [
      k,
      { frames: g.frames, found: g.found, meanJI: g.jiSum / g.frames },
    ]),
  )
}

/**
 * The 95 % confidence interval of a share of `k` in `n` (Wilson's score interval): where the share
 * over all pictures of this kind probably is. It holds near 0 and 1, where the usual one does not.
 */
export function wilson(k: number, n: number): [low: number, high: number] {
  const z = 1.959964 // the normal distribution's 97.5 % point
  const p = k / n
  const center = p + (z * z) / (2 * n)
  const half = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))
  const scale = 1 + (z * z) / n
  return [Math.max(0, (center - half) / scale), Math.min(1, (center + half) / scale)]
}

/**
 * The best and the worst rank each interval may have: after those that lie wholly above it, and
 * before those that lie wholly below it. Models the data cannot tell apart share ranks.
 */
export function rankSpreads(
  intervals: readonly (readonly [number, number])[],
): [best: number, worst: number][] {
  return intervals.map(([low, high]) => [
    1 + intervals.filter((o) => o[0] > high).length,
    intervals.filter((o) => o[1] >= low).length,
  ])
}
