# Benchmark

Accuracy of a detector provider (a model package in `packages/models/`) on SmartDoc 2015, measured
with the library's own pipeline: the web detector's engine (`createEngine`), the C++ core built
to WebAssembly, and the model in `onnxruntime-web` on its wasm backend with one thread. Native
platforms run the same core and the same model, so the accuracy holds for them too; the timings
in the per-frame CSV only describe the machine that ran it.

Every number about accuracy in this repository comes from a summary JSON in `results/`, written
by this tool.

## Before running

At the repository root:

```sh
bun install
bun run wasm:build                                     # the core, packages/rn-scanner/wasm/core.wasm
(cd packages/models/docaligner-fastvit-t8 && bun run fetch)   # the model, sha256 checked
```

## Commands

```sh
# SmartDoc 2015 Challenge 1: every frame, or one in N of each clip.
bun run bench --provider packages/models/docaligner-fastvit-t8 --dataset smartdoc \
  --smartdoc <dir> [--every N] --out <dir>
```

- `--provider`: the model package's folder (its `manifest.json` and model file). The file's
  sha256 must match the manifest.
- `--smartdoc`: the extracted SmartDoc frames (see below).
- `--every N`: keep one frame in N (frames 1, 1+N, ... of each clip). Default 1, every frame.
- `--out`: where the per-frame CSV goes. Keep it outside the repository.

Outputs:

- `<out>/<provider>-<dataset>.csv.gz`, one row per frame:
  `id,background,found,confidence,ji,cornerErrPct,coverage,brightness,sharpness,glare,inferMs`.
  Empty cells are values that do not apply (no quad, no document).
- `results/<provider>-<dataset>.json`, the summary (committed): `frames`, `found`, `meanJI`,
  `meanJIByBackground`, `cornerErrPct` (p50, p95), `falsePositiveRate`, the model's sha256 and
  training data, the runtime and the date.

The tests (`bun test tools/benchmark`) cover the metrics and the SmartDoc parser; they need
neither the dataset nor the model.

## Metrics

- **Jaccard index (JI)**, SmartDoc's official protocol: the predicted quad is mapped through the
  homography that takes the annotated quad to the document's own rectangle (2100 x 2970 for
  SmartDoc's A4 pages), and its intersection over union with that rectangle is taken there. A
  frame where the detector reports no quad counts, with JI 0. `meanJI` is the mean over the
  frames with a document; `meanJIByBackground` the same per background.
- **Corner error**: the mean distance between each predicted corner and the same corner of the
  page (TL with TL, and so on), as a percentage of the image diagonal. Over the frames with a
  quad. Corners are paired as the page's own corners, because the library promises them in that
  order (the straightened page comes out upright). A model that labels corners by their position
  in the image instead gets a high JI but a large corner error on pages turned by about a quarter
  turn or more; SmartDoc's `background04` clips show the pages turned that way. The per-frame CSV
  shows it frame by frame.
- **False-positive rate**: scenes with no document where a quad was reported, over those scenes.
  `null` for SmartDoc, which has a page in every frame.

## SmartDoc 2015 Challenge 1

24,889 frames of 1920x1080 from 150 hand-held video clips: 30 printed A4 documents over 5
backgrounds, each frame annotated with the page's four corners.

- Get it from the dataset's GitHub copy, release v2.0.0:
  <https://github.com/jchazalon/smartdoc15-ch1-dataset/releases/tag/v2.0.0>, file
  `frames.tar.gz` (about 1 GB; its sha256 is in the release's `sha256.chksum`). Extract it and
  pass the folder that holds `metadata.csv.gz` and `background01` ... `background05` as
  `--smartdoc`. The original videos are at <https://zenodo.org/records/1230218>.
- License: Creative Commons Attribution 4.0 International. Original images remain the property
  of their respective authors. The dataset is never copied into this repository.
- Citation, as the dataset asks: Jean-Christophe Burie, Joseph Chazalon, Mickaël Coustaty,
  Sébastien Eskenazi, Muhammad Muzzamil Luqman, Maroua Mehri, Nibal Nayef, Jean-Marc Ogier,
  Sophea Prum and Marçal Rusiñol: "ICDAR2015 Competition on Smartphone Document Capture and OCR
  (SmartDoc)", 13th International Conference on Document Analysis and Recognition (ICDAR), 2015.

**Training data.** DocAligner lists SmartDoc 2015 among its training data (see the model's
manifest), so these frames may overlap the frames it learned from, and its SmartDoc score is not
a measure on unseen data. The CLI prints this note for every model whose manifest names
SmartDoc.

**Against DocAligner's own numbers.** DocAligner publishes SmartDoc 2015 scores for its models in
its README (<https://github.com/DocsaidLab/DocAligner>); those are its numbers, not ours, and it
does not state which split it evaluated on. Two reasons a score here can differ: the library
decodes each corner heatmap with an argmax (`decodeHeatmaps` in the C++ core), not with
DocAligner's own post-processing, and the train/test overlap above.

**Run time.** The full run (`--every 1`, 24,889 frames) of `docaligner-fastvit-t8` took
62 minutes (3,740 s of wall time, 6.7 frames/s) on an Apple M1 Pro (on AC power), most of it in JPEG decoding
(`jpeg-js`) and the model.
