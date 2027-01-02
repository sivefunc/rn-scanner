# react-native-scanner-model-docaligner-fastvit-t8

The DocAligner FastViT-T8 document corner model for react-native-scanner: an ONNX file (6.7 MB) and its
manifest.

|                   |                                                                                                                                                        |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Model             | `fastvit_t8_h_e_bifpn_256_fp16_weights.onnx`, made from `fastvit_t8_h_e_bifpn_256_fp32.onnx` of [DocAligner](https://github.com/DocsaidLab/DocAligner) |
| Weights license   | Apache-2.0, per [docsaid.org/en/licensing](https://docsaid.org/en/licensing) (see `LICENSE`, `NOTICE`)                                                 |
| Input             | `img`, 1x3x256x256 float32, BGR, values 0..1, whole image stretched to 256x256                                                                         |
| Output            | `heatmap`, 1x4x128x128, one sigmoid heatmap per corner (TL, TR, BR, BL)                                                                                |
| Decoder threshold | 0.15                                                                                                                                                   |

All of this is in `manifest.json`; react-native-scanner reads it from there and has no model-specific
constants of its own.

## The model file

The `.onnx` file is not in git. It is published as an asset of the GitHub release
[`models-docaligner-fastvit-t8-v2`](https://github.com/sivefunc/react-native-scanner/releases/tag/models-docaligner-fastvit-t8-v2)
(the manifest's `url`) and downloaded by

```sh
bun run fetch    # in this directory; the same as `bun run model:fetch packages/models/docaligner-fastvit-t8` at the root
```

which checks the SHA-256 in `manifest.json` and does nothing when the file is already present.
`prepack` runs it, so the published package always contains the file. The download script is the
repository's shared one, `tools/benchmark/src/fetch.ts`.

## Version 2.0.0

The same weights as version 1.0.0 (DocAligner's file as published, 13.2 MB), not retrained, in half
the space and in a form CoreML can run whole. The script, what it changes and the accuracy before
and after are in the react-native-scanner repository:
[packages/models/docaligner-fastvit-t8/scripts/optimize](https://github.com/sivefunc/react-native-scanner/blob/main/packages/models/docaligner-fastvit-t8/scripts/optimize/README.md).

## Licenses

The weights are Apache-2.0 (`LICENSE`, `NOTICE`). The training data named in `manifest.json` is
listed as published by the DocAligner authors and is not covered by the weights license. The
manifest, this README and `package.json` are part of react-native-scanner (MIT).
