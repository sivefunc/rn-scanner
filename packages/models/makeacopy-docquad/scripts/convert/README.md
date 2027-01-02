# DocQuadNet-256: NCNN to ONNX

[MakeACopy](https://github.com/egdels/makeacopy) ships its corner model, DocQuadNet-256, only in
the NCNN format (`.param` and `.bin`, converted from ONNX opset 17). It does not publish the ONNX
file or the checkpoint ("Datasets and intermediate checkpoints are not redistributed", its
`training/README.md`). `convert.py` rebuilds the ONNX graph from the NCNN files, one layer at a
time; `check.py` checks that the result computes what NCNN computes. Both are one-off tools: the
package's `.onnx` was made with them, and nothing else in the repository runs Python.

## Source

MakeACopy at commit `961d5c94519551e635be9471cef8adf643745136`, files
`app/src/main/assets/docquad/docquadnet256_trained_opset17.ncnn.{param,bin}`, checked against the
`SHA256SUMS` next to them:

```text
121915af06b3f5856cd15c42c0e5ed8d28b7de93d2ea9f0adf62b84637cece9f  docquadnet256_trained_opset17.ncnn.param
e48a54ab5d9ca1a2b4f23aa1f2b56b2480c3bb19caa036e02e1d7d0413b41c0a  docquadnet256_trained_opset17.ncnn.bin
```

The graph has only standard layers: Convolution 40, ConvolutionDepthWise 15, InnerProduct 16
(squeeze-excite), HardSwish 20, HardSigmoid 8, Pooling 8 (global average), BinaryOp 21 (add,
multiply), Interp 3 (bilinear, x2), Split 22. `convert.py` handles exactly those, with the
parameters this file uses, and refuses anything else.

## What MakeACopy's code says

From `app/src/main/java/de/schliweb/makeacopy/ml/docquad/DocQuadPostprocessor.java` at that
commit:

| Fact                                          | Value                                                                                                                                                         | Lines                                                                            |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| Corner channel order of `out0`                | TL, TR, BR, BL. The training labels name corners by place: sorted by angle around the centroid, then rotated so that TL is the corner with the smallest x + y | 756 ("Argmax per channel (TL,TR,BR,BL)"), 678 to 737 (`canonicalizeQuadOrderV1`) |
| Whether `out0` gets a sigmoid                 | Yes: `out0` holds logits. The peak probability is `sigmoid(max logit)`                                                                                        | 128 to 145 (`minPeakProb`)                                                       |
| Pixel centre of a 64x64 cell in the 256 input | `(i + 0.5) * 4.0`, that is `(i + 0.5) / 64` of the input, the convention of react-native-scanner's heatmap decoder (`decode.hpp`)                             | 18, 756 to 782 (`corners256[c][0] = (bestX + 0.5) * 4.0`)                        |

So `convert.py` appends a `Sigmoid` to `out0`; the output `heatmap` holds values 0..1, as the
`heatmap` decoder expects. The mask head (`out1`, a page mask of 64x64 logits) is left out of the
ONNX graph: no react-native-scanner decoder reads a mask yet, and leaving it out drops its two convolutions.

The decoder threshold (`decoder.threshold` 0.1 in `manifest.json`) is MakeACopy's live threshold,
`MIN_LIVE_CONFIDENCE = 0.1` in
`app/src/main/java/de/schliweb/makeacopy/ml/corners/ThrottledDocQuadLiveDetector.java` line 37.
MakeACopy compares it with `minPeakProb x cornerMaskIou` (`DocQuadPostprocessor.java` line 1100);
react-native-scanner compares it with every corner's peak alone, which is at least that product, since the
mask is not decoded.

The preprocessing, from `app/src/main/java/de/schliweb/makeacopy/ml/corners/DocQuadDetector.java`
and `ml/docquad/DocQuadLetterbox.java` at that commit:

| Field                  | Value                                | Lines                                                                                     |
| ---------------------- | ------------------------------------ | ----------------------------------------------------------------------------------------- |
| `width`, `height`      | 256, 256                             | `DocQuadRunner.java` 37, 38                                                               |
| `resize`, `pad`        | `letterbox` centred, black (`pad` 0) | `DocQuadLetterbox.java` 78 to 82; `DocQuadDetector.java` 166 (`LETTERBOX_PAD_COLOR`), 172 |
| `channels`, `layout`   | `RGB`, `NCHW`                        | `DocQuadDetector.java` 150 to 156                                                         |
| `scale`, `mean`, `std` | 1/255, none                          | `DocQuadDetector.java` 150 to 152 (`/ 255.0f`)                                            |
| `name`                 | `in0` (input of the NCNN graph)      | `.param` line 3                                                                           |

## Running it

Python 3.14, in a virtual environment outside the repository; every package is pinned with its
hash (`requirements.txt`, generated with `uv pip compile requirements.in --generate-hashes
--universal --python-version 3.14 --no-header`):

```sh
python3 -m venv <venv>
<venv>/bin/pip install --require-hashes -r requirements.txt
<venv>/bin/python -I convert.py <dir>/docquadnet256_trained_opset17.ncnn.param \
  <dir>/docquadnet256_trained_opset17.ncnn.bin docquadnet256.onnx
<venv>/bin/python -I check.py <dir>/docquadnet256_trained_opset17.ncnn.param \
  <dir>/docquadnet256_trained_opset17.ncnn.bin docquadnet256.onnx <SmartDoc frames dir>
```

`convert.py` is deterministic: it writes the same file, byte for byte, as the `sha256` in
`manifest.json` (`f9c02f8f7950e22c4ef36836739ac4e38bb3284225ddb3f44b192eaed058d94c`).

`check.py` runs NCNN (float32 everywhere: NCNN defaults to float16 on ARM) and ONNX Runtime 1.31.1
on 20 frames evenly spaced through the given directory, letterboxed as `DocQuadDetector.java` does
(Pillow's bilinear resize instead of Android's `Canvas`; both models get the same pixels), and
compares `out0` before the Sigmoid. The converted model counts as the same model when the largest
absolute difference is at most 1e-4 on every frame. On 20 frames of SmartDoc 2015 Challenge 1 (4
per background) the largest was 9.16e-05 (the logits span about -60 to 5). `--per-layer` prints the
difference of every intermediate blob on the first frame.
