// A replay source: still images stand in for the camera, so the scanner runs where there is none
// (the iOS simulator, tests, a demo).

import { useEffect, useRef, useState } from 'react'
import { measureQuadIn } from './logic'
import { publishResult } from './resultListeners'
import { createReplayLoop } from './replayLoop'
import type { FrameResult } from './specs/DocumentDetector.nitro'
import type { Rect } from './types'

/** Options of `useReplaySource`. */
export interface ReplayOptions {
  /** Images detected per second. Default 5. One detection runs at a time: a slow one lowers it. */
  readonly fps?: number
  /** Start again after the last image. Default true; when false the last image stays. */
  readonly loop?: boolean
  /**
   * The part of an image of the given size that the app shows, normalized 0..1 (`visibleRegion`
   * computes it from the view); undefined means all of it. `detectImage` measures against the
   * whole image, so each result's `metrics` are measured again against this region: a page cut
   * by its edge is then `partial` (and never auto-captured), as on a camera. Called for each
   * result, so it may follow the view.
   */
  readonly visibleRegion?: (image: { width: number; height: number }) => Rect | undefined
  /** Called when `detectImage` rejects (unreadable pixels). The replay goes on with the next image. */
  readonly onError?: (error: Error) => void
}

/**
 * Replays `images`, one `detector.detectImage` after another at `fps`, and delivers each result to
 * the same listeners as camera frames (`useDocumentDetector`, `useDocumentScanner`), so the
 * stabilizer, guidance and auto-capture behave as with a camera. The result's frame gets the
 * wall-clock time in `timestampMs` (`detectImage` leaves 0, which the scanner's clock cannot use).
 * With `visibleRegion` the metrics are measured against the part of the image the app shows.
 *
 * Keep `images` stable (a module constant or `useMemo`): a new array restarts the replay. The
 * detector must be configured (`useDocumentDetector` does it); until its model is loaded the
 * results carry an `error`.
 *
 * @param detector A `DocumentDetector`, native or web; `I` is its still image (`Image` of
 *   `react-native-nitro-image` on iOS and Android, `ImageBitmap` or `HTMLImageElement` on the web).
 * @returns The image whose result was delivered last (null until the first), for the app to show.
 */
export function useReplaySource<I>(
  detector: { detectImage(image: I): Promise<FrameResult> },
  images: readonly I[],
  { fps = 5, loop = true, onError, visibleRegion }: ReplayOptions = {},
): I | null {
  const [current, setCurrent] = useState<I | null>(null)
  const onErrorRef = useRef(onError)
  onErrorRef.current = onError
  const regionRef = useRef(visibleRegion)
  regionRef.current = visibleRegion

  useEffect(() => {
    const replay = createReplayLoop({
      images,
      loop,
      detect: (image) => detector.detectImage(image),
      fail: (e) => onErrorRef.current?.(e instanceof Error ? e : new Error(String(e))),
      deliver: (result, image) => {
        setCurrent(image)
        const { quad, frame } = result
        const region = regionRef.current?.(frame)
        publishResult(detector, {
          ...result,
          metrics:
            region && quad
              ? measureQuadIn(quad, frame.width / frame.height, region)
              : result.metrics,
          frame: { ...frame, timestampMs: performance.now() },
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
