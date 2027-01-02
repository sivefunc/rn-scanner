# react-native-scanner-model-docaligner-fastvit-sa24

The DocAligner FastViT-SA24 document corner model for react-native-scanner: an ONNX file (83 MB) and its
manifest. An optional provider: the default model is DocAligner FastViT-T8
(`react-native-scanner-model-docaligner-fastvit-t8`). SA24 has the same input, output and preprocessing as
FastViT-T8, with a larger backbone; it is the default model of DocAligner's own `heatmap_reg`
inference code. It needs several times FastViT-T8's compute per frame
([docs/PROVIDERS.md](../../../docs/PROVIDERS.md) has the measured ratio), too slow for a live
preview on a budget phone; it suits still images.

|                   |                                                                                                        |
| ----------------- | ------------------------------------------------------------------------------------------------------ |
| Model             | `fastvit_sa24_h_e_bifpn_256_fp32.onnx` from [DocAligner](https://github.com/DocsaidLab/DocAligner)     |
| Weights license   | Apache-2.0, per [docsaid.org/en/licensing](https://docsaid.org/en/licensing) (see `LICENSE`, `NOTICE`) |
| Input             | `img`, 1x3x256x256 float32, BGR, values 0..1, whole image stretched to 256x256                         |
| Output            | `heatmap`, 1x4x128x128, one sigmoid heatmap per corner (TL, TR, BR, BL)                                |
| Decoder threshold | 0.15, as for FastViT-T8                                                                                |

All of this is in `manifest.json`; react-native-scanner reads it from there and has no model-specific
constants of its own.

The input comes from upstream `docaligner/heatmap_reg/infer.py` at commit
`3275b0f07f8e99d8c01cb0774dea2549be1416b6`, the same code path as FastViT-T8: lines 85 to 89 (the
file and its 256x256 size), 32 (`cb.imresize` to that size, no padding), 35 (`transpose(2, 0, 1)`,
NCHW) and 36 (`/ 255.`). The image is read with OpenCV, hence BGR. The tensor names and the
128x128 output come from the file itself.

## The model file

The `.onnx` file is not in git, and react-native-scanner does not re-host it: the manifest's `url` is
DocAligner's own download,
<https://docsaid.org/downloads/docaligner/7f9f5a8935b2eb22/fastvit_sa24_h_e_bifpn_256_fp32.onnx>.
Its SHA-256 is listed in DocAligner's catalog, <https://docsaid.org/catalog/SHA256SUMS.txt>, and
pinned in `manifest.json`. It is downloaded by

```sh
bun run fetch    # in this directory; the same as `bun run model:fetch packages/models/docaligner-fastvit-sa24` at the root
```

which checks the SHA-256 and does nothing when the file is already present. `prepack` runs it, so
a packed package always contains the file. If that URL moves, the fetch fails rather than use
another file.

## Accuracy

Measured by `tools/benchmark` (see its README): `tools/benchmark/results/docaligner-fastvit-sa24-*.json`.
SmartDoc 2015 is in the model's training data. The authors publish their own SmartDoc 2015 score
for it in DocAligner's benchmark (<https://docsaid.org/en/docs/docaligner/benchmark>).

## Licenses

The weights are Apache-2.0 (`LICENSE`, `NOTICE`). The training data named in `manifest.json` is
listed as published by the DocAligner authors and is not covered by the weights license. The
manifest, this README and `package.json` are part of react-native-scanner (MIT).
