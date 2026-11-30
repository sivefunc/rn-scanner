// The headless scanner hook: the state of `createScanner` for a detector's camera frames. No
// camera view and no UI; draw it however the app likes.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { visibleRegion } from './logic'
import { subscribeToResults } from './resultListeners'
import {
  createScanner,
  INITIAL_SCANNER_STATE,
  type ScannerOptions,
  type ScannerState,
} from './scanner'
import type { DocumentDetector } from './specs/DocumentDetector.nitro'
import type { Rect } from './types'

const WHOLE_FRAME: Rect = { x: 0, y: 0, w: 1, h: 1 }

const sameRect = (a: Rect, b: Rect) =>
  Math.abs(a.x - b.x) + Math.abs(a.y - b.y) + Math.abs(a.w - b.w) + Math.abs(a.h - b.h) < 1e-6

/**
 * What the scanner needs of a detector: its camera results and the visible region. A
 * `DocumentDetector`, native or web.
 */
export type ScannerDetector = Pick<DocumentDetector, 'setOnResult' | 'setVisibleRegion'>

/** What `useDocumentScanner` returns. */
export interface DocumentScanner {
  /** The latest state. */
  readonly state: ScannerState
  /**
   * Forgets the document and the countdown. Re-arms auto-capture: after an automatic capture it
   * stays `paused` until this is called (unless `autoCapture.rearmAfterMs` is set).
   */
  reset(): void
}

/**
 * The scanner state for a detector's camera frames: where the document is, how steady, what to
 * tell the user, and auto-capture. Results arrive at the detection rate and each one re-renders
 * the component. Pass the `detector` of `useDocumentDetector` (any number of hooks may share
 * it). Keep `options.quality`, when it is an object, and `options.view` stable (a module
 * constant or `useMemo`) if re-rendering must not repeat work; the scanner reads the latest
 * options on every result, so changing them is cheap and takes effect at the next one.
 */
export function useDocumentScanner(
  detector: ScannerDetector,
  options: ScannerOptions = {},
): DocumentScanner {
  const scanner = useMemo(createScanner, [])
  const [state, setState] = useState(INITIAL_SCANNER_STATE)
  // The latest options, read when a result arrives, so the subscription is made once.
  const latest = useRef(options)
  latest.current = options

  useEffect(() => {
    let active = true
    // The capture `onCapture` started has finished: pause or cool down (see `rearmAfterMs`).
    const finished = () => {
      if (active) setState(scanner.done())
    }
    // What the detector measures against; it starts as the whole frame.
    let applied = WHOLE_FRAME
    const unsubscribe = subscribeToResults(detector, (result) => {
      // The part of the frame the preview shows, so a page cut off by its edge is `partial`. It
      // follows the view and the frame size, which only the first result tells; that result
      // itself was measured against the whole frame.
      const { view } = latest.current
      const region =
        view && view.width > 0 && view.height > 0
          ? visibleRegion(result.frame, view, view.mode, result.frame.mirrored, view.preview)
          : WHOLE_FRAME
      if (!sameRect(region, applied) && region.w > 0 && region.h > 0) {
        detector.setVisibleRegion(region)
        applied = region
      }
      const { state: next, fire } = scanner.push(result, latest.current)
      setState(next)
      if (fire) Promise.resolve(latest.current.onCapture?.()).then(finished, finished)
    })
    return () => {
      active = false
      unsubscribe()
    }
  }, [detector, scanner])

  const reset = useCallback(() => {
    scanner.reset()
    setState(INITIAL_SCANNER_STATE)
  }, [scanner])

  return { state, reset }
}
