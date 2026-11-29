import type { Image } from 'react-native-nitro-image'
import type { HybridObject } from 'react-native-nitro-modules'
import type { InputSpec, Quad } from '../types'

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
   * Corners TL, TR, BR, BL, normalized 0..1 in the upright image. Set whenever the model ran,
   * also when `found` is false (then it should not be shown); null on `error`.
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
}

/**
 * The native document detector, implemented in C++ on iOS and Android (Nitro HybridObject).
 * Create it with `loadDetector()` (or `createDocumentDetector()` and `configure`). Its members may
 * be called from any JS thread; detections run one at a time on a background thread.
 */
export interface DocumentDetector extends HybridObject<{ ios: 'c++'; android: 'c++' }> {
  /** Version of the C++ core compiled into the native module, semantic versioning ("0.0.0"). */
  readonly coreVersion: string

  /**
   * Loads the model with ONNX Runtime (CPU) and allocates its tensors, off the JS thread.
   * Replaces any model loaded before.
   *
   * @param model     What the model expects, from its manifest.
   * @param modelPath Absolute path of the `.onnx` file on the device (no `file://` prefix).
   * @throws (rejects) when the file cannot be loaded or `model` is not usable.
   */
  configure(model: DetectorModel, modelPath: string): Promise<void>

  /**
   * Finds the document in a still image, off the JS thread. The image's pixels are taken as
   * upright, and all of it is fed to the model. Never rejects: problems come back as `error`.
   *
   * @param image An image of `react-native-nitro-image` with RGBA or BGRA pixels.
   */
  detectImage(image: Image): Promise<DetectionResult>

  /** Frees the model and its tensors. `configure` may be called again afterwards. */
  release(): void
}
