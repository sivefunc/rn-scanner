// The headless scanner hook: the state of `createScanner` for a detector's camera frames. No
// camera view and no UI; draw it however the app likes.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { connectScanner } from './connectScanner'
import {
  createScanner,
  INITIAL_SCANNER_STATE,
  type ScannerOptions,
  type ScannerState,
} from './scanner'
import type { DocumentDetector } from './specs/DocumentDetector.nitro'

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
   * stays `paused` until this is called (unless `autoCapture.rearmAfterMs` is set). A capture
   * still running when this is called no longer changes `autoCapture` when it ends.
   */
  reset(): void
  /**
   * Pauses auto-capture as after an automatic capture, for a page the app took by itself (a
   * manual capture), so the page left in view is not taken again; `reset` re-arms it. With
   * `autoCapture.rearmAfterMs` it re-arms by itself after that time. Does nothing while an
   * automatic capture runs.
   */
  pause(): void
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

  // A state set after unmount is ignored by React.
  useEffect(
    () => connectScanner(scanner, detector, () => latest.current, setState),
    [detector, scanner],
  )

  const reset = useCallback(() => {
    scanner.reset()
    setState(INITIAL_SCANNER_STATE)
  }, [scanner])

  const pause = useCallback(() => setState(scanner.pause()), [scanner])
  return { state, reset, pause }
}
