import type { Image } from 'react-native-nitro-image'
import type { HybridObject } from 'react-native-nitro-modules'
import type { Frame } from 'react-native-vision-camera'
import type { FrameResult, PageFilter, Quad, Rect, WarpedImage } from '../types'

/**
 * A document detector on Apple Vision (`VNDetectDocumentSegmentationRequest`), iOS only. Opt-in,
 * never the default: it needs no bundled model and runs on Apple's hardware, but its results
 * differ from the ONNX model's, so a page does not scan the same as on Android or the web.
 *
 * Same contract as `DocumentDetector` for camera frames, still images and the warp, so
 * `useDocumentScanner`, `useReplaySource` and capture take either one. Create it with
 * `useAppleVisionDetector()` or `createAppleVisionDetector()`.
 *
 * What differs in its `FrameResult`:
 * - `confidence` is Vision's confidence for the page (0 when Vision found none), and `peaks`
 *   repeats it four times: Vision gives no per-corner score.
 * - `found` is true when Vision's confidence reaches `minConfidence` and the corners form a valid
 *   quad (convex, clockwise on screen).
 * - `quad` starts at the corner at the top left of the image (Vision names corners by position,
 *   as the built-in model does), so a page upside down in the image comes out straightened upside
 *   down.
 * - `timings`: `preprocessMs` is copying a camera frame, already out of the camera's buffers, into
 *   Vision's own (0 for still images), `inferMs` is Vision's request, `decodeMs` checking its
 *   corners.
 * Metrics and photometrics are measured by the same code as `DocumentDetector`'s.
 *
 * Implemented in C++ (ios/HybridAppleVisionDetector.cpp; Vision is called in ios/visionRunner.mm),
 * so it shares the frame copy, measurements and warp of the C++ core with the default detector.
 */
export interface AppleVisionDetector extends HybridObject<{ ios: 'c++' }> {
  /**
   * Starts the thread that processes camera frames. Call it again after `release` to restart.
   *
   * @param minConfidence Vision's confidence, 0..1, from which a page counts as found.
   * @throws when `minConfidence` is not between 0 and 1.
   */
  start(minConfidence: number): void

  /**
   * Finds the document in a still image with Vision, off the JS thread. The image's pixels are
   * taken as upright, as by `DocumentDetector.detectImage`. Never rejects: problems come back as
   * `error`.
   *
   * @param image An image of `react-native-nitro-image` with RGBA or BGRA pixels.
   * @param crop  The part of the image Vision sees, normalized 0..1 (clamped to the image); default
   *              the whole image. The quad is still normalized in the whole image, and metrics are
   *              measured against the whole image. Uses the `minConfidence` of `start`, or 0.8
   *              (`DEFAULT_MIN_CONFIDENCE`) before the first `start`.
   */
  detectImage(image: Image, crop?: Rect): Promise<FrameResult>

  /** Same as `DocumentDetector.warpImage`: the core's warp and filter, no Vision. */
  warpImage(image: Image, quad: Quad, filter: PageFilter): Promise<WarpedImage>

  /**
   * Hands a camera frame to the detector, as `DocumentDetector.enqueue`: the planes are copied
   * before it returns, then dispose the frame. Dropped (false) while the previous frame is being
   * processed, before `start`, after `release`, or when the frame is not 8-bit YUV 4:2:0.
   */
  enqueue(frame: Frame): boolean

  /**
   * Sets the function that receives the result of every processed camera frame, on the JS thread
   * that calls this method. Replaces the previous one.
   */
  setOnResult(onResult: (result: FrameResult) => void): void

  /**
   * Sets the part of the upright camera frame the user sees, normalized 0..1. Metrics are
   * measured against it; Vision always sees the whole frame. Default: the whole frame.
   *
   * @throws when a value is not finite or the width or height is not positive.
   */
  setVisibleRegion(region: Rect): void

  /** Stops processing camera frames; waits for a frame being processed. */
  release(): void
}
