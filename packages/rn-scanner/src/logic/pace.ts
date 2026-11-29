// The detection rate as seen by the decision layer. A fixed grace period in milliseconds works at
// 5 to 30 detections per second but never bridges anything on a phone that manages 1 or 2; the
// gap to bridge has to grow with the interval between detections.

/** A grace period is at least this many times the usual interval between detections. */
const GRACE_FACTOR = 2.5

/** How many of the latest intervals the median is taken over. */
const SAMPLES = 9

/** Watches the times at which updates arrive. */
export interface Pace {
  /**
   * Notes an update at `tMs` and returns the grace period, in milliseconds, for the gap that ends
   * at it: `GRACE_FACTOR` times the median of the earlier intervals, and never less than the
   * floor. The median ignores a stray long gap (the app was in the background, say). With no
   * earlier interval yet, the floor.
   */
  observe(tMs: number): number
  /** Forgets the intervals. */
  reset(): void
}

/** Creates a {@link Pace} whose grace period is never below `floorMs`. */
export function createPace(floorMs: number): Pace {
  let gaps: number[] = []
  let last: number | null = null
  return {
    observe(tMs) {
      const sorted = [...gaps].sort((a, b) => a - b)
      const median = sorted[sorted.length >> 1] ?? 0
      if (last !== null && tMs > last) {
        gaps.push(tMs - last)
        if (gaps.length > SAMPLES) gaps.shift()
      }
      last = tMs
      return Math.max(floorMs, GRACE_FACTOR * median)
    },
    reset() {
      gaps = []
      last = null
    },
  }
}
