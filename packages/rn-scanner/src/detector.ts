// Creating the native detector and loading a model into it (iOS and Android).

import { NitroModules } from 'react-native-nitro-modules'
import { type DetectorOptions, detectorFallback, detectorModel } from './detectorModel'
import { loadNames, observeLoad } from './loading'
import type { ModelManifest } from './manifest'
import type { DocumentDetector } from './specs/DocumentDetector.nitro'

/** Creates a native document detector with no model. Each call returns a new instance. */
export function createDocumentDetector(): DocumentDetector {
  return NitroModules.createHybridObject<DocumentDetector>('DocumentDetector')
}

/** Loads a model into `detector` and reports it (`addDiagnosticsListener`). See `loadDetector`. */
export function loadInto(
  detector: DocumentDetector,
  manifest: ModelManifest,
  modelPath: string,
  options: DetectorOptions,
): Promise<void> {
  return observeLoad(loadNames(manifest, options.fallback), async () => {
    const model = detectorModel(manifest, options)
    await detector.configure(model, modelPath, detectorFallback(options.fallback, options))
    const { usesCoreML, coreVersion: version } = detector
    return {
      backend: usesCoreML ? 'coreml' : 'cpu',
      version,
      ...(options.coreML && !usesCoreML ? { slowerBecause: 'CoreML does not take the model' } : {}),
    }
  })
}

/**
 * Creates a native detector and loads a model into it with ONNX Runtime, off the JS thread.
 * Call `release()` on it when done.
 *
 * @param manifest  The model's manifest; validated again with `parseManifest`.
 * @param modelPath The model file on the device: an absolute path, or a `file://` URI.
 * @param options   Threads, CoreML and an optional fallback model (see `DetectorOptions`).
 * @throws (rejects) ManifestError for an invalid manifest, ScannerError when the model cannot be loaded.
 */
export async function loadDetector(
  manifest: ModelManifest,
  modelPath: string,
  options: DetectorOptions = {},
): Promise<DocumentDetector> {
  const detector = createDocumentDetector()
  await loadInto(detector, manifest, modelPath, options)
  return detector
}
