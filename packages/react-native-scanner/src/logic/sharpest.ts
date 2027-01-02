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
  // The views that count, or will once a sharper one before them fades; the newest first.
  let views: { sharpness: number; tMs: number }[] = []
  return {
    update(sharpness, tMs) {
      let best = 0
      views = [{ sharpness, tMs }, ...views].filter((view) => {
        const faded = view.sharpness * 0.5 ** (Math.max(0, tMs - view.tMs - HOLD_MS) / HALF_LIFE_MS)
        // One that counts no more than a newer one never will again: the older fades first.
        if (!(faded > best)) return false
        best = faded
        return true
      })
      return best
    },
    reset() {
      views = []
    },
  }
}
