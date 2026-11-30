import type { Image } from 'react-native-nitro-image'
import type { HybridObject } from 'react-native-nitro-modules'
import type { Frame } from 'react-native-vision-camera'
import type { InputSpec, Photometrics, Quad, QuadMetrics, Rect } from '../types'

/** How long each step of one detection took, in milliseconds (steady clock). */
export interface DetectionTimings {
  /** Image to model input tensor (`preprocess` of the core). */
  readonly preprocessMs: number
  /** The ONNX Runtime run. */
  readonly inferMs: number
  /** Heatmaps to corners (`decodeHeatmaps` of the core). */
  readonly decodeMs: number
}

/** The result of one detection. */
export interface DetectionResult {
  /**
   * True when every corner peak reached the manifest's threshold and the corners form a valid quad
   * (convex, clockwise on screen).
   */
  readonly found: boolean
  /**
   * Corners TL, TR, BR, BL, normalized 0..1 in the upright image; null unless `found` (the
   * corners of peaks below the threshold or of an invalid quad are not reported).
   */
  readonly quad: Quad | null
  /** The weakest corner peak (the minimum of `peaks`), 0..1; 0 on `error`. */
  readonly confidence: number
  /** Peak value of the TL, TR, BR and BL heatmap, 0..1; empty on `error`. */
  readonly peaks: number[]
  /** Why the detection could not run (unsupported pixel format, ONNX Runtime error, ...). */
  readonly error?: string
  /** Time spent in each step; 0 for the steps that did not run. */
  readonly timings: DetectionTimings
}

/** The image a result was computed on. */
export interface FrameInfo {
  /** Width in pixels of the upright image (the stored frame turned by `rotation`). */
  readonly width: number
  /** Height in pixels of the upright image. */
  readonly height: number
  /**
   * Capture time of a camera frame in milliseconds, from the camera's clock: only differences
   * between frames are meaningful. 0 for `detectImage`.
   */
  readonly timestampMs: number
  /**
   * Clockwise rotation in degrees (0, 90, 180 or 270) that turned the stored frame upright.
   * 0 for `detectImage`.
   */
  readonly rotation: number
  /**
   * True when the camera output shows this frame mirrored (front camera). The quad is not
   * mirrored: flip x to draw it over such a preview (`frameToView` does with `mirrored`).
   */
  readonly mirrored: boolean
}

/** The result of one detection, with what the quality checks need. */
export interface FrameResult extends DetectionResult {
  /**
   * Exposure and focus of the luma inside the quad's bounding box when `found`, else of the
   * visible region (the whole image for `detectImage`). Zeros on `error`.
   */
  readonly photo: Photometrics
  /** Quality of the quad against the visible region; null unless `found`. */
  readonly metrics: QuadMetrics | null
  /** The image the result belongs to. */
  readonly frame: FrameInfo
}

/**
 * Look of a straightened page: `color` stretches each channel's contrast (whitens the paper,
 * removes a color cast), `gray` is BT.601 luma, `bw` black ink on white from an adaptive
 * threshold that tolerates shadows.
 */
export type PageFilter = 'color' | 'gray' | 'bw'

/** A straightened page: 8-bit RGBA pixels, rows of `width * 4` bytes, no padding. */
export interface WarpedImage {
  /** `width * height * 4` bytes, R, G, B, A in memory order; alpha is 255. */
  readonly buffer: ArrayBuffer
  /** Width in pixels. */
  readonly width: number
  /** Height in pixels. */
  readonly height: number
}

/**
 * The parts of a validated model manifest the native detector needs (`ModelManifest`, flattened).
 * Built by `loadDetector`; not meant to be written by hand.
 */
export interface DetectorModel {
  /** Preprocessing of the model input. */
  readonly input: InputSpec
  /** Name of the model's input tensor. */
  readonly inputName: string
  /** Name of the model's heatmap output tensor. */
  readonly outputName: string
  /** Heatmap height in pixels (`output.shape[1]`). */
  readonly outputHeight: number
  /** Heatmap width in pixels (`output.shape[2]`). */
  readonly outputWidth: number
  /** Minimum heatmap peak, 0..1, for a corner to count as found. */
  readonly threshold: number
  /** ONNX Runtime intra-op threads, at least 1. */
  readonly threads: number
  /**
   * True when the manifest's `input.crop` is `visible-preview`: camera frames feed the model only
   * the region set with `setVisibleRegion`. `detectImage` always feeds the whole image.
   */
  readonly cropToVisibleRegion: boolean
}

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
   * Loads the model with ONNX Runtime (CPU) and allocates its tensors, off the JS thread, then
   * starts the thread that processes camera frames. Replaces any model loaded before.
   *
   * @param model     What the model expects, from its manifest.
   * @param modelPath Absolute path of the `.onnx` file on the device (no `file://` prefix).
   * @throws (rejects) when the file cannot be loaded or `model` is not usable.
   */
  configure(model: DetectorModel, modelPath: string): Promise<void>

  /**
   * Finds the document in a still image, off the JS thread. The image's pixels are taken as
   * upright. Never rejects: problems come back as `error`.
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
