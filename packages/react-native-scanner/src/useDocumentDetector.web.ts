// The detector for a camera on the web: a ref for a `<video>` that plays the camera stream, which
// hands each new video frame to the detector's worker, and the latest result as React state.

import { useCallback, useEffect, useMemo, useState } from 'react'
import { createDocumentDetector, loadInto, type WebDocumentDetector } from './detector.web'
import type { DetectorOptions } from './detectorModel'
import type { ScannerError, ScannerErrorCode } from './errors'
import { loadError } from './loading'
import type { ModelManifest } from './manifest'
import { subscribeToResults } from './resultListeners'
import type { FrameResult } from './types'

/** Options of `useDocumentDetector`. */
export interface UseDocumentDetectorOptions extends DetectorOptions {
  /**
   * The model's manifest. Keep its identity stable (a module constant or `useMemo`): a new object
   * reloads the model. Keep `web` stable too.
   */
  readonly manifest: ModelManifest
  /** URL of the model file; null or undefined while the app does not have it yet: the detector waits for it. */
  readonly modelPath: string | null | undefined
}

/** What `useDocumentDetector` returns on the web. */
export interface DocumentDetectorState {
  /** The web detector, the same instance for the life of the component. */
  readonly detector: WebDocumentDetector
  /**
   * Pass it as the `ref` of a `<video>` that plays a camera stream (`getUserMedia`): every frame
   * the video presents is handed to `detector` while it is idle,
   * so at most one frame is in the worker and the others are skipped.
   */
  readonly frameOutput: (video: HTMLVideoElement | null) => () => void
  /** The result of the latest processed frame; null until the first one. */
  readonly result: FrameResult | null
  /** Why the model could not be loaded (invalid manifest, a file not found, ...); null otherwise. */
  readonly error: string | null
  /** What kind of failure `error` is, for the app's own words and reports; null without one. */
  readonly errorCode: ScannerErrorCode | null
}

/**
 * Calls `onFrame` once, at the next frame `video` shows. Returns what cancels it.
 *
 * Firefox has `requestVideoFrameCallback` since 132: before, the video's clock is read before each paint, and
 * `onFrame` may get the same frame again.
 */
function atNextFrame(video: HTMLVideoElement, onFrame: () => void): () => void {
  const tells: boolean = 'requestVideoFrameCallback' in video
  if (tells) {
    const handle = video.requestVideoFrameCallback(onFrame)
    return () => video.cancelVideoFrameCallback(handle)
  }
  const shown = video.currentTime
  let handle = 0
  const look = () => {
    if (video.currentTime !== shown) return onFrame()
    handle = requestAnimationFrame(look)
  }
  handle = requestAnimationFrame(look)
  return () => cancelAnimationFrame(handle)
}

/**
 * Hands each new frame of `video` to `detector` while it is idle, until the returned function is
 * called. Frames go as `VideoFrame`s (no pixel copy), or as `ImageBitmap`s in browsers without
 * `VideoFrame`.
 */
export function feedVideo(detector: WebDocumentDetector, video: HTMLVideoElement): () => void {
  let cancel = () => {}
  let stopped = false
  const onFrame = () => {
    if (stopped) return
    // Before the frame is read: one that cannot be must not end the loop.
    cancel = atNextFrame(video, onFrame)
    if (detector.busy || video.videoWidth === 0) return
    if (typeof VideoFrame === 'function') {
      try {
        detector.enqueue(new VideoFrame(video))
      } catch {
        // `new VideoFrame` throws while the video has no readable frame (its stream is being
        // replaced, for one): the next frame is tried.
      }
    } else {
      createImageBitmap(video).then(
        (bitmap) => (stopped ? bitmap.close() : detector.enqueue(bitmap)),
        () => {},
      )
    }
  }
  cancel = atNextFrame(video, onFrame)
  return () => {
    stopped = true
    cancel()
  }
}

/**
 * Loads the model into a web detector (in a worker) and gives a `<video>` ref that feeds it.
 * Results arrive at the detection rate (each one re-renders the component). The detector is
 * released on unmount. The app plays the camera stream in the video (`getUserMedia`; needs a
 * secure context, HTTPS or localhost) and draws it as it likes.
 */
export function useDocumentDetector({
  manifest,
  modelPath,
  threads,
  web,
  fallback,
}: UseDocumentDetectorOptions): DocumentDetectorState {
  const detector = useMemo(() => createDocumentDetector(), [])
  const [result, setResult] = useState<FrameResult | null>(null)
  const [failed, setFailed] = useState<ScannerError | null>(null)

  useEffect(() => {
    let active = true
    const unsubscribe = subscribeToResults(detector, setResult)
    // Inside then(), so an invalid manifest becomes a rejection like a failed load.
    Promise.resolve()
      // Not after cleanup: `release` has run by then, and configuring would start a new worker.
      .then(() => {
        if (!active || !modelPath) return undefined
        return loadInto(detector, manifest, modelPath, {
          web,
          ...(threads === undefined ? {} : { threads }),
          ...(fallback ? { fallback } : {}),
        })
      })
      .then(
        () => active && setFailed(null),
        (e: unknown) => active && setFailed(loadError(e)),
      )
    return () => {
      active = false
      unsubscribe()
      detector.release()
    }
  }, [detector, manifest, modelPath, threads, web, fallback])

  // A ref callback with a cleanup (React 19): the feeding stops when the video goes away.
  const frameOutput = useCallback(
    (video: HTMLVideoElement | null) => (video ? feedVideo(detector, video) : () => {}),
    [detector],
  )

  const { message = null, code = null } = failed ?? {}
  return { detector, frameOutput, result, error: message, errorCode: code }
}
