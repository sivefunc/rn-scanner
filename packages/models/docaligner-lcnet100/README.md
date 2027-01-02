# react-native-scanner-model-docaligner-lcnet100

The DocAligner LCNet-100 document corner model for react-native-scanner: an ONNX file (4.8 MB) and its
manifest. An optional provider: the default model is DocAligner FastViT-T8
(`react-native-scanner-model-docaligner-fastvit-t8`). LCNet-100 has the same output and preprocessing, with
a lighter backbone; its authors report a SmartDoc 2015 Jaccard index of 0.9892 against 0.9906 for
FastViT-T8, at 1.6 GFLOPs against 1.7 (their numbers).

|                   |                                                                                                        |
| ----------------- | ------------------------------------------------------------------------------------------------------ |
| Model             | `lcnet100_h_e_bifpn_256_fp32.onnx` from [DocAligner](https://github.com/DocsaidLab/DocAligner)         |
| Weights license   | Apache-2.0, per [docsaid.org/en/licensing](https://docsaid.org/en/licensing) (see `LICENSE`, `NOTICE`) |
| Input             | `img`, 1x3x256x256 float32, BGR, values 0..1, whole image stretched to 256x256                         |
| Output            | `heatmap`, 1x4x128x128, one sigmoid heatmap per corner (TL, TR, BR, BL)                                |
| Decoder threshold | 0.15, as for FastViT-T8                                                                                |

All of this is in `manifest.json`; react-native-scanner reads it from there and has no model-specific
constants of its own.

The input comes from upstream `docaligner/heatmap_reg/infer.py` at commit
`3275b0f07f8e99d8c01cb0774dea2549be1416b6`, the same code path as FastViT-T8: lines 75 to 79 (the
file and its 256x256 size), 32 (`cb.imresize` to that size, no padding), 35 (`transpose(2, 0, 1)`,
NCHW) and 36 (`/ 255.`). The image is read with OpenCV, hence BGR. The tensor names and the
128x128 output come from the file itself.

## The model file

The `.onnx` file is not in git. It is published as an asset of the GitHub release
[`models-docaligner-lcnet100-v1`](https://github.com/sivefunc/react-native-scanner/releases/tag/models-docaligner-lcnet100-v1)
(the manifest's `url`) and downloaded by

```sh
bun run fetch    # in this directory; the same as `bun run model:fetch packages/models/docaligner-lcnet100` at the root
```

which checks the SHA-256 in `manifest.json` and does nothing when the file is already present.
`prepack` runs it, so the published package always contains the file.

## Accuracy

Measured by `tools/benchmark` (see its README): `tools/benchmark/results/docaligner-lcnet100-smartdoc15-ch1.json`
and `docaligner-lcnet100-synthetic.json`. SmartDoc 2015 is in the model's training data.

## Licenses

The weights are Apache-2.0 (`LICENSE`, `NOTICE`). The training data named in `manifest.json` is
listed as published by the DocAligner authors and is not covered by the weights license. The
manifest, this README and `package.json` are part of react-native-scanner (MIT).
