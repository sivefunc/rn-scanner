// The Apple Vision provider on the web: it does not exist there. Same exports as appleVision.ts,
// so an app that uses it on iOS still bundles for the web.

import type { AppleVisionDetector } from '../specs/AppleVisionDetector.nitro'

/** See appleVision.ts. */
export interface UseAppleVisionDetectorOptions {
  readonly minConfidence?: number
}

/** Nothing on the web: `useAppleVisionDetector` throws. */
export type AppleVisionDetectorState = never

/** See appleVision.ts. */
export const DEFAULT_MIN_CONFIDENCE = 0.5

const UNAVAILABLE = 'Apple Vision is only available on iOS'

/** Throws: Apple Vision is iOS only. */
export function createAppleVisionDetector(): AppleVisionDetector {
  throw new Error(UNAVAILABLE)
}

/** Throws: Apple Vision is iOS only. Takes the options of the iOS hook, so shared code type-checks. */
export function useAppleVisionDetector(_options?: UseAppleVisionDetectorOptions): never {
  throw new Error(UNAVAILABLE)
}
