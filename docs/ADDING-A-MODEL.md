# Adding a model

A detector model in react-native-scanner is a package in `packages/models/<id>/`: a `manifest.json` that
says everything the pipeline needs (input, preprocessing, output, threshold, licenses, where the
file is downloaded from), plus `LICENSE`, `NOTICE`, `README.md` and `package.json`. The `.onnx`
file is never committed: it is downloaded from the manifest's `url` and checked against its
`sha256`. A model of an existing output kind needs no code, only the package.

This guide is for people and for coding agents. Each step has the command to run and the output to
expect. `packages/models/docaligner-fastvit-t8` (DocAligner FastViT-T8, the default model) is the
worked example throughout; copy its layout.

**For coding agents:** never guess a manifest field. Every input field comes from a line of the
upstream code, cited in the package's `README.md` (file, commit, line). Stop and ask the
maintainers when the weights license does not clearly allow redistribution, when the upstream code
does not settle a field, or when the model needs an output kind that does not exist yet.

## 1. Check the licenses

Three things, each with a source you can link:

| What              | Where to look                                                  | Goes in                                                |
| ----------------- | -------------------------------------------------------------- | ------------------------------------------------------ |
| The code          | The upstream repository's `LICENSE`                            | `license.code` (SPDX id)                               |
| The weights       | The model card, release notes or licensing page of the weights | `license.weights` (SPDX id) and `license.source` (URL) |
| The training data | The paper or README that lists the datasets                    | `trainingData`, as the authors publish it              |

A model goes in only if its **weights** license allows redistribution: the file is published as a
release asset of this repository and inside the npm package. The code's license alone does not
say this. The training data's terms are not covered by the weights license; `trainingData` names
the datasets so users can judge, and SmartDoc 2015 in that list matters for the benchmark (step 5).

T8: code Apache-2.0, weights Apache-2.0 (stated at `https://docsaid.org/en/licensing`), training
data as listed in its `manifest.json`.

Expected: three SPDX ids or names, each with a URL. If any is missing, stop here.

## 2. Get an ONNX file

The model must be a single ONNX file with a **batch of 1**, opset 17, float32 input and output.
The batch dimension may be fixed at 1 or symbolic (`docaligner-lcnet100` declares `batch_size`): the
library always runs one image, and `model:check` accepts both. Every other dimension is fixed: the
input size is the manifest's, with no other dynamic axes.

- **PyTorch:** `torch.onnx.export(model.eval(), torch.zeros(1, 3, H, W), "model.onnx",
opset_version=17, input_names=["img"], output_names=["heatmap"])`, without `dynamic_axes`.
- **TensorFlow SavedModel or TFLite:** `python -m tf2onnx.convert --saved-model <dir> --opset 17
--output model.onnx` (or `--tflite model.tflite`). TensorFlow models are usually NHWC; keep that
  and say so in `input.layout`.
- **NCNN** (`.param` and `.bin`): the graph is rebuilt with `onnx.helper`, and the converted
  model's output compared with NCNN's on real frames (largest absolute difference at most 1e-4)
  before it counts as the same model. The worked example is
  [packages/models/makeacopy-docquad/scripts/convert](../packages/models/makeacopy-docquad/scripts/convert/README.md):
  `convert.py` handles the layer types DocQuadNet-256 uses and refuses others, and `check.py`
  runs both models on the same frames.
- **Already ONNX upstream:** use the file as published, unmodified, and record where it came from
  (URL and the upstream commit) in `NOTICE`. A file may be rewritten to be smaller or to suit a
  runtime, without retraining, when a committed script does it, `NOTICE` says what changed, and the
  benchmark gives the same accuracy as the original:
  [packages/models/docaligner-fastvit-t8/scripts/optimize](../packages/models/docaligner-fastvit-t8/scripts/optimize/README.md).

If the model's last layer gives logits and the decoder expects 0..1 (the `heatmap` kind does),
append a `Sigmoid` to the graph and say so in the package `README.md`.

Then compute its hash:

```sh
shasum -a 256 model.onnx
```

Expected: 64 hex digits, which go in `sha256`.

