// A replay source: still images stand in for the camera, so the scanner runs where there is none
// (the iOS simulator, tests, a demo).

import { useEffect, useRef, useState } from 'react'
import type { Image } from 'react-native-nitro-image'
import { publishResult } from './resultListeners'
import { createReplayLoop } from './replayLoop'
import type { DocumentDetector } from './specs/DocumentDetector.nitro'

/** Options of `useReplaySource`. */
export interface ReplayOptions {
  /** Images detected per second. Default 5. One detection runs at a time: a slow one lowers it. */
  readonly fps?: number
  /** Start again after the last image. Default true; when false the last image stays. */
  readonly loop?: boolean
  /** Called when `detectImage` rejects (unreadable pixels). The replay goes on with the next image. */
  readonly onError?: (error: Error) => void
}

/**
 * Replays `images`, one `detector.detectImage` after another at `fps`, and delivers each result to
 * the same listeners as camera frames (`useDocumentDetector`, `useDocumentScanner`), so the
 * stabilizer, guidance and auto-capture behave as with a camera. The result's frame gets the
 * wall-clock time in `timestampMs` (`detectImage` leaves 0, which the scanner's clock cannot use).
 * Metrics are measured against the whole image: `detectImage` has no visible region.
 *
 * Keep `images` stable (a module constant or `useMemo`): a new array restarts the replay. The
 * detector must be configured (`useDocumentDetector` does it); until its model is loaded the
 * results carry an `error`.
 *
 * @returns The image whose result was delivered last (null until the first), for the app to show.
 */
export function useReplaySource(
  detector: DocumentDetector,
  images: readonly Image[],
  { fps = 5, loop = true, onError }: ReplayOptions = {},
): Image | null {
  const [current, setCurrent] = useState<Image | null>(null)
  const onErrorRef = useRef(onError)
  onErrorRef.current = onError

  useEffect(() => {
    const replay = createReplayLoop({
      images,
      loop,
      detect: (image) => detector.detectImage(image),
      fail: (e) => onErrorRef.current?.(e instanceof Error ? e : new Error(String(e))),
      deliver: (result, image) => {
        setCurrent(image)
        publishResult(detector, {
          ...result,
          frame: { ...result.frame, timestampMs: performance.now() },
        })
      },
    })
    const timer = setInterval(replay.tick, 1000 / fps)
    replay.tick()
    return () => {
      clearInterval(timer)
      replay.stop()
    }
  }, [detector, images, fps, loop])

  return current
}
