// Turns the stream of raw detections into what the UI needs: the latest quad, a smoothed quad to
// draw, and how steady the document has been lately. Everything is measured in milliseconds, so
// the same motion gives the same result at any detection rate.

import type { Detection, Point, Quad } from '../types'
import { createOneEuro } from './oneEuro'
import { createPace } from './pace'

/** Options of {@link createStabilizer}. Every field is optional. */
export interface StabilizerOptions {
  /**
   * Milliseconds of recent detections that stability is measured over. Default 600. Keep it no
   * longer than the auto-capture hold (600 ms at the highest sensitivity): before the window has
   * filled, stability is judged on the shorter time since the first detection.
   */
  readonly windowMs?: number
  /**
   * How far, as a fraction of the image diagonal, a corner may move and still count as the same
   * position. Default 0.02. Which corner the detector names TL may change from one detection to
   * the next on a page with no clear top (a blank sheet, a square note), so two quads that differ
   * only in where their corner list starts count as the same.
   */
  readonly tolerance?: number
  /**
   * Width divided by height of the upright image. Normalized coordinates stretch x and y by
   * different pixel amounts, so distances are measured with x scaled by this to be proportional
   * to pixels. Default 3/4 (portrait).
   */
  readonly aspect?: number
  /**
   * Milliseconds over which missed detections are bridged, at least. Default 500. A detection
   * that is not `found` within the grace period of the last one that was keeps the previous state;
   * a found detection after more than that starts afresh. The grace period is this or, if more,
   * 2.5 times the median interval between the latest detections, so a slow detector (1 or 2 per
   * second) is bridged as well as a fast one.
   */
  readonly graceMs?: number
}

/** The state after a detection. */
export interface StableState {
  /** The latest detected quad, normalized upright 0..1; null when nothing is detected. */
  readonly quad: Quad | null
  /**
   * `quad` smoothed per coordinate with a One Euro filter, for drawing; null with `quad`. Its
   * corner list starts where the previous one did, so a change of which corner is named TL does
   * not make the drawn quad spin; use `quad` for the document's own corners.
   */
  readonly displayQuad: Quad | null
  /**
   * 0..1: the share of the last `windowMs` (of the time since the first detection, until the
   * window has filled) during which every corner lay within `tolerance` of the latest quad's.
   * Between two detections the distance is taken to change linearly, so a steady motion gives the
   * same value at any detection rate, and a missed detection counts neither way. A document's
   * first detection gives 0.5, a second one in the same place 1.
   */
  readonly stability: number
  /**
   * True when this is the previous state repeated because the detector missed the document (a
   * miss within the grace period): `quad` is the one of the last detection, not of this one.
   * Never act on a stale state as if the document were seen now (capture it, for one).
   */
  readonly stale: boolean
}

/** Feeds detections in, in order, and gets the stable state out. */
export interface Stabilizer {
  /**
   * Adds a detection taken at `tMs` (milliseconds, non-decreasing), its quad in the upright image
   * as `decodeHeatmaps` returns it. A detection that is not `found` returns the previous state,
   * marked `stale`, while it is within the grace period of the last found one, and clears
   * everything after that. Feed every detection, found or not: their times give the rate the
   * grace period is derived from.
   */
  push(d: Detection, tMs: number): StableState
  /** Forgets every detection and the smoothing state. */
  reset(): void
}

const NOTHING: StableState = { quad: null, displayQuad: null, stability: 0, stale: false }

/** Stability of a first detection, which covers no time yet: one detection alone is not "stable". */
const FIRST_STABILITY = 0.5

/**
 * Creates a stabilizer. Defaults: `windowMs` 600, `tolerance` 0.02 of the image diagonal,
 * `aspect` 3/4, `graceMs` 500 (a floor).
 */