## 3. Read the preprocessing from the upstream code

The manifest's `input` must reproduce exactly what the upstream inference code does to an image
before the model sees it. Read it from the code (the inference script, the dataset's transforms),
not from the paper. The core computes each input value as
`(pixel * scale - mean[c]) / std[c]`, with `pixel` 0..255 and `c` in the tensor's channel order.

| Field             | What to look for upstream                                                                                                                                         | T8 (upstream `docaligner/heatmap_reg/infer.py`) |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| `width`, `height` | The size passed to the resize call                                                                                                                                | 256, 256                                        |
| `resize`, `pad`   | Resized to that size directly: `stretch`. Scaled to fit and padded: `letterbox`, with the padding value in `pad` (0..255)                                         | `stretch`, `pad` 0 (unused)                     |
| `channels`        | How the image is read: OpenCV (`cv2.imread`, and wrappers of it) gives BGR; PIL (`Image.open(...).convert("RGB")`) gives RGB; a `cvtColor(..., BGR2RGB)` swaps it | `BGR` (read with OpenCV, no conversion)         |
| `scale`           | `/ 255`, or torchvision's `ToTensor()`: `1/255`. No division: `1`                                                                                                 | `0.00392156862745098` (1/255)                   |
| `mean`, `std`     | A `Normalize(mean, std)` or explicit subtraction and division, in units after `scale`, in the tensor's channel order                                              | `[0, 0, 0]` and `[1, 1, 1]` (none)              |
| `layout`          | `transpose(2, 0, 1)` or a PyTorch model: `NCHW`. A TensorFlow model: usually `NHWC`                                                                               | `NCHW`                                          |
| `name`            | The input tensor's name in the ONNX file                                                                                                                          | `img`                                           |
| `crop`            | Not upstream: `visible-preview` (only what the camera preview shows) unless the model needs the whole frame                                                       | `visible-preview`                               |

The same fields for DocAligner's point-regression model PReg-LC050-XAtt (`packages/models/docaligner-lcnet050`,
upstream `docaligner/point_reg/infer.py`) are identical: 256x256, `stretch`, BGR, 1/255, no mean or
std, NCHW, input `img`.

Common values: ImageNet normalization is `mean [0.485, 0.456, 0.406]`, `std [0.229, 0.224,
0.225]` in RGB order (reverse both for BGR), with `scale` 1/255.

**The channel order must come from the code.** `model:check` (step 5) may not catch a wrong one.
Measured on T8 with the 50 easy synthetic pages of its smoke check: with the right order (BGR) it
finds 34 pages with a median corner error of 0.46 % of the diagonal; read as RGB it finds 30 with
0.46 %. Both pass. A wrong `scale` is caught: with `scale` 1 instead of 1/255, T8 finds none of
the 50.

Expected: every input field filled, each with its upstream line cited in the package `README.md`.

## 4. Pick the output kind and write the manifest

