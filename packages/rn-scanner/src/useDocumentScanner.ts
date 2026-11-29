// The headless scanner hook: the state of `createScanner` for a detector's camera frames. No
// camera view and no UI; draw it however the app likes.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { subscribeToResults } from './resultListeners'
import {
  createScanner,
  INITIAL_SCANNER_STATE,
  type ScannerOptions,
  type ScannerState,
} from './scanner'
import type { DocumentDetector } from './specs/DocumentDetector.nitro'

/** What `useDocumentScanner` returns. */
export interface DocumentScanner {
  /** The latest state. */
  readonly state: ScannerState
  /** Forgets the document and the countdown, after a capture for instance. */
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
  detector: DocumentDetector,
  options: ScannerOptions = {},
): DocumentScanner {
  const scanner = useMemo(createScanner, [])
  const [state, setState] = useState(INITIAL_SCANNER_STATE)
  // The latest options, read when a result arrives, so the subscription is made once.
  const latest = useRef(options)
  latest.current = options

  useEffect(
    () =>
      subscribeToResults(detector, (result) => {
        const { state: next, fire } = scanner.push(result, latest.current)
        setState(next)
        if (fire) latest.current.onCapture?.()
      }),
    [detector, scanner],
  )

  const reset = useCallback(() => {
    scanner.reset()
    setState(INITIAL_SCANNER_STATE)
  }, [scanner])

  return { state, reset }
}
