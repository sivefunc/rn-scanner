// The model packages the example depends on, for the screens that switch models (Live, Replay).

import { useEffect, useState } from 'react'
import type { ModelManifest } from '@sivefunc/react-native-scanner'
import { assetPath } from './assets'

/** A model package: its manifest and its bundled `.onnx` (an asset module). */
export interface ModelChoice {
  readonly manifest: ModelManifest
  readonly model: number
}

/**
 * One entry per model package in package.json, the default model first. Metro needs literal
 * `require` paths, so each package is written out here.
 */
export const MODELS: readonly ModelChoice[] = [
  {
    manifest: require('react-native-scanner-model-docaligner-fastvit-t8/manifest.json'),
    model: require('react-native-scanner-model-docaligner-fastvit-t8/fastvit_t8_h_e_bifpn_256_fp16_weights.onnx'),
  },
  {
    manifest: require('react-native-scanner-model-docaligner-lcnet050/manifest.json'),
    model: require('react-native-scanner-model-docaligner-lcnet050/lcnet050_p_multi_decoder_l3_d64_256_fp32.onnx'),
  },
  {
    manifest: require('react-native-scanner-model-docaligner-lcnet100/manifest.json'),
    model: require('react-native-scanner-model-docaligner-lcnet100/lcnet100_h_e_bifpn_256_fp32.onnx'),
  },
  {
    manifest: require('react-native-scanner-model-makeacopy-docquad/manifest.json'),
    model: require('react-native-scanner-model-makeacopy-docquad/docquadnet256.onnx'),
  },
]

/**
 * The entry `index` of `MODELS` and its model file. `path` (see `assetPath`) is null until the file
 * of this entry is there; `error` says why it did not load. Call it from a component.
 */
export function useModelPath(index: number) {
  // The path with the index it belongs to: right after a switch, the render before the new path
  // arrives must not configure the new manifest with the previous model's file.
  const [model, setModel] = useState<{ index: number; path: string } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const choice = MODELS[index] as ModelChoice

  useEffect(() => {
    let current = true
    setError(null)
    assetPath(choice.model).then(
      (path) => current && setModel({ index, path }),
      (e: unknown) => current && setError(String(e)),
    )
    return () => {
      current = false
    }
  }, [choice, index])

  return { choice, path: model?.index === index ? model.path : null, error }
}
