// Connects a scanner to a detector's results: the part of `useDocumentScanner` that is not React.

import { report } from './diagnostics'
import { measureQuadIn, visibleRegion } from './logic'
import { createScanLog } from './logic/summary'
import { resultError } from './resultError'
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
 * The region each detector measures against, as the last scanner connected to it set it. Kept per
 * detector, not per scanner: several may share one, at once or one after another. A detector that
 * is not here still measures against the whole frame.
 */
const regions = new WeakMap<object, Rect>()

/**
 * Feeds `detector`'s results to `scanner` and hands every new state to `setState`; runs
 * `onCapture` of `options()` when a countdown completes and tells the scanner how that capture
 * ended. Returns the function that stops the results. The body of `useDocumentScanner`'s effect,
 * without React or native types, so it is tested with Bun. A capture still running when this
 * stops (the detector changed, the component unmounted) still ends: the scanner outlives the
 * subscription and must not stay `capturing`. A throw or a rejection of `onCapture` counts as a
 * failed capture and is not reported (the app's own promise has the error).
 *
 * Scanners that share a detector each judge the page against their own view. The detector itself
 * has one visible region, the last one set: brightness, and what a model with `crop:
 * 'visible-preview'` sees, follow that one.
 *
 * Stopping it reports how the scan went (`scan-ended`, diagnostics.ts), once the capture still running has ended, so
 * that it counts. Each detector a scanner looks through has a report of its own.
 */
export function connectScanner(
  scanner: Scanner,
  detector: ResultSource,
  options: () => ScannerOptions,
  setState: (state: ScannerState) => void,
): () => void {
  const log = createScanLog(performance.now())
  let capturing = false
  let stoppedMs: number | null = null
  const reportEnd = () => {
    if (stoppedMs !== null && !capturing) report({ type: 'scan-ended', ...log.summary(stoppedMs) })
  }
  const stop = subscribeToResults(detector, (result) => {
    // The part of the frame the preview shows, so a page cut off by its edge is `partial`. It
    // follows the view and the frame size, which only the first result tells.
    const { view } = options()
    const region =
      view && view.width > 0 && view.height > 0
        ? visibleRegion(result.frame, view, view.mode, view.preview)
        : WHOLE_FRAME
    const applied = regions.get(detector) ?? WHOLE_FRAME
    const usable = region.w > 0 && region.h > 0
    if (usable && !sameRect(region, applied)) {
      detector.setVisibleRegion(region)
      regions.set(detector, region)
    }
    // Measured again against this scanner's own region: the frame may have been measured against
    // another's, or before this one was set. Not needed while every region is the whole frame.
    const { quad, frame } = result
    const measured =
      usable && quad && !(sameRect(region, WHOLE_FRAME) && sameRect(applied, WHOLE_FRAME))
        ? { ...result, metrics: measureQuadIn(quad, frame.width / frame.height, region) }
        : result
    const { state: next, fire, ticket } = scanner.push(measured, options())
    setState(next)
    const { guidance, autoCapture } = next
    // Waiting for the model is not looking at frames.
    if (result.error === undefined || resultError(result)) {
      log.update(result, { guidance, capture: autoCapture.state }, performance.now())
    }
    if (!fire) return
    let outcome: Promise<unknown>
    try {
      outcome = Promise.resolve(options().onCapture?.())
    } catch (e) {
      outcome = Promise.reject(e)
    }
    capturing = true
    const ended = (taken: boolean) => {
      capturing = false
      log.captured(taken)
      setState(scanner.done(ticket, taken))
      reportEnd()
    }
    outcome.then(
      () => ended(true),
      () => ended(false),
    )
  })
  return () => {
    stop()
    stoppedMs = performance.now()
    reportEnd()
  }
}
