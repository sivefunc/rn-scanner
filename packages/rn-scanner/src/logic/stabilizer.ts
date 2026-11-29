// Turns the stream of raw detections into what the UI needs: the latest quad, a smoothed quad to
// draw, and how steady the document has been lately. Everything is measured in milliseconds, so
// the same motion gives the same result at any detection rate.

import type { Detection, Point, Quad } from '../types'
import { createOneEuro } from './oneEuro'

/** Options of {@link createStabilizer}. Every field is optional. */
export interface StabilizerOptions {
  /**
   * Milliseconds of recent detections that stability is measured over. Default 600. Keep it no
   * longer than the auto-capture hold (600 ms at the highest sensitivity): before the window has
   * filled, stability is judged on fewer detections.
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
   * Milliseconds over which missed detections are bridged. Default 500. A detection that is not
   * `found` within this of the last one that was keeps the previous state; a found detection
   * more than this after the last one starts afresh. Detections must therefore come at least
   * this often (2 per second by default): slower, stability stays at 0.5 and nothing is captured.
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
   * 0..1: the share of the detections of the last `windowMs` (the latest included) whose every
   * corner lies within `tolerance` of the latest one, counted out of at least 2. A document's
   * first detection gives 0.5, a second one in the same place 1.
   */
  readonly stability: number
}

/** Feeds detections in, in order, and gets the stable state out. */
export interface Stabilizer {
  /**
   * Adds a detection taken at `tMs` (milliseconds, non-decreasing), its quad in the upright image
   * as `decodeHeatmaps` returns it. A detection that is not `found` returns the previous state
   * while it is within `graceMs` of the last found one, and clears everything after that.
   */
  push(d: Detection, tMs: number): StableState
  /** Forgets every detection and the smoothing state. */
  reset(): void
}

const NOTHING: StableState = { quad: null, displayQuad: null, stability: 0 }

/** Fewest detections stability is counted out of, so one detection alone is not "stable". */
const MIN_COUNT = 2

/**
 * Creates a stabilizer. Defaults: `windowMs` 600, `tolerance` 0.02 of the image diagonal,
 * `aspect` 3/4, `graceMs` 500.
 */
export function createStabilizer(o: StabilizerOptions = {}): Stabilizer {
  const windowMs = o.windowMs ?? 600
  const tolerance = o.tolerance ?? 0.02
  const aspect = o.aspect ?? 3 / 4
  const graceMs = o.graceMs ?? 500
  const diagonal = Math.hypot(aspect, 1)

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
      const bridged = last !== NOTHING && tMs - lastFoundMs <= graceMs
      if (!d.found) {
        if (!bridged) clear()
        return last
      }
      if (!bridged) clear()
      lastFoundMs = tMs

      const quad = d.quad
      history.push({ quad, tMs })
      while ((history[0]?.tMs ?? tMs) < tMs - windowMs) history.shift()
      let matches = 0
      for (const h of history) if (near(h.quad, quad)) matches++

      const aligned = drawn === null ? quad : alignTo(drawn, quad)
      drawn = aligned
      const smooth = (i: number): Point => {
        const p = aligned[i] as Point
        const fx = filters[2 * i] as (v: number, t: number) => number
        const fy = filters[2 * i + 1] as (v: number, t: number) => number
        return { x: fx(p.x, tMs), y: fy(p.y, tMs) }
      }
      const displayQuad: Quad = [smooth(0), smooth(1), smooth(2), smooth(3)]
      last = { quad, displayQuad, stability: matches / Math.max(history.length, MIN_COUNT) }
      return last
    },
    reset: clear,
  }
}
