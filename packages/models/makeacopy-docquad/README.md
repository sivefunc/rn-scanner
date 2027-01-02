# react-native-scanner-model-makeacopy-docquad

MakeACopy's DocQuadNet-256 document corner model for react-native-scanner, converted from NCNN to ONNX: an
ONNX file (13 MB) and its manifest. An optional provider: the default model is DocAligner
FastViT-T8 (`react-native-scanner-model-docaligner-fastvit-t8`).

|                   |                                                                                                                       |
| ----------------- | --------------------------------------------------------------------------------------------------------------------- |
| Model             | DocQuadNet-256 from [MakeACopy](https://github.com/egdels/makeacopy) (MobileNetV3-Large with a small feature pyramid) |
| Weights license   | Apache-2.0, per MakeACopy's `NOTICE`, item 12 (see `LICENSE`, `NOTICE`)                                               |
| Input             | `in0`, 1x3x256x256 float32, RGB, values 0..1, the image scaled to fit 256x256 and centred on black (letterbox)        |
| Output            | `heatmap`, 1x4x64x64, one heatmap per corner (TL, TR, BR, BL), the sigmoid of MakeACopy's `out0`                      |
| Decoder threshold | 0.1, MakeACopy's live threshold                                                                                       |

All of this is in `manifest.json`; react-native-scanner reads it from there and has no model-specific
constants of its own.

MakeACopy ships the model only in the NCNN format. `docquadnet256.onnx` was rebuilt from those
files by `packages/models/makeacopy-docquad/scripts/convert/convert.py` of the react-native-scanner
repository, which also appends the `Sigmoid` and leaves out the mask head; `check.py` beside it
checked that it computes what NCNN computes (largest difference 9.16e-05 on 20 SmartDoc frames,
limit 1e-4). The source commit, the upstream line behind every input field, the corner order, the
sigmoid and the pixel-centre convention are in
[that folder's README](https://github.com/sivefunc/react-native-scanner/blob/main/packages/models/makeacopy-docquad/scripts/convert/README.md).

## The model file

The `.onnx` file is not in git. It is published as an asset of the GitHub release
[`models-makeacopy-docquad-v1`](https://github.com/sivefunc/react-native-scanner/releases/tag/models-makeacopy-docquad-v1)
(the manifest's `url`) and downloaded by

```sh
bun run fetch    # in this directory; the same as `bun run model:fetch packages/models/makeacopy-docquad` at the root
```

which checks the SHA-256 in `manifest.json` and does nothing when the file is already present.
`prepack` runs it, so the published package always contains the file.

## Accuracy

Measured by `tools/benchmark` (see its README): `tools/benchmark/results/makeacopy-docquad-smartdoc15-ch1.json`
and `makeacopy-docquad-synthetic.json`. SmartDoc 2015 is in the model's training data (a
sequence-disjoint split: some clips were held out, but the benchmark runs on all of them).

## Licenses

The weights are Apache-2.0 (`LICENSE`, `NOTICE`). The training data named in `manifest.json` is
listed as published by MakeACopy and is not covered by the weights license.

**Licensing note on the training data.** MakeACopy lists the Describable Textures Dataset (DTD)
among its training data, used for background replacement, and notes that DTD's distribution
includes no explicit license text. DTD's own page makes it available "for research purposes". The
weights contain no DTD images, but whether a model trained with them may be used commercially is
for each user to judge. The other datasets: UVDoc (MIT), SmartDoc 2015 and CORD (CC BY 4.0), per
MakeACopy's `NOTICE`, item 10.

The manifest, this README, `package.json` and `scripts/convert` are part of react-native-scanner (MIT).
