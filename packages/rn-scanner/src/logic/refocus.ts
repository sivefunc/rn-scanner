// When to ask the camera to focus again. Continuous autofocus can settle at a wrong distance, report
// that it is focused and stay there while nothing in the scene moves: the page is found and held
// still, but never sharp enough to capture (seen on a Galaxy A07, tools/benchmark/README.md,
// "Captures"). Other scanners focus where the user taps (FairScan, CameraPreview.kt) or on the
// center before every photo (MakeACopy, CameraFragment.java `captureImage`); asking only when the
// measured sharpness stays low is this library's own rule.

import type { Guidance } from './guidance'

/**
 * How long a still page must stay blurred before the first request, milliseconds: longer than a
 * camera that works takes to focus by itself after it starts.
 */
const BLURRED_MS = 1500
/** Time between two requests, milliseconds: a focus scan takes about a second, and has to settle. */
const RETRY_MS = 4000

/** Watches the scanner's states; see {@link createRefocus}. */
export interface Refocus {
  /**
   * Notes the problems of a new detection (`ScannerState.failing`) at `tMs` (milliseconds,
   * non-decreasing). True when the camera should focus on the page now, until `asked` is called.
   */
  update(failing: readonly Guidance[], tMs: number): boolean
  /** Notes that the camera was asked at `tMs`: the next request is due 4 s later at the earliest. */
  asked(tMs: number): void
}

/**
 * Creates the rule: true once the page has been `blurred` for 1.5 s without moving, then every 4 s
 * while it stays so. Blur of a page that moves is not the lens's fault and does not count.
 */
export function createRefocus(): Refocus {
  let since: number | null = null
  let askedMs = Number.NEGATIVE_INFINITY
  return {
    update(failing, tMs) {
      const still = !failing.includes('moving') && !failing.includes('hold-still')
      if (!still || !failing.includes('blurred')) {
        since = null
        return false
      }
      since ??= tMs
      return tMs - since >= BLURRED_MS && tMs - askedMs >= RETRY_MS
    },
    asked(tMs) {
      askedMs = tMs
    },
  }
}
