// The detector for a VisionCamera camera: a frame output whose worklet hands each frame to the
// native detector, and the latest result as React state (iOS and Android).

import { useCallback, useEffect, useMemo, useState } from 'react'
import { type CameraFrameOutput, type Frame, useFrameOutput } from 'react-native-vision-camera'
import { createDocumentDetector, type DetectorOptions, detectorModel } from './detector'
import type { ModelManifest } from './manifest'
import { subscribeToResults } from './resultListeners'
import type { DocumentDetector, FrameResult } from './specs/DocumentDetector.nitro'

/**
 * Frame output options. A module constant: VisionCamera rebuilds the camera session when an
 * option's identity changes. YUV is what the detector reads (Android YUV_420_888, iOS NV12) and
 * the cheapest format the camera delivers.
 */
const FRAME_OUTPUT_OPTIONS = { pixelFormat: 'yuv' } as const

/** Options of `useDocumentDetector`. */
export interface UseDocumentDetectorOptions extends DetectorOptions {
  /**
   * The model's manifest. Keep its identity stable (a module constant or `useMemo`): a new object
   * reloads the model.
   */
  readonly manifest: ModelManifest
  /** Absolute path of the model file on the device, without a `file://` prefix. */
  readonly modelPath: string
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
}: UseDocumentDetectorOptions): DocumentDetectorState {
  const detector = useMemo(() => createDocumentDetector(), [])
  const [result, setResult] = useState<FrameResult | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    const unsubscribe = subscribeToResults(detector, setResult)
    // Inside then(), so an invalid manifest becomes a rejection like a failed load.
    Promise.resolve()
      .then(() =>
        detector.configure(detectorModel(manifest, threads ? { threads } : {}), modelPath),
      )
      .then(
        () => active && setError(null),
        (e: unknown) => active && setError(e instanceof Error ? e.message : String(e)),
      )
    return () => {
      active = false
      unsubscribe()
      detector.release()
    }
  }, [detector, manifest, modelPath, threads])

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

  return { detector, frameOutput, result, error }
}
