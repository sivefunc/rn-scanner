// The model packages the example depends on, for the screens that switch models (Live, Replay).

import type { ModelManifest } from 'rn-scanner'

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
    manifest: require('rn-scanner-model-docaligner-fastvit-t8/manifest.json'),
    model: require('rn-scanner-model-docaligner-fastvit-t8/fastvit_t8_h_e_bifpn_256_fp16_weights.onnx'),
  },
  {
    manifest: require('rn-scanner-model-docaligner-lcnet050/manifest.json'),
    model: require('rn-scanner-model-docaligner-lcnet050/lcnet050_p_multi_decoder_l3_d64_256_fp32.onnx'),
  },
  {
    manifest: require('rn-scanner-model-docaligner-lcnet100/manifest.json'),
    model: require('rn-scanner-model-docaligner-lcnet100/lcnet100_h_e_bifpn_256_fp32.onnx'),
  },
  {
    manifest: require('rn-scanner-model-makeacopy-docquad/manifest.json'),
    model: require('rn-scanner-model-makeacopy-docquad/docquadnet256.onnx'),
  },
]
