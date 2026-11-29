// Creating the native detector and loading a model into it (iOS and Android).

import { NitroModules } from 'react-native-nitro-modules'
import { type ModelManifest, parseManifest } from './manifest'
import type { DetectorModel, DocumentDetector } from './specs/DocumentDetector.nitro'

/** Options of `loadDetector` and `useDocumentDetector`. */
export interface DetectorOptions {
  /** Threads ONNX Runtime uses inside one operator (intra-op), at least 1. Default 2. */
  readonly threads?: number
}

/** Creates a native document detector with no model. Each call returns a new instance. */
export function createDocumentDetector(): DocumentDetector {
  return NitroModules.createHybridObject<DocumentDetector>('DocumentDetector')
}

/**
 * What the native detector needs from a model manifest, validated again with `parseManifest`.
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

/**
 * Creates a native detector and loads a model into it with ONNX Runtime (CPU), off the JS thread.
 * Call `release()` on it when done.
 *
 * @param manifest  The model's manifest; validated again with `parseManifest`.
 * @param modelPath Absolute path of the model file on the device, without a `file://` prefix.
 * @throws ManifestError for an invalid manifest; rejects when the model cannot be loaded.
 */
export async function loadDetector(
  manifest: ModelManifest,
  modelPath: string,
  options: DetectorOptions = {},
): Promise<DocumentDetector> {
  const model = detectorModel(manifest, options)
  const detector = createDocumentDetector()
  await detector.configure(model, modelPath)
  return detector
}
