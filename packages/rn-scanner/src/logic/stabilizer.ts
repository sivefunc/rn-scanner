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
   * still count as the same position. Default 0.02.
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
  /** `quad` smoothed per coordinate with a One Euro filter, for drawing; null with `quad`. */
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

  function newFilters() {
    return Array.from({ length: 8 }, () => createOneEuro())
  }

  function near(a: Quad, b: Quad): boolean {
    for (let i = 0; i < 4; i++) {
      const p = a[i] as Point
      const q = b[i] as Point
      if (Math.hypot((p.x - q.x) * aspect, p.y - q.y) / diagonal > tolerance) return false
    }
    return true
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

      const smooth = (i: number): Point => {
        const p = quad[i] as Point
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
    },
  }
}