export function createStabilizer(o: StabilizerOptions = {}): Stabilizer {
  const windowMs = o.windowMs ?? 600
  const tolerance = o.tolerance ?? 0.02
  const aspect = o.aspect ?? 3 / 4
  const graceMs = o.graceMs ?? 500
  const diagonal = Math.hypot(aspect, 1)
  const pace = createPace(graceMs)

  let history: { quad: Quad; tMs: number }[] = []
  let filters = newFilters()
  /** The last quad fed to the filters, with its corner list aligned to the one before it. */
  let drawn: Quad | null = null
  let last: StableState = NOTHING
  let lastFoundMs = 0

  function newFilters() {
    return Array.from({ length: 8 }, () => createOneEuro())
  }

  function clear() {
    history = []
    filters = newFilters()
    drawn = null
    last = NOTHING
  }

  /** Distance, as a fraction of the diagonal, between corner i of `a` and corner i + k of `b`. */
  function gap(a: Quad, b: Quad, i: number, k: number): number {
    const p = a[i] as Point
    const q = b[(i + k) % 4] as Point
    return Math.hypot((p.x - q.x) * aspect, p.y - q.y) / diagonal
  }

  /** Largest corner distance between `a` and `b`, for the start of `b`'s list that minimizes it. */
  function distance(a: Quad, b: Quad): number {
    let best = Number.POSITIVE_INFINITY
    for (let k = 0; k < 4; k++) {
      const worst = Math.max(gap(a, b, 0, k), gap(a, b, 1, k), gap(a, b, 2, k), gap(a, b, 3, k))
      best = Math.min(best, worst)
    }
    return best
  }

  /**
   * Milliseconds of [max(ta, from), tb] during which the distance, going linearly from `ea` at
   * `ta` to `eb` at `tb`, is within tolerance.
   */
  function nearTime(ta: number, ea: number, tb: number, eb: number, from: number): number {
    if (tb <= ta || tb <= from) return 0
    if (ta < from) {
      ea += ((eb - ea) * (from - ta)) / (tb - ta)
      ta = from
    }
    const inA = ea <= tolerance
    const inB = eb <= tolerance
    if (inA === inB) return inA ? tb - ta : 0
    // Where the distance crosses the tolerance, as a fraction of the way from ta to tb.
    const cross = (tolerance - ea) / (eb - ea)
    return (tb - ta) * (inA ? cross : 1 - cross)
  }

  /** `q` with its corner list started where it best matches `ref`. */
  function alignTo(ref: Quad, q: Quad): Quad {
    let best = 0
    let bestSum = Number.POSITIVE_INFINITY
    for (let k = 0; k < 4; k++) {
      const sum = gap(ref, q, 0, k) + gap(ref, q, 1, k) + gap(ref, q, 2, k) + gap(ref, q, 3, k)
      if (sum < bestSum) {
        best = k
        bestSum = sum
      }
    }
    return [0, 1, 2, 3].map((i) => q[(i + best) % 4]) as unknown as Quad
  }

  return {
    push(d, tMs) {
      const grace = pace.observe(tMs)
      const bridged = last !== NOTHING && tMs - lastFoundMs <= grace
      if (!d.found) {
        if (!bridged) clear()
        return bridged ? { ...last, stale: true } : last
      }
      if (!bridged) clear()
      lastFoundMs = tMs

      const quad = d.quad
      const from = tMs - windowMs
      history.push({ quad, tMs })
      // One detection at or before the window start is kept, so the window is covered from there.
      while ((history[1]?.tMs ?? tMs) <= from && history.length > 1) history.shift()
      let near = 0
      let prev: { tMs: number; e: number } | null = null
      for (const h of history) {
        const e = distance(h.quad, quad)
        if (prev !== null) near += nearTime(prev.tMs, prev.e, h.tMs, e, from)
        prev = { tMs: h.tMs, e }
      }
      const covered = tMs - Math.max(history[0]?.tMs ?? tMs, from)

      const aligned = drawn === null ? quad : alignTo(drawn, quad)
      drawn = aligned
      const smooth = (i: number): Point => {
        const p = aligned[i] as Point
        const fx = filters[2 * i] as (v: number, t: number) => number
        const fy = filters[2 * i + 1] as (v: number, t: number) => number
        return { x: fx(p.x, tMs), y: fy(p.y, tMs) }
      }
      const displayQuad: Quad = [smooth(0), smooth(1), smooth(2), smooth(3)]
      last = {
        quad,
        displayQuad,
        stability: covered > 0 ? Math.min(1, near / covered) : FIRST_STABILITY,
        stale: false,
      }
      return last
    },
    reset: clear,
  }
}
