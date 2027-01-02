// From a model manifest to what a detector needs, on every platform.

import { createFallbackPolicy, DEFAULT_FALLBACK_AFTER_MISSES } from './logic/fallback'
import { type ModelManifest, parseManifest } from './manifest'
import type { DetectorFallback, DetectorModel } from './types'

/**
 * Where the web detector downloads its files from. Serve them as static assets of the app and pass their
 * URLs; an Expo app takes them ready from `@sivefunc/react-native-scanner/expo` (`webFiles`). A browser
 * downloads `coreWasm` and, of the three builds of ONNX Runtime, one: its WebAssembly and the worker's
 * script made with it.
 */
export interface WebFiles {
  /** URL of `wasm/core.wasm` of this package (the C++ core). */
  readonly coreWasm: string
  /**
   * URL of `dist/ort-wasm-simd-threaded.jsep.wasm` of `onnxruntime-web` 1.31.1 (29.5 MB), ONNX Runtime
   * with WebGPU. Served as `application/wasm`, Chrome keeps its compiled code for the next visit.
   */
  readonly ortWasm: string
  /**
   * URL of `dist/ort-wasm-simd-threaded.jspi.wasm` of the same package (17.9 MB), ONNX Runtime with WebGPU
   * for the browsers that have JavaScript Promise Integration (since Chrome 137, Firefox 153 and Safari 27).
   */
  readonly ortWasmJspi: string
  /**
   * URL of `dist/ort-wasm-simd-threaded.wasm` of the same package (14.8 MB), ONNX Runtime without WebGPU,
   * for the browsers that have none. The corners are the same.
   */
  readonly ortWasmCpu: string
  /** URL of `wasm/worker.js.txt` of this package, the worker's script for `ortWasm` (432 KB). */
  readonly worker: string
  /** URL of `wasm/worker-jspi.js.txt`, the one for `ortWasmJspi` (138 KB). */
  readonly workerJspi: string
  /** URL of `wasm/worker-cpu.js.txt`, the one for `ortWasmCpu` (94 KB). */
  readonly workerCpu: string
}

/**
 * A second model the detector runs when the main one finds nothing; optional, and off unless set.
 * It is loaded with the main model, as a second ONNX Runtime session, so the app holds both in
 * memory. On camera frames, after `afterMisses` frames in a row where the main model found nothing,
 * the fallback runs on the same frame, and keeps the next frames while it finds the page; the main
 * model gets a frame back every `afterMisses + 1` frames, and all of them as soon as it finds the
 * page again (see `FallbackPolicy` for the exact rule). On a still image (`detectImage`, and so the
 * capture), the fallback runs when the main model finds nothing. `FrameResult.fallback` and
 * `Page.detectorId` say which model answered.
 */
export interface FallbackModel {
  /** The fallback model's manifest. Keep its identity stable: a new object reloads both models. */
  readonly manifest: ModelManifest
  /** Its model file: a path or a `file://` URI on iOS and Android, a URL on the web. */
  readonly modelPath: string
  /**
   * Camera frames in a row on which the main model finds nothing before the fallback runs; a
   * whole number, at least 1. Default 5, about one second at five detections a second.
   */
  readonly afterMisses?: number
}

/** Options of `loadDetector` and `useDocumentDetector`. */
export interface DetectorOptions {
  /**
   * Threads ONNX Runtime uses inside one operator (intra-op), at least 1. Default 2 on iOS and
   * Android, 1 on the web. More than one on the web needs a cross-origin isolated page, and can be
   * slower on a phone (https://scanner.joan.engineer/docs/web-threads); on any other page the model runs on one. A web
   * detector keeps the threads of the first model it loads until `release()`. The corners are the
   * same.
   */
  readonly threads?: number
  /**
   * iOS only, default false: runs the main model with Apple's CoreML, which picks the GPU, the
   * Neural Engine or the CPU, instead of ONNX Runtime's CPU kernels. The corners are the same.
   * For the default model: it was 2.7 times as fast on a Mac, with a tenth of the CPU time
   * (`tools/benchmark/results/native-mac.json`), and has not been measured on an iPhone. The other model packages gain nothing from it (they
   * were slower, or CoreML refused them). A model CoreML refuses runs on the CPU, with a line in
   * the log (the detector's `usesCoreML` is then false); loading takes longer, because CoreML compiles the model. The fallback model always
   * runs on the CPU. Ignored on Android and the web.
   */
  readonly coreML?: boolean
  /** Web only, and required there: the URLs of the detector's files. Ignored on iOS and Android. */
  readonly web?: WebFiles | undefined
  /**
   * A second model for when the main one finds nothing; none by default (see `FallbackModel`).
   * In the hooks, keep its identity stable: a new object reloads both models.
   */
  readonly fallback?: FallbackModel
}

/**
 * What a detector needs from a model manifest, validated again with `parseManifest`.
 *
 * @throws ManifestError for an invalid manifest; RangeError when `threads` is not a whole number of
 *         at least 1.
 */
export function detectorModel(
  manifest: ModelManifest,
  options: DetectorOptions = {},
): DetectorModel {
  const { input, output, decoder } = parseManifest(manifest)
  const threads = options.threads ?? 2
  // Checked here for every platform: ONNX Runtime Web reads 0 as "as many as it likes".
  if (!Number.isInteger(threads) || threads < 1) {
    throw new RangeError(`threads must be a whole number of at least 1, got ${threads}`)
  }
  const common = {
    input,
    inputName: input.name,
    outputKind: output.kind,
    outputName: output.name,
    threads,
    coreML: options.coreML ?? false,
    cropToVisibleRegion: input.crop === 'visible-preview',
  }
  if (output.kind === 'heatmap') {
    return {
      ...common,
      outputHeight: output.shape[1],
      outputWidth: output.shape[2],
      // parseManifest requires `decoder` for a heatmap model.
      threshold: decoder?.threshold ?? 0,
      cornerOrder: ['TL', 'TR', 'BR', 'BL'],
      yx: false,
    }
  }
  return {
    ...common,
    outputHeight: 0,
    outputWidth: 0,
    threshold: output.presence?.threshold ?? 0,
    ...(output.presence ? { presenceName: output.presence.name } : {}),
    cornerOrder: [...output.order],
    yx: output.layout === 'yx',
  }
}

/**
 * What a detector needs to load `fallback`, validated; undefined without one. The fallback runs
 * with the same `threads` as the main model, and never with CoreML.
 *
 * @throws ManifestError for an invalid manifest; RangeError when `afterMisses` is not a whole
 *         number of at least 1.
 */
export function detectorFallback(
  fallback: FallbackModel | undefined,
  options: DetectorOptions = {},
): DetectorFallback | undefined {
  if (!fallback) return undefined
  const afterMisses = fallback.afterMisses ?? DEFAULT_FALLBACK_AFTER_MISSES
  createFallbackPolicy(afterMisses) // throws for an invalid value, before any model is loaded
  return {
    model: detectorModel(fallback.manifest, { ...options, coreML: false }),
    modelPath: fallback.modelPath,
    afterMisses,
  }
}
