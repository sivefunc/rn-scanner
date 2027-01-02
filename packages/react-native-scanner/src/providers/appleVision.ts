// The Apple Vision provider (iOS only, opt-in): a detector with the same contract as the model's,
// on `VNDetectDocumentSegmentationRequest`. See `AppleVisionDetector`.

import { useCallback, useMemo } from 'react'
import { Platform } from 'react-native'
import { NitroModules } from 'react-native-nitro-modules'
import { observeLoad } from '../loading'
import type { AppleVisionDetector } from '../specs/AppleVisionDetector.nitro'
import { type DocumentDetectorState, useFrameDetector } from '../useDocumentDetector'

/**
 * Vision's confidence from which a page counts as found, when the app sets none. Our choice, not
 * Apple's (Apple documents no threshold): the smallest value at which at most 1 % of the
 * benchmark's scenes with no document get a quad, measured with the Mac's Vision framework, not an
 * iPhone's: tools/benchmark/results/calibration.json, `appleVisionMinConfidence`.
 */
export const DEFAULT_MIN_CONFIDENCE = 0.8

/**
 * Creates an Apple Vision detector, not started (see `AppleVisionDetector.start`). Each call
 * returns a new instance.
 *
 * @throws on Android and the web, where Apple Vision does not exist.
 */
export function createAppleVisionDetector(): AppleVisionDetector {
  if (Platform.OS !== 'ios') throw new Error('Apple Vision is only available on iOS')
  return NitroModules.createHybridObject<AppleVisionDetector>('AppleVisionDetector')
}

/** Starts `detector` and reports it (`addDiagnosticsListener`). */
export function startVision(detector: AppleVisionDetector, minConfidence: number): Promise<void> {
  return observeLoad({ detector: 'apple-vision' }, async () => {
    await detector.start(minConfidence)
    return { backend: 'vision', version: Platform.Version.toString() }
  })
}

/** Options of `useAppleVisionDetector`. */
export interface UseAppleVisionDetectorOptions {
  /** Vision's confidence, 0..1, from which a page counts as found. Default 0.8. */
  readonly minConfidence?: number
}

/** What `useAppleVisionDetector` returns: as `useDocumentDetector`, with Vision's detector. */
export interface AppleVisionDetectorState extends Omit<DocumentDetectorState, 'detector'> {
  /** The detector, the same instance for the life of the component. */
  readonly detector: AppleVisionDetector
}

/**
 * `useDocumentDetector` for Apple Vision: starts a Vision detector and gives a VisionCamera frame
 * output that feeds it, with the latest result. Pass its `detector` to `useDocumentScanner` as
 * the model's. iOS only: throws elsewhere. Same camera requirements as `useDocumentDetector`.
 */
export function useAppleVisionDetector({
  minConfidence = DEFAULT_MIN_CONFIDENCE,
}: UseAppleVisionDetectorOptions = {}): AppleVisionDetectorState {
  const detector = useMemo(() => createAppleVisionDetector(), [])
  const start = useCallback(() => startVision(detector, minConfidence), [detector, minConfidence])
  return { detector, ...useFrameDetector(detector, start) }
}
