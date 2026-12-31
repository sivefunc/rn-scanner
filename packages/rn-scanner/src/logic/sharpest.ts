// The sharpest recent view of the page. How sharp a page can look depends on what is on it: of 350 varied
// photos of pages, 90 % measured between 450 and 6,600. So a fixed limit misses most blur, and a page is
// also compared with itself. MakeACopy shows its user the same comparison (`FocusQualityMeter.java`,
// halving in 10 s); refusing a capture for it is this library's own rule.

/**
 * How long the sharpest view counts in full, milliseconds: longer than `createRefocus` waits before it asks
 * the camera, so that a page only a little under the limit is still asked for.
 */
const HOLD_MS = 3000
/**
 * Time in which it then counts half, milliseconds. It bounds the mistakes: a page with little on it, put in
 * the place of a full one, counts as blurred for some seconds, not for good.
 */
const HALF_LIFE_MS = 3000

/** Remembers the sharpest view of the page in front of the camera; see {@link createSharpest}. */
export interface Sharpest {
  /** Notes the `sharpness` of a view at `tMs` (milliseconds, non-decreasing), and gives the sharpest so far. */
  update(sharpness: number, tMs: number): number
  /** Forgets it: another page follows. */
  reset(): void
}

/** Creates the memory, empty. A sharpness that is not a number is ignored. */
export function createSharpest(): Sharpest {
  let best = 0
  let bestMs = 0
  return {
    update(sharpness, tMs) {
      const faded = best * 0.5 ** (Math.max(0, tMs - bestMs - HOLD_MS) / HALF_LIFE_MS)
      if (!(sharpness >= faded)) return faded
      best = sharpness
      bestMs = tMs
      return best
    },
    reset() {
      best = 0
    },
  }
}
