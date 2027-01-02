// The refocus rule as a hook, for `DocumentScannerView` and for an app with its own camera screen.

import { useEffect, useMemo, useRef } from 'react'
import { report } from './diagnostics'
import { messageOf } from './errors'
import { createRefocus } from './logic'
import type { ScannerState } from './scanner'

/** Options of `useRefocus`. */
export interface RefocusOptions {
  /** Default true. */
  readonly enabled?: boolean
  /** Whether to ask also as soon as a page is held still, sharp or not, once for each page. Default false. */
  readonly onHold?: boolean
}

/**
 * Asks the camera to focus on the page when a page that is held still stays blurred: after 1.5 s, and every 4 s
 * while it lasts. An autofocus can settle at a wrong distance and stay there. `DocumentScannerView` does this
 * by itself (its `refocus` prop).
 *
 * @param state   The state of `useDocumentScanner`, which needs its `view` option.
 * @param focusAt Makes the camera focus at a point of the view, in its pixels. On the web,
 *                `() => focusAgain(track)` (`@sivefunc/react-native-scanner/web`). When it fails, or finds
 *                nothing, nothing changes: it is asked again. It resolves to false when it could not ask the
 *                camera, which is then not reported as a refocus.
 */
export function useRefocus(
  { failing, viewQuad }: ScannerState,
  focusAt: (x: number, y: number) => Promise<unknown>,
  { enabled = true, onHold = false }: RefocusOptions = {},
): void {
  const rule = useMemo(createRefocus, [])
  const seen = useRef<ScannerState['failing'] | null>(null)
  const latestFocusAt = useRef(focusAt)
  latestFocusAt.current = focusAt
  useEffect(() => {
    // Every detection of a page brings a new array. After a missed one the scanner repeats the last
    // state, array included: the page may be gone, so that neither asks nor counts as blurred.
    if (failing === seen.current) return
    seen.current = failing
    if (!rule.update(failing, performance.now(), onHold) || !enabled || !viewQuad) return
    rule.asked(performance.now())
    const x = viewQuad.reduce((sum, p) => sum + p.x, 0) / 4
    const y = viewQuad.reduce((sum, p) => sum + p.y, 0) / 4
    latestFocusAt.current(x, y).then(
      (asked) => asked !== false && report({ type: 'refocus' }),
      (e: unknown) => report({ type: 'refocus', message: messageOf(e) }),
    )
  }, [rule, failing, viewQuad, enabled, onHold])
}
