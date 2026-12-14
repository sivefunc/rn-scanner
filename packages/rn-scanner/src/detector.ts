// Creating the native detector and loading a model into it (iOS and Android).

import { NitroModules } from 'react-native-nitro-modules'
import { type DetectorOptions, detectorFallback, detectorModel } from './detectorModel'
import type { ModelManifest } from './manifest'
import type { DocumentDetector } from './specs/DocumentDetector.nitro'

/** Creates a native document detector with no model. Each call returns a new instance. */
export function createDocumentDetector(): DocumentDetector {
  return NitroModules.createHybridObject<DocumentDetector>('DocumentDetector')
}

/**
 * Creates a native detector and loads a model into it with ONNX Runtime, off the JS thread.
 * Call `release()` on it when done.
 *
 * @param manifest  The model's manifest; validated again with `parseManifest`.
 * @param modelPath Absolute path of the model file on the device, without a `file://` prefix.
 * @param options   Threads, CoreML and an optional fallback model (see `DetectorOptions`).
 * @throws ManifestError for an invalid manifest; rejects when the model cannot be loaded.
 */
export async function loadDetector(
  manifest: ModelManifest,
  modelPath: string,
  options: DetectorOptions = {},
): Promise<DocumentDetector> {
  const model = detectorModel(manifest, options)
  const fallback = detectorFallback(options.fallback, options)
  const detector = createDocumentDetector()
  await detector.configure(model, modelPath, fallback)
  return detector
}
