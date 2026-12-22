// Which errors of a detection the scanner view reports to the app.

/**
 * `FrameResult.error` of a detection asked for before a model was loaded. The native detector
 * gives the same text (HybridDocumentDetector.cpp).
 */
export const NOT_LOADED = 'no model is loaded: call configure() first'

/** The error of what the web detector was doing when it was released. */
export const RELEASED = 'rn-scanner: the detector was released'

/**
 * The error of `result` to report, or null: it has none, or the model is not there because it is
 * loading or being replaced (a replay goes on meanwhile, and a load that fails is reported on its
 * own).
 */
export function resultError(result: { readonly error?: string } | null): string | null {
  const error = result?.error
  return error && error !== NOT_LOADED && error !== RELEASED ? error : null
}
