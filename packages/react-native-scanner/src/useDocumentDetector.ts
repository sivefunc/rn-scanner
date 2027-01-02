// The detector for a VisionCamera camera: a frame output whose worklet hands each frame to the
// native detector, and the latest result as React state (iOS and Android).

import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  type CameraFrameOutput,
  CommonResolutions,
  type Frame,
  useFrameOutput,
} from 'react-native-vision-camera'
import { createDocumentDetector, loadInto } from './detector'
import type { DetectorOptions } from './detectorModel'
import type { ScannerError, ScannerErrorCode } from './errors'
import { loadError } from './loading'
import type { ModelManifest } from './manifest'
import { subscribeToResults } from './resultListeners'
import type { DocumentDetector } from './specs/DocumentDetector.nitro'
import type { FrameResult } from './types'

/**
 * Frame output options. A module constant: VisionCamera rebuilds the camera session when an
 * option's identity changes. YUV is what the detector reads (Android YUV_420_888, iOS NV12) and
 * the cheapest format the camera delivers. 4:3 (768x1024), the sensor's own aspect and the one
 * Android gives the preview, so the frames show what the preview shows; VisionCamera's default
 * is 16:9 (HD_16_9), which on the emulator showed a different field than the 4:3 preview.
 */
const FRAME_OUTPUT_OPTIONS = {
  pixelFormat: 'yuv',
  targetResolution: CommonResolutions.HD_4_3,
} as const

/** Options of `useDocumentDetector`. */
export interface UseDocumentDetectorOptions extends DetectorOptions {
  /**
   * The model's manifest. Keep its identity stable (a module constant or `useMemo`): a new object
   * reloads the model.
   */
  readonly manifest: ModelManifest
  /**
   * The model file on the device: an absolute path, or a `file://` URI. Null or undefined while the app does not have
   * it yet, as expo-asset's `localUri`: the detector waits for it.
   */
  readonly modelPath: string | null | undefined
}

/** What `useDocumentDetector` returns. */
export interface DocumentDetectorState {
  /** The native detector, the same instance for the life of the component. */
  readonly detector: DocumentDetector
  /** Pass it in the camera's `outputs`. Its worklet only hands frames to `detector`. */
  readonly frameOutput: CameraFrameOutput
  /** The result of the latest processed frame; null until the first one. */
  readonly result: FrameResult | null
  /** Why the model could not be loaded (invalid manifest, missing file, ...); null otherwise. */
  readonly error: string | null
  /** What kind of failure `error` is, for the app's own words and reports; null without one. */
  readonly errorCode: ScannerErrorCode | null
}

/**
 * Loads the model into a native detector and gives a VisionCamera frame output that feeds it.
 * Results arrive on the JS thread at the detection rate (each one re-renders the component).
 * The detector is released on unmount. Needs `react-native-vision-camera-worklets` and
 * `react-native-worklets`, as VisionCamera's frame output does; set the camera's
 * `orientationSource` to `"interface"`, so frames are upright relative to the screen.
 */
export function useDocumentDetector({
  manifest,
  modelPath,
  threads,
  coreML,
  fallback,
}: UseDocumentDetectorOptions): DocumentDetectorState {
  const detector = useMemo(() => createDocumentDetector(), [])
  const start = useCallback(async () => {
    if (!modelPath) return
    await loadInto(detector, manifest, modelPath, {
      ...(threads === undefined ? {} : { threads }),
      ...(coreML ? { coreML } : {}),
      ...(fallback ? { fallback } : {}),
    })
  }, [detector, manifest, modelPath, threads, coreML, fallback])
  return { detector, ...useFrameDetector(detector, start) }
}

/** The parts of a native detector `useFrameDetector` uses. */
export type FrameDetector = Pick<DocumentDetector, 'enqueue' | 'setOnResult' | 'release'>

/**
 * The frame output, latest result and error of a native detector (`DocumentDetector` or
 * `AppleVisionDetector`): runs `start` (load the model, start the frame thread) when mounted and
 * whenever `start` changes, and releases the detector on unmount. Keep `start` stable
 * (`useCallback`). Internal: the public hooks and the view build on it.
 */
export function useFrameDetector(
  detector: FrameDetector,
  start: () => unknown,
): Omit<DocumentDetectorState, 'detector'> {
  const [result, setResult] = useState<FrameResult | null>(null)
  const [failed, setFailed] = useState<ScannerError | null>(null)

  useEffect(() => {
    let active = true
    const unsubscribe = subscribeToResults(detector, setResult)
    // Inside then(), so an invalid manifest becomes a rejection like a failed load. Not after
    // cleanup: `release` has run by then, and starting would leave a worker running.
    Promise.resolve()
      .then(() => (active ? start() : undefined))
      .then(
        () => active && setFailed(null),
        (e: unknown) => active && setFailed(loadError(e)),
      )
    return () => {
      active = false
      unsubscribe()
      detector.release()
    }
  }, [detector, start])

  // The frame worklet makes one native call and disposes the frame, nothing else: work or a
  // SharedValue in this worklet can deadlock with the JS garbage collector. The detector copies
  // the planes before enqueue returns.
  const onFrame = useCallback(
    (frame: Frame) => {
      'worklet'
      try {
        detector.enqueue(frame)
      } finally {
        frame.dispose()
      }
    },
    [detector],
  )
  const frameOutput = useFrameOutput({ ...FRAME_OUTPUT_OPTIONS, onFrame })

  const { message = null, code = null } = failed ?? {}
  return { frameOutput, result, error: message, errorCode: code }
}
