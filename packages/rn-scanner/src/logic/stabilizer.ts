// Turns the stream of raw detections into what the UI needs: the latest quad, a smoothed quad to
// draw, and how steady the document has been over the last few detections.

import type { Detection, Point, Quad } from '../types'
import { createOneEuro } from './oneEuro'

/** Options of {@link createStabilizer}. Every field is optional. */
export interface StabilizerOptions {
  /** Number of recent detections that stability is measured over. Default 8. */
  readonly window?: number
  /**
   * How far, as a fraction of the image diagonal, a corner may move between two detections and
   * still count as the same position. Default 0.02. Which corner the detector names TL may change
   * from one detection to the next on a page with no clear top (a blank sheet, a square note), so
   * two quads that differ only in where their corner list starts count as the same.
   */
  readonly tolerance?: number
  /**
   * Width divided by height of the upright image. Normalized coordinates stretch x and y by
   * different pixel amounts, so distances are measured with x scaled by this to be proportional
   * to pixels. Default 3/4 (portrait).
   */
  readonly aspect?: number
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
   * 0..1: the fraction of the last `window` detections whose every corner lies within `tolerance`
   * of the latest one. The latest detection counts, so a steady document reaches 1 only once the
   * window is full (8 detections by default).
   */
  readonly stability: number
}

/** Feeds detections in, in order, and gets the stable state out. */
export interface Stabilizer {
  /**
   * Adds a detection taken at `tMs` (milliseconds, non-decreasing). `d.quad` must already be in
   * the upright image space (normalized 0..1, apply the `InputTransform` first). A detection that
   * is not `found` clears the history, so the next document starts from stability 0.
   */
  push(d: Detection, tMs: number): StableState
  /** Forgets every detection and the smoothing state. */
  reset(): void
}

const NOTHING: StableState = { quad: null, displayQuad: null, stability: 0 }

/**
 * Creates a stabilizer. Defaults: `window` 8 detections, `tolerance` 0.02 of the image diagonal,
 * `aspect` 3/4.
 */
export function createStabilizer(o: StabilizerOptions = {}): Stabilizer {
  const size = Math.max(1, Math.floor(o.window ?? 8))
  const tolerance = o.tolerance ?? 0.02
  const aspect = o.aspect ?? 3 / 4
  const diagonal = Math.hypot(aspect, 1)

  let history: Quad[] = []
  let filters = newFilters()
  /** The last quad fed to the filters, with its corner list aligned to the one before it. */
  let drawn: Quad | null = null

  function newFilters() {
    return Array.from({ length: 8 }, () => createOneEuro())
  }

  /** Distance, as a fraction of the diagonal, between corner i of `a` and corner i + k of `b`. */
  function gap(a: Quad, b: Quad, i: number, k: number): number {
    const p = a[i] as Point
    const q = b[(i + k) % 4] as Point
    return Math.hypot((p.x - q.x) * aspect, p.y - q.y) / diagonal
  }

  /** True when every corner of `a` is within tolerance of `b`'s, for some start of `b`'s list. */
  function near(a: Quad, b: Quad): boolean {
    for (let k = 0; k < 4; k++) {
      let all = true
      for (let i = 0; i < 4 && all; i++) all = gap(a, b, i, k) <= tolerance
      if (all) return true
    }
    return false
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
      if (!d.found) {
        this.reset()
        return NOTHING
      }
      const quad = d.quad
      history.push(quad)
      if (history.length > size) history = history.slice(history.length - size)

      let matches = 0
      for (const q of history) if (near(q, quad)) matches++

      const aligned = drawn === null ? quad : alignTo(drawn, quad)
      drawn = aligned
      const smooth = (i: number): Point => {
        const p = aligned[i] as Point
        const fx = filters[2 * i] as (v: number, t: number) => number
        const fy = filters[2 * i + 1] as (v: number, t: number) => number
        return { x: fx(p.x, tMs), y: fy(p.y, tMs) }
      }
      const displayQuad: Quad = [smooth(0), smooth(1), smooth(2), smooth(3)]
      return { quad, displayQuad, stability: matches / size }
    },
    reset() {
      history = []
      filters = newFilters()
      drawn = null
    },
  }
}
