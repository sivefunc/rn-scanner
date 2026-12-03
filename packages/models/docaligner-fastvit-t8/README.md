# rn-scanner-model-docaligner-fastvit-t8

The DocAligner FastViT-T8 document corner model for rn-scanner: an ONNX file (13 MB) and its
manifest. An optional provider: the default model is DocAligner LCNet-100
(`rn-scanner-model-docaligner-lcnet100`) since 2026-12-02; FastViT-T8 was the default before (the
main README's Models section says why it changed). The end-to-end tests on the fixture photo and
the example's Self-test run this model.

|                   |                                                                                                        |
| ----------------- | ------------------------------------------------------------------------------------------------------ |
| Model             | `fastvit_t8_h_e_bifpn_256_fp32.onnx` from [DocAligner](https://github.com/DocsaidLab/DocAligner)       |
| Weights license   | Apache-2.0, per [docsaid.org/en/licensing](https://docsaid.org/en/licensing) (see `LICENSE`, `NOTICE`) |
| Input             | `img`, 1x3x256x256 float32, BGR, values 0..1, whole image stretched to 256x256                         |
| Output            | `heatmap`, 1x4x128x128, one sigmoid heatmap per corner (TL, TR, BR, BL)                                |
| Decoder threshold | 0.15                                                                                                   |

All of this is in `manifest.json`; rn-scanner reads it from there and has no model-specific
constants of its own.

## The model file

The `.onnx` file is not in git. It is published as an asset of the GitHub release
[`models-docaligner-fastvit-t8-v1`](https://github.com/sivefunc/rn-scanner/releases/tag/models-docaligner-fastvit-t8-v1)
(the manifest's `url`) and downloaded by

```sh
bun run fetch    # in this directory; the same as `bun run model:fetch packages/models/docaligner-fastvit-t8` at the root
```

which checks the SHA-256 in `manifest.json` and does nothing when the file is already present.
`prepack` runs it, so the published package always contains the file. The download script is the
repository's shared one, `tools/benchmark/src/fetch.ts`.

## Licenses

The weights are Apache-2.0 (`LICENSE`, `NOTICE`). The training data named in `manifest.json` is
listed as published by the DocAligner authors and is not covered by the weights license. The
manifest, this README and `package.json` are part of rn-scanner (MIT).
