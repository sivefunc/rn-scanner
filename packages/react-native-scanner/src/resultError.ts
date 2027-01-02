// Which errors of a detection the scanner view reports to the app.

import type { ScannerErrorCode } from './errors'

/**
 * `FrameResult.error` of a detection asked for before a model was loaded. The native detector
 * gives the same text (HybridDocumentDetector.cpp).
 */
export const NOT_LOADED = 'no model is loaded: call configure() first'

/** How the error starts of a web detector whose worker stopped by itself. */
export const WORKER_FAILED = "react-native-scanner: the detector's worker failed"

/** The error of what the web detector was doing when it was released. */
export const RELEASED = 'react-native-scanner: the detector was released'

/** What kind of failure a result's `error` is. */
export const resultErrorCode = (error: string): ScannerErrorCode =>
  error.startsWith(WORKER_FAILED) ? 'worker-failed' : 'detection-failed'

/**
 * The error of `result` to report, or null: it has none, or the model is not there because it is
 * loading or being replaced (a replay goes on meanwhile, and a load that fails is reported on its
 * own).
 */
export function resultError(result: { readonly error?: string } | null): string | null {
  const error = result?.error
  return error && error !== NOT_LOADED && error !== RELEASED ? error : null
}
