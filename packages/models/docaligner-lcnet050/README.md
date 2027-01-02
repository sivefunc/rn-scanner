# react-native-scanner-model-docaligner-lcnet050

DocAligner's point-regression model PReg-LC050-XAtt (an LCNet050 backbone) for react-native-scanner: an ONNX
file (4.9 MB) and its manifest. It outputs the four corners directly (output kind `coords`). An
optional provider: the default stays [DocAligner FastViT-T8](../docaligner-fastvit-t8).

The package's id, `docaligner-lcnet050`, comes from the file's name. It is not DocAligner's heatmap
model on the same backbone, which its authors list separately, with a SmartDoc 2015 Jaccard index of
0.9826 (their number); this point-regression model is listed at 0.9596 (their number, see Results).

|                 |                                                                                                             |
| --------------- | ----------------------------------------------------------------------------------------------------------- |
| Model           | `lcnet050_p_multi_decoder_l3_d64_256_fp32.onnx` from [DocAligner](https://github.com/DocsaidLab/DocAligner) |
| Weights license | Apache-2.0, per [docsaid.org/en/licensing](https://docsaid.org/en/licensing) (see `LICENSE`, `NOTICE`)      |
| Input           | `img`, 1x3x256x256 float32, BGR, values 0..1, whole image stretched to 256x256                              |
| Output          | `points`, 1x8: x, y of TL, TR, BR, BL, normalized to the input; `has_obj`, 1x1, 0..1                        |
| Found when      | `has_obj` at least 0.5 and the four corners inside the input and a valid quad                               |

All of this is in `manifest.json`; react-native-scanner reads it from there and has no model-specific
constants of its own.

## Where each value comes from

- **Preprocessing.** `docaligner/point_reg/infer.py` (DocAligner at commit
  `3275b0f07f8e99d8c01cb0774dea2549be1416b6`): the image is resized to 256x256 without keeping its
  aspect (`cb.imresize`), transposed to NCHW and divided by 255. The image is what the caller
  passes in; DocAligner's examples read it with `capybara`'s `imread`, whose default color order is
  BGR (`capybara/vision/improc.py`), as for FastViT-T8.
- **Outputs.** The same file reads `points` (reshaped to 4x2, multiplied by the image's width and
  height) and `has_obj`, and keeps the corners only when `has_obj > 0.5`. In the ONNX graph,
  `has_obj` is the output of a `Sigmoid` node, so it is already a probability (0..1) and the
  threshold applies to it as is. `points` comes from a linear layer with no activation, so a corner
  may fall outside 0..1; react-native-scanner then reports no page.
- **Corner order.** Not stated upstream. Read by running the model on the synthetic set of
  `tools/benchmark` (seed 7, and the easy pages of `model:check`): the first corner is the one at
  the image's top left and the others follow clockwise, also for pages turned upside down in the
  frame. So `order` is TL, TR, BR, BL, by place in the image, as for FastViT-T8.

## Results

The authors report an overall score (Jaccard index) of 0.9596 on their SmartDoc 2015 benchmark,
at 0.22 GFLOPs, against 0.9906 at 1.7 GFLOPs for FastViT-T8 (their numbers, from
[docsaid.org/en/docs/docaligner/benchmark](https://docsaid.org/en/docs/docaligner/benchmark),
where the model is named PReg-LC050-XAtt). DocAligner lists SmartDoc 2015 in its training data.

react-native-scanner's own measurement, with `bun run bench` (see `tools/benchmark/README.md`), is in
`tools/benchmark/results/docaligner-lcnet050-smartdoc15-ch1.json` (every 10th frame, `--every 10`) and
`tools/benchmark/results/docaligner-lcnet050-synthetic.json`.

## The model file

The `.onnx` file is not in git. It is published as an asset of the GitHub release
[`models-docaligner-lcnet050-v1`](https://github.com/sivefunc/react-native-scanner/releases/tag/models-docaligner-lcnet050-v1)
(the manifest's `url`) and downloaded by

```sh
bun run fetch    # in this directory; the same as `bun run model:fetch packages/models/docaligner-lcnet050` at the root
```

which checks the SHA-256 in `manifest.json` and does nothing when the file is already present.
`prepack` runs it, so the published package always contains the file.

## Licenses

The weights are Apache-2.0 (`LICENSE`, `NOTICE`). The training data named in `manifest.json` is
listed as published by the DocAligner authors and is not covered by the weights license. The
manifest, this README and `package.json` are part of react-native-scanner (MIT).
