// Connects a scanner to a detector's results: the part of `useDocumentScanner` that is not React.

import { visibleRegion } from './logic'
import { subscribeToResults } from './resultListeners'
import type { Scanner, ScannerInput, ScannerOptions, ScannerState } from './scanner'
import type { Rect } from './types'

/** What `connectScanner` needs of a detector (`ScannerDetector`, without the native types). */
export interface ResultSource {
  setOnResult(onResult: (result: ScannerInput) => void): void
  setVisibleRegion(region: Rect): void
}

const WHOLE_FRAME: Rect = { x: 0, y: 0, w: 1, h: 1 }

const sameRect = (a: Rect, b: Rect) =>
  Math.abs(a.x - b.x) + Math.abs(a.y - b.y) + Math.abs(a.w - b.w) + Math.abs(a.h - b.h) < 1e-6

/**
 * Feeds `detector`'s results to `scanner` and hands every new state to `setState`; runs
 * `onCapture` of `options()` when a countdown completes and tells the scanner how that capture
 * ended. Returns the function that stops the results. The body of `useDocumentScanner`'s effect,
 * without React or native types, so it is tested with Bun. A capture still running when this
 * stops (the detector changed, the component unmounted) still ends: the scanner outlives the
 * subscription and must not stay `capturing`. A throw or a rejection of `onCapture` counts as a
 * failed capture and is not reported (the app's own promise has the error).
 */
export function connectScanner(
  scanner: Scanner,
  detector: ResultSource,
  options: () => ScannerOptions,
  setState: (state: ScannerState) => void,
): () => void {
  // What the detector measures against; it starts as the whole frame.
  let applied = WHOLE_FRAME
  return subscribeToResults(detector, (result) => {
    // The part of the frame the preview shows, so a page cut off by its edge is `partial`. It
    // follows the view and the frame size, which only the first result tells; that result
    // itself was measured against the whole frame.
    const { view } = options()
    const region =
      view && view.width > 0 && view.height > 0
        ? visibleRegion(result.frame, view, view.mode, result.frame.mirrored, view.preview)
        : WHOLE_FRAME
    if (!sameRect(region, applied) && region.w > 0 && region.h > 0) {
      detector.setVisibleRegion(region)
      applied = region
    }
    const { state: next, fire, ticket } = scanner.push(result, options())
    setState(next)
    if (!fire) return
    // Taken when `onCapture` returns or its promise resolves; failed when it throws or rejects.
    let outcome: Promise<unknown>
    try {
      outcome = Promise.resolve(options().onCapture?.())
    } catch (e) {
      outcome = Promise.reject(e)
    }
    outcome.then(
      () => setState(scanner.done(ticket, true)),
      () => setState(scanner.done(ticket, false)),
    )
  })
}