Today the core decodes two output kinds. Either way the quad comes out as TL, TR, BR, BL, each
corner named by its place in the image (TL is the one nearest the image's top left).

- **`heatmap`**: one channel per corner, in the order TL, TR, BR, BL, values 0..1. The peak of each
  channel is the corner. `output.shape` is `[4, height, width]` without the batch dimension. If
  the model's channels come in another corner order, reorder the output in the ONNX graph: no
  manifest field sets the order of a `heatmap`. `model:check` may point at it (step 5).
- **`coords`**: the four corners as 8 numbers (shape `[1, 8]` or `[1, 4, 2]`), each normalized to
  the model input (0..1 across its width and height), optionally with a second output saying
  whether a page is present (shape `[1, 1]` or `[1]`, already a probability 0..1). `output.order`
  says which corner the model gives first, second, and so on; `output.layout` whether each corner
  is x, y or y, x. A page is found when the presence reaches `output.presence.threshold`, every
  corner lies inside the model input and the corners form a convex, clockwise quad. Example:
  `packages/models/docaligner-lcnet050`.

  Read the corner order from the upstream postprocessing or training code. When it does not say,
  run the model on a few synthetic pages and compare (the LC050 package's `README.md` shows how it
  was read). Read from the ONNX graph whether the presence output ends in a `Sigmoid`; if it
  gives logits, append one, as for heatmaps (step 2).

A model whose output is something else (a document mask) needs a decoder in the C++ core
(`packages/react-native-scanner/cpp/core/src/decode.cpp`), its WebAssembly export, the manifest type and the native detector
before its package can work. Open an issue first; that is code, not a model package. The commit
`feat: coords output kind, DocAligner LC050 provider` (the point-regression model PReg-LC050-XAtt) is the worked example of adding a kind:
`decodeCoords` in the core and its tests, the export in `packages/react-native-scanner/cpp/core/wasm/exports.cpp`,
`Core.decodeCoords`, `parseManifest`, the web engine and the native detector
(`HybridDocumentDetector.cpp`, `OrtSession.cpp`).

Every field of `manifest.json` (validated by `parseManifest` in
`packages/react-native-scanner/src/manifest.ts`, which refuses a manifest with a missing or invalid field):

| Field               | Meaning                                                                                                                                                 |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                | Stable identifier, the package folder's name: `<upstream>-<model>`, for example `docaligner-fastvit-t8`                                                 |
| `version`           | Version of the manifest and file pair; a new file is a new version                                                                                      |
| `file`              | File name of the `.onnx` in the package folder, no path                                                                                                 |
| `sha256`            | SHA-256 of the file, 64 lowercase hex digits (step 2)                                                                                                   |
| `url`               | `https:` URL the file is downloaded from. For packages in this repository, an asset of a release named `models-<id>-v<N>`, which a maintainer publishes |
| `format`            | `onnx`                                                                                                                                                  |
| `license.code`      | SPDX id of the code that defines and trains the model (step 1)                                                                                          |
| `license.weights`   | SPDX id of the weights (step 1)                                                                                                                         |
| `license.source`    | URL where the weights license is stated                                                                                                                 |
| `trainingData`      | Datasets the weights were trained on, as published by the authors                                                                                       |
| `input.*`           | Step 3                                                                                                                                                  |
| `output.kind`       | `heatmap` or `coords`                                                                                                                                   |
| `output.name`       | The output tensor's name in the ONNX file (`coords`: the one with the 8 corner values)                                                                  |
| `output.shape`      | `heatmap` only: `[4, height, width]`                                                                                                                    |
| `decoder.threshold` | `heatmap` only, required there: lowest heatmap peak, 0..1, for a corner to count as found: upstream's value if its postprocessing has one (T8: 0.15)    |
| `output.layout`     | `coords` only: `xy` or `yx`, the order of each corner's two values                                                                                      |
| `output.order`      | `coords` only: the place of each corner in the model's order, each of `TL`, `TR`, `BR`, `BL` once; for example `["TL", "BL", "BR", "TR"]`               |
| `output.presence`   | `coords` only, optional: `name` of the presence output and `threshold`, its lowest value (0..1) for a page to count as found (LC050: `has_obj`, 0.5)    |

The other files, copied from the T8 package and edited:

- `package.json`, for the repository's own tools and example (it is not published: npm gets the manifest and the
  license inside `@sivefunc/react-native-scanner`, and `npx @sivefunc/react-native-scanner model <id>` downloads the
  file): name `react-native-scanner-model-<id>`, `private`, `files` and `exports` listing the manifest and the `.onnx`,
  and the `fetch` and `prepack` scripts (`bun ../../../tools/benchmark/src/fetch.ts .`).
- `LICENSE`: the weights license text.
- `NOTICE`: who made the model, where the file comes from (URL and upstream commit), whether it
  was modified (converted, a `Sigmoid` appended), and that the training data's terms are the
  datasets' own.
- `README.md`: a table of input, output and threshold, the upstream line behind each input field,
  and the licenses.

Expected: `bun run model:check packages/models/<id>` passes check 1 (`ok    1 manifest`).

## 5. Fetch, check, benchmark

At the repository root, after `bun install` and `bun run wasm:build`:

```sh
bun run model:fetch packages/models/<id>
```

Expected: `<file>: downloaded from <url>, sha256 ok (<n> bytes)`, or
`<file>: already present, sha256 ok`. A different hash fails and writes nothing.

