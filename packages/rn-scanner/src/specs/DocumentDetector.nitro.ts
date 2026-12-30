import type { Image } from 'react-native-nitro-image'
import type { HybridObject } from 'react-native-nitro-modules'
import type { Frame } from 'react-native-vision-camera'
import type {
  DetectorFallback,
  DetectorModel,
  FrameResult,
  PageFilter,
  Quad,
  Rect,
  WarpedImage,
} from '../types'

export type {
  DetectionResult,
  DetectionTimings,
  DetectorFallback,
  DetectorModel,
  FrameInfo,
  FrameResult,
  PageFilter,
  WarpedImage,
  WarpTimings,
} from '../types'

/**
 * The native document detector, implemented in C++ on iOS and Android (Nitro HybridObject).
 * Create it with `useDocumentDetector()` for the camera, or `loadDetector()` (or
 * `createDocumentDetector()` and `configure`). Its members may be called from any JS thread;
 * detections run one at a time on background threads.
 */
export interface DocumentDetector extends HybridObject<{ ios: 'c++'; android: 'c++' }> {
  /** Version of the C++ core compiled into the native module, semantic versioning ("0.0.0"). */
  readonly coreVersion: string
  /**
   * Whether CoreML runs the main model or parts of it. False until `configure` has resolved,
   * without `DetectorOptions.coreML`, on Android, and when CoreML refused the model or took no part
   * of it, which then runs on the CPU.
   */
  readonly usesCoreML: boolean

  /**
   * Loads the model with ONNX Runtime (on the CPU, or on iOS with CoreML when `model.coreML` is
   * set) and allocates its tensors, off the JS thread, then starts the thread that processes
   * camera frames. Replaces any model loaded before.
   *
   * @param model     What the model expects, from its manifest.
   * @param modelPath Absolute path of the `.onnx` file on the device (no `file://` prefix).
   * @param fallback  A second model, loaded too, that runs when `model` finds nothing (see
   *                  `FallbackModel`); none when unset. It costs a second ONNX Runtime session.
   * @throws (rejects) when a file cannot be loaded or a model is not usable.
   */
  configure(model: DetectorModel, modelPath: string, fallback?: DetectorFallback): Promise<void>

  /**
   * Finds the document in a still image, off the JS thread. The image's pixels are taken as
   * upright. Never rejects: problems come back as `error`.
   *
   * With a fallback model, the fallback runs on the same image when the main model finds
   * nothing (`fallback` of the result says which one answered).
   *
   * @param image An image of `react-native-nitro-image` with RGBA or BGRA pixels.
   * @param crop  The part of the image fed to the model, normalized 0..1 (clamped to the image);
   *              default the whole image. Cropping to the page's surroundings finds pages that
   *              are small in a large photo. The quad is still normalized in the whole image, and
   *              metrics are measured against the whole image.
   */
  detectImage(image: Image, crop?: Rect): Promise<FrameResult>

  /**
   * Cuts the quad out of a still image, straightens it and applies `filter`, off the JS thread.
   * The output is as large as the quad's longer opposite edges, in the image's pixels. Needs no
   * model. Load the result with `Images.loadFromRawPixelData` of `react-native-nitro-image`
   * (pixel format `RGBA`) to save or show it.
   *
   * @param image  An upright image of `react-native-nitro-image` with RGBA or BGRA pixels.
   * @param quad   Corners TL, TR, BR, BL of the page, normalized 0..1 in `image`, clockwise.
   * @param filter The look of the page.
   * @throws (rejects) when the pixels cannot be read or the quad is not valid (not finite, not
   *         convex, or counter-clockwise).
   */
  warpImage(image: Image, quad: Quad, filter: PageFilter): Promise<WarpedImage>

  /**
   * Hands a camera frame to the detector. Call it from the frame output's worklet, then dispose
   * the frame (the detector copies the planes before returning). The frame is dropped, and false
   * returned, while the previous frame is still being processed, before `configure` has finished,
   * after `release`, or when the frame is not 8-bit YUV 4:2:0 (request `pixelFormat: 'yuv'`).
   * The result arrives through `setOnResult`.
   */
  enqueue(frame: Frame): boolean

  /**
   * Sets the function that receives the result of every processed camera frame, on the JS thread
   * that calls this method. Replaces the previous one.
   */
  setOnResult(onResult: (result: FrameResult) => void): void

  /**
   * Sets the part of the upright camera frame the user sees (the preview's crop, see
   * `viewToFrame`), normalized 0..1. Metrics are measured against it, and models whose manifest
   * says `crop: 'visible-preview'` see only this region. Default: the whole frame.
   *
   * @throws when a value is not finite or the width or height is not positive.
   */
  setVisibleRegion(region: Rect): void

  /**
   * Stops processing camera frames and frees the model and its tensors. Waits for a frame being
   * processed. `configure` may be called again afterwards.
   */
  release(): void
}
