// From a model manifest to what a detector needs, on every platform.

import { type ModelManifest, parseManifest } from './manifest'
import type { DetectorModel } from './types'

/**
 * Where the web detector fetches its WebAssembly files from. Serve both files as static assets
 * of the app (for example with Metro's asset loader and expo-asset) and pass their URLs.
 */
export interface WebFiles {
  /** URL of `wasm/core.wasm` of this package (the C++ core). */
  readonly coreWasm: string
  /**
   * URL of `dist/ort-wasm-simd-threaded.jsep.wasm` of `onnxruntime-web` 1.31.1, the binary of
   * the build the detector imports (WebAssembly and WebGPU).
   */
  readonly ortWasm: string
}

/** Options of `loadDetector` and `useDocumentDetector`. */
export interface DetectorOptions {
  /**
   * Threads ONNX Runtime uses inside one operator (intra-op), at least 1. Default 2. On the web
   * ONNX Runtime runs on one thread and this is ignored.
   */
  readonly threads?: number
  /** Web only, and required there: the URLs of the WebAssembly files. Ignored on iOS and Android. */
  readonly web?: WebFiles
}

/**
 * What a detector needs from a model manifest, validated again with `parseManifest`.
 *
 * @throws ManifestError for an invalid manifest.
 */
export function detectorModel(
  manifest: ModelManifest,
  options: DetectorOptions = {},
): DetectorModel {
  const { input, output, decoder } = parseManifest(manifest)
  return {
    input,
    inputName: input.name,
    outputName: output.name,
    outputHeight: output.shape[1],
    outputWidth: output.shape[2],
    threshold: decoder.threshold,
    threads: options.threads ?? 2,
    cropToVisibleRegion: input.crop === 'visible-preview',
  }
}