```sh
bun run model:check packages/models/<id>
```

It prints one line per check and exits 0 only when every check that ran passed. It takes a few
minutes (it draws 100 synthetic scenes). The checks:

1. `manifest`: the manifest parses.
2. `sha256`: the file is there and matches.
3. `model`: ONNX Runtime Web loads it, and the tensor names and shapes match the manifest. Every
   output must state its shape: the native detectors bind each output to one shape before the run.
4. `smoke`: 50 easy synthetic pages (the page covers at least 40 % of the frame, tilted at most
   10°, blur sigma at most 1 px, turned at least 15° away from a diagonal so its top-left corner is
   clear). The median corner error must be at most 5 % of the image diagonal, a page
   with no quad counting as an infinite error. Each corner is compared with the annotated corner at
   its place (TL is the corner nearest the image's top left), so corners read one place off fail.
   This catches a wrongly filled manifest (a swapped channel or corner order gives about 10 % or no
   page found), not a less precise model: accuracy is compared on SmartDoc.
5. `empty`: 50 synthetic scenes with no page. At most 20 % may report one (each model's rate is compared in the providers matrix).
6. `smartdoc`: with `--smartdoc <dir> [--every N]`, the benchmark on SmartDoc 2015 (one frame in
   N) and the whole synthetic set (see [tools/benchmark/README.md](../tools/benchmark/README.md)).

Expected, on T8:

```text
ok    1 manifest  docaligner-fastvit-t8 2.0.0, output heatmap
ok    2 sha256    fastvit_t8_h_e_bifpn_256_fp16_weights.onnx matches
ok    3 model     loads in onnxruntime-web; 'img' and 'heatmap' have the manifest's shapes
ok    4 smoke     median corner error 0.46 % of the diagonal (limit 5 %), 34 of 50 easy pages found
ok    5 empty     0 of 50 scenes with no page found (limit 20 %)
skip  6 smartdoc  no --smartdoc given
```

When the smoke fails, `model:check` also reads the same pages with the input's channel order
swapped and with the corners in the opposite order. It names one of them as the likely mistake
only when that reading is clearly better (at least 10 more pages found and a lower median corner
error); otherwise it says it could not tell and lists the input fields to compare with upstream
(step 3). A model that fails the smoke with a correct manifest is not ready for this repository.

Then the benchmark, which writes the summaries a PR commits
(`tools/benchmark/results/<id>-smartdoc15-ch1.json` and `<id>-synthetic.json`):

```sh
bun run model:check packages/models/<id> --smartdoc <SmartDoc frames dir> --every 10
```

Expected: `ok    6 smartdoc` and the two summaries. If `trainingData` lists SmartDoc, say so next
to its SmartDoc numbers: the model has seen that set.

And the standard run, 1,000 pictures of public sets the model is compared with the others on
(`tools/benchmark/results/<id>-standard.json`; it needs Tesseract):

```sh
bun run bench --provider packages/models/<id>
```

Then add the model to `tools/benchmark/models.json`, with what its authors say about the sets of that
run (`seen`), and run `bun run providers:report`.

## 6. Open the pull request

- One PR with the package, the three summaries, `models.json`, `docs/PROVIDERS.md` and its charts, and
  nothing else. Commit message:
  `feat(models): <model name>`. No `.onnx` in the commit (`git status` must not list one).
- In the description: the license links (step 1), where the file comes from, the `model:check`
  output, and, for each input field, the upstream line it comes from.
- CI's `wasm` job runs `model:fetch` and `model:check` on every package in `packages/models/` except
  `docaligner-fastvit-sa24` (83 MB, optional: run both by hand when its manifest changes), so the
  `url` must be reachable from CI. CI's other jobs run as for any PR.
- Review checks the rules of [AGENTS.md](../AGENTS.md) and, for `packages/models/**`: the manifest
  is complete, the code and weights licenses allow redistribution, the training data is stated, and
  no `.onnx` is committed.
- Before merging, a maintainer publishes the file as the release asset `models-<id>-v1` of this
  repository and points `url` at it.
