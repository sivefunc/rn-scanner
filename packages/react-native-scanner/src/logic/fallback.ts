// When a detector with a fallback model runs it on camera frames. The web detector's worker uses
// this; the native detector has the same machine in C++ (cpp/FallbackPolicy.hpp), checked against
// the same cases (fallback.test.ts, cpp/tests/fallbackPolicy_test.cpp).

/** Default of `FallbackModel.afterMisses`: about one second at five detections a second. */
export const DEFAULT_FALLBACK_AFTER_MISSES = 5

/**
 * Which model runs on each camera frame of a detector with a fallback. Its state is one flag and
 * one counter; `n` is `afterMisses`.
 *
 * - On the main model: a frame where it finds the page sets the counter to 0. After `n` frames in
 *   a row where it finds nothing, the fallback runs on the same frame (its result is the frame's);
 *   if the fallback finds the page, the next frames go to the fallback, else the counter restarts
 *   from 0, so the fallback runs on one frame in `n` while there is no page in view.
 * - On the fallback: a frame where it finds nothing goes back to the main model (counter 0). After
 *   `n` frames in a row where it finds the page, the main model gets the next frame, with the
 *   counter at `n - 1`: if it finds the page it keeps it; if not, the fallback runs on that same
 *   frame again, so the page does not drop out of view.
 *
 * Allocation-free after creation. Not thread-safe; still images do not use it.
 */
export interface FallbackPolicy {
  /** True when the next frame goes to the fallback model. */
  readonly onFallback: boolean
  /**
   * Reports whether the main model found the page on a frame. Returns true when the fallback must
   * run on the same frame (then report its result with `fallback`).
   */
  main(found: boolean): boolean
  /** Reports whether the fallback model found the page on a frame. */
  fallback(found: boolean): void
}

/**
 * A policy in its initial state: on the main model, counter 0.
 *
 * @param afterMisses `n` above, a whole number of frames, at least 1.
 * @throws RangeError when `afterMisses` is not a whole number of at least 1.
 */
export function createFallbackPolicy(afterMisses: number): FallbackPolicy {
  if (!Number.isInteger(afterMisses) || afterMisses < 1) {
    throw new RangeError('afterMisses must be a whole number of at least 1')
  }
  let onFallback = false
  let count = 0
  return {
    get onFallback() {
      return onFallback
    },
    main(found) {
      if (found) {
        count = 0
        return false
      }
      count += 1
      return count >= afterMisses
    },
    fallback(found) {
      if (!found) {
        onFallback = false
        count = 0
      } else if (!onFallback) {
        onFallback = true
        count = 0
      } else {
        count += 1
        if (count >= afterMisses) {
          onFallback = false
          count = afterMisses - 1
        }
      }
    },
  }
}
