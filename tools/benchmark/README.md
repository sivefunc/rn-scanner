# Benchmark

Accuracy of the detector providers (the model packages in `packages/models/`), measured with the
library's own pipeline: the web detector's engine (`createEngine`), the C++ core built
to WebAssembly, and the model in `onnxruntime-web` on its wasm backend with one thread. Each
frame is detected whole, as `detectImage` does without a crop. Native platforms run the same core
and the same model, so the accuracy holds for `detectImage` on them too. Live camera frames can
differ: for a model whose manifest says `crop: visible-preview`, the model sees only the part of
the frame the preview shows, so a page reaching beyond it is cut. The timings in the per-frame CSV
only describe the machine that ran it.

Every number about accuracy in this repository comes from a summary JSON in `results/`, written
by this tool.

## Before running

At the repository root:

```sh
bun install
bun run wasm:build                                     # the core, packages/rn-scanner/wasm/core.wasm
(cd packages/models/docaligner-fastvit-t8 && bun run fetch)   # the model, sha256 checked
```

## Standard run

```sh
bun run bench:fetch                                            # only downloads the 1,000 pictures
bun run bench                                                  # every fetched model on them
bun run bench --provider packages/models/docaligner-fastvit-t8 # one model
bun run bench --set rwmd                                       # one set only: prints, saves nothing
bun run bench --full                                           # every picture of the sets
```

The same 1,000 pictures for every model: a fixed part of five public photo sets and of the synthetic
set. Its results order the models in [docs/PROVIDERS.md](../../docs/PROVIDERS.md).

| `--set`           | Pictures | With `--full` | What they measure                                              |
| ----------------- | -------- | ------------- | -------------------------------------------------------------- |
| `rwmd`            | 350      | 633           | Pages right on real phone photos, hard ones. Orders the models |
| `midv2020`        | 100      | 1,000         | Pages right on invented identity cards and passports           |
| `smartdoc15-ch1`  | 100      | 24,889        | Pages right on the set most papers use                         |
| `smartdoc15-ch2`  | 100      | 8,470         | Pages that can be read once straightened                       |
| `open-images`     | 100      | 100           | False positives: photos with no document                       |
| `synthetic`       | 200      | 1,000         | Pages right with controlled size, light and blur               |
| `synthetic-empty` | 50       | 200           | False positives on drawn backgrounds                           |

- **Which pictures** is fixed by a rule, not by hand (`src/standard.test.ts` checks it):
  RWMD-Extended's 350 file names with the lowest sha256 of its test part, photos 05 to 95 in steps of
  ten of each MIDV-2020 document, the middle row of each hundredth of SmartDoc's test parts, one
  synthetic page in five and one empty scene in four. Open Images: of its validation photos labeled
  with a table, desk or floor and without people, paper or screens, the 120 with the lowest sha256 of
  their id were looked at one by one, two that showed a document were left out, and 100 were kept.
- **Why 350** real photos: with 10, two models 7 points apart come out in the right order about half of
  the time; with 350, almost always, and a score's margin is about 5 points.
- **`pictures.csv`** has each picture's name, the bytes of its archive it is in, and its sha256 (for
  SmartDoc also that of its corners and text), so only those bytes are downloaded and a source that
  changes fails instead of giving another score. No picture and no annotation is in this repository:
  some photos show other people's papers. Licenses and links are in `src/sources.ts` and in the
  providers page.
  Papers to cite: RWMD-Extended (doi:10.21227/zfff-af08), MIDV-2020 (arXiv:2107.00396), SmartDoc 2015
  (below; challenge 2, doi:10.5281/zenodo.2572929), Open Images (arXiv:1811.00982).
- **Downloads** go to `tools/benchmark/pictures/` (git-ignored) and stay there; `$RNSCANNER_BENCH_DIR`
  names another folder, for one copy shared between checkouts. The standard run takes 0.75 GB, about 7
  minutes the first time (the hosts limit how fast they serve). `--full` takes about 9.4 GB:
  RWMD-Extended 0.65, MIDV-2020 4.0, SmartDoc challenge 1 2.9 and challenge 2 1.8. SmartDoc's rows
  outside the standard run have no checksum, and Hugging Face serves them for hours.
- **None of this reaches an app that installs the library**: the benchmark is a private workspace, and
  the published package holds only the files its `package.json` lists.
- **A page is right** when its JI is 0.9 or more. **Readable** means a character error rate of 5 % or
  less, by Tesseract, which has to be installed (`brew install tesseract`); its version is in the
  results, and only results of one version compare.
- Photos are turned by their EXIF orientation, and one over 1,920 px is averaged down by a whole factor.
- The work is shared over several processes (`--jobs`, by default the processors but four, eight at
  most). It writes `results/<provider>-standard.json` (`-full` with `--full`) and every score of the
  run to `standard.csv` in the pictures' folder. Then run `bun run providers:report`.

## One dataset

```sh
# SmartDoc 2015 Challenge 1: every frame, or one in N of each clip.
bun run bench --provider packages/models/docaligner-fastvit-t8 --dataset smartdoc \
  --smartdoc <dir> [--every N] --out <dir>

# The synthetic set: 1000 scenes with a page and 200 with no document.
bun run bench --provider packages/models/docaligner-fastvit-t8 --dataset synthetic \
  [--every N] --out <dir>

# Large pages (375 scenes) and pages cut by the frame (114 scenes); see "Sizes and cut" below.
bun run bench --provider packages/models/docaligner-fastvit-t8 --dataset sizes --out <dir>
bun run bench --provider packages/models/docaligner-fastvit-t8 --dataset cut --out <dir>
```

- `--provider`: the model package's folder (its `manifest.json` and model file). The file's
  sha256 must match the manifest.
- `--smartdoc`: the extracted SmartDoc frames (see below).
- `--every N`: keep one frame in N (SmartDoc: frames 1, 1+N, ... of each clip; synthetic: page
  seeds 0, N, 2N, ... and no-document seeds 1000, 1000+N, 1000+2N, ...). Default 1, every frame.
- `--out`: where the per-frame CSV goes. Keep it outside the repository.

Outputs:

- `<out>/<provider>-<dataset>.csv.gz`, one row per frame:
  `id,background,found,confidence,ji,cornerErrPct,coverage,brightness,sharpness,glare,inferMs`.
  Empty cells are values that do not apply (no quad, no document).
- `results/<provider>-<dataset>.json`, the summary (committed), written only when no frame
  failed (a failed frame counts as a miss, is reported, and the command exits with 1): `frames`,
  `found`, `meanJI`, `meanJIByBackground`, `cornerErrPct` (p50, p95; null when no page was
  found), `falsePositiveRate`, the model's sha256 and
  training data, the runtime and the date. `sizes` and `cut` add `groups`: per page size and pose
  (or cut share), `frames`, `found` and `meanJI`, and for `cut` `meanVisibleShare`, the mean share
  of the page's area inside the frame.

The tests (`bun test tools/benchmark`) cover the metrics, the SmartDoc parser, the synthetic
scenes, the `sizes` and `cut` scenes, `model:check`'s verdicts and that `docs/PROVIDERS.md` is up to
date; they do not need the dataset. One `model:check` test runs T8
and is skipped without the model file and `bun run wasm:build`. `src/standard.test.ts` covers the standard
run: which pictures it takes, image decoding, the reading error and the ranks.

`bun run model:fetch <model package>` and `bun run model:check <model package>` (`src/fetch.ts`,
`src/check.ts`) download a model and check a model package; see
[docs/ADDING-A-MODEL.md](../../docs/ADDING-A-MODEL.md).

## Metrics

- **Jaccard index (JI)**, SmartDoc's official protocol: the predicted quad is mapped through the
  homography that takes the annotated quad to the document's own rectangle (2100 x 2970 for
  SmartDoc's A4 pages), and its intersection over union with that rectangle is taken there. A
  frame where the detector reports no quad counts, with JI 0. `meanJI` is the mean over the
  frames with a document; `meanJIByBackground` the same per background.
- **Corner error**: the mean distance between each predicted corner and its annotated corner, as a
  percentage of the image diagonal, over the frames with a quad. Corners are paired by place, not
  by name: of the four ways to start the annotated quad, the closest is used. Detectors name
  corners by their place in the image (TL is the corner at the image's top left), while the
  annotations name the page's own corners; SmartDoc's `background04` clips show pages turned a
  quarter turn, where pairing by name would count every corner as wrong.
- **False-positive rate** (synthetic set): scenes with no document where a quad was reported,
  over those scenes. `null` for SmartDoc, which has a page in every frame.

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
- Citation, as the dataset asks: "ICDAR2015 Competition on Smartphone Document Capture and OCR
  (SmartDoc)", 13th International Conference on Document Analysis and Recognition (ICDAR), 2015;
  the authors are listed in the citation on the dataset's release page above.

**Training data.** DocAligner lists SmartDoc 2015 among its training data (see the model's
manifest), so these frames may overlap the frames it learned from, and its SmartDoc score is not
a measure on unseen data. The CLI prints this note for every model whose manifest names
SmartDoc. The synthetic set below is the measure nobody trained on.

**Against DocAligner's own numbers.** DocAligner publishes SmartDoc 2015 scores for its models in
its README (<https://github.com/DocsaidLab/DocAligner>); those are its numbers, not ours, and it
does not state which split it evaluated on. Two reasons a score here can differ: the library
decodes each corner heatmap its own way (`decodeHeatmaps` in the C++ core: the cell with the
highest value, then the probability-weighted centroid of the 3x3 cells around it, so its
neighbors move the corner), not with DocAligner's own post-processing; and the train/test overlap
above.

**Run time.** The full run (`--every 1`, 24,889 frames) of `docaligner-fastvit-t8` took
62 minutes (3,740 s of wall time, 6.7 frames/s) on an Apple M1 Pro (on AC power), most of it in JPEG decoding
(`jpeg-js`) and the model.

**Subsampled runs.** The committed SmartDoc summaries of `makeacopy-docquad`,
`docaligner-lcnet100`, `docaligner-lcnet050` and `docaligner-fastvit-sa24` come from `--every 10` (2,555 frames: frames 1, 11, 21, ... of each clip);
`docaligner-fastvit-t8`'s from `--every 1`. Each summary records its `every`.

## Synthetic set

Procedural scenes (`src/synthetic.ts`, the page's paper and layout in `src/paper.ts`, shared
drawing in `src/render.ts`, which the example app's replay frames also use): no photographs and no
readable text, so nothing in them is, or comes from, a real document, and no model has trained on
them. They are drawn to look like a phone photo of a printed page.

- 1080 x 1440, the 3:4 portrait camera frame. Deterministic: a seed always gives the same pixels.
- Seeds 0 to 999: one page with A4, US Letter, receipt (3:1) or ID-1 card proportions, covering
  8 % to 92 % of the frame, turned 0 to 360 degrees, tilted 0 to 35 degrees, over one of four
  backgrounds (`noise`, `wood`, `checker`, `gradient`; `gradient` has a faint surface texture,
  like a plain table). A page that would leave the frame is drawn again.
- The page: off-white paper whose tint varies by seed (a pastel ground for a card), with fine
  grain, fibres, a faint cloudiness and a slight falloff toward its edges. On it, random strokes
  grouped like words in lines of 10 to 12 pt text at A4 scale, headings, sometimes a table or a
  logo-like block; a receipt has items, amounts, dashed rules and sometimes a barcode; a card has
  a colored band and a plain picture block. No glyphs: the strokes are random.
- Light: a soft drop shadow on the surface just outside the page, a light gradient across the
  frame (up to 40 % darker on its far side), a vignette (corners up to 35 % darker), and in about
  one scene in three a soft shadow cast over part of the page, as from a phone or a hand (20 % to
  55 % darker).
- Camera: a Gaussian blur of sigma 0 to 3 px, an exposure gain of 0.3 to 1.2, sensor noise of
  1 to 5 levels (standard deviation, 8-bit), then a JPEG round trip at quality 70 to 90
  (`jpeg-js`), as camera frames are JPEG.
- Every scene's parameters are in `SceneParams`. The light, the shadows, the noise and the JPEG
  quality come from a second generator of the seed, so the page's geometry, the background kind,
  the gain and the blur of a seed are the same as in the flat scenes this set replaced.
- Seeds 1000 to 1199: the background alone, with the same light, cast shadow and camera, for the
  false-positive rate.
- The JI reference of a page is its own rectangle at a height of 1000 (width 1000 / aspect).
  `meanJIByBackground` groups by background kind.
- Pages are turned all the way round. The corner error pairs corners by place (see Metrics), so
  the turn itself does not count against a model.

**Run time.** The full synthetic set (1200 scenes) of `docaligner-fastvit-t8` took 23 minutes
(1,380 s of wall time, 0.87 scenes/s) on the same machine (on AC power); drawing a scene (1 to
2 s) takes longer than the model.

## Sizes and cut

Two datasets made of the synthetic scenes with the page's geometry fixed (`src/sweeps.ts`,
`Placement` in `src/synthetic.ts`). A seed keeps its page proportions, background, paper, light and
camera at every placement, so within a dataset only the page's size or position changes.

- `sizes`: seeds 0 to 79, the page centered at 0.2, 0.35, 0.5, 0.6, 0.7 and 0.8 of the frame's
  area. Seeds 0 to 59 are upright (turned 3 degrees, or 183 for seeds 30 to 59, and tilted 5);
  seeds 60 to 79 are tilted 20 degrees (turned 3). A page whose bounding box is larger than the
  frame at a size (the 3:1 receipt from 0.5 up) is left out there: 375 scenes, from 80 at 0.2 to 35
  at 0.8. SmartDoc has few close frames, and the synthetic set
  spreads its sizes over 0.08 to 0.92 with everything else changing too, so neither isolates the
  page's size.
- `cut`: seeds 80 to 99, upright, the page at 0.2, 0.35 and 0.5 of the frame with 15 % or 30 % of its
  bounding box's width or height beyond one side of the frame (left, top, right, bottom by seed):
  114 scenes. JI is taken against the whole page, so it stays below the share in view.

## Speed on a computer

`src/speed.ts` times the inference of every model package on the same 40 synthetic scenes, the
models taking turns on each one, and writes `results/speed-<name>.json` (the CPU, the power source
on macOS, the file sizes, p50 and p95 of inference). These are computer timings; the providers page
shows them only as a ratio to the default model.

```sh
bun tools/benchmark/src/speed.ts --name mac
```

## Speed on the native runtime (macOS)

`src/native.ts` runs model files on Microsoft's ONNX Runtime for macOS through the native module's own
session code (`native/ort_bench.cpp`, `packages/rn-scanner/cpp/OrtSession.cpp`), on the CPU with two
threads as the apps do, or with CoreML. It is for the before and after of a change to a model file
or to the session: load time, inference p50 and p95, CPU time per frame, peak memory, and the
largest difference between each run's heatmaps and the first run's. The runs take turns over
several rounds, each in its own process, with a pause between frames as a camera has.

```sh
gh release download models-docaligner-fastvit-t8-v1 --dir <dir>   # the file before version 2.0.0
T8=packages/models/docaligner-fastvit-t8/fastvit_t8_h_e_bifpn_256_fp16_weights.onnx
bun tools/benchmark/src/native.ts --name mac --run v1-cpu=<dir>/fastvit_t8_h_e_bifpn_256_fp32.onnx \
  --run v2-cpu=$T8 --run v1-coreml=<dir>/fastvit_t8_h_e_bifpn_256_fp32.onnx@coreml --run v2-coreml=$T8@coreml
```

It writes `results/native-<name>.json`. A Mac's numbers, not a phone's: a Mac has a faster GPU than an
iPhone, and no Android phone has CoreML.

## Providers page

`bun run providers:report` writes `docs/PROVIDERS.md` and its charts (`docs/providers-sizes.svg`,
`docs/providers-cut.svg`) from `results/`, the model manifests, `models.json` (names, file source,
training-data notes and the authors' published numbers) and `third-party.json` (scanners outside
the repository, with sources). `--check` exits 1 when a committed file differs; CI runs it. After a
new result, run it and commit the page with the result.

## Calibration

The quality presets (`QUALITY_PRESETS`), the margin of the `around-live` redetection
(`DEFAULT_REDETECT_MARGIN`) and Apple Vision's default confidence (`DEFAULT_MIN_CONFIDENCE`) come
from `results/calibration.json`, which `src/calibrate.ts` writes from the default model's runs.
The JSON keeps, for every value, its rule, the bin it comes from and the full bin tables. Not every
calibrated value is adopted (see `QUALITY_PRESETS`); `maxCoverage` is not calibrated here but set
to 0.6 in every preset (`MAX_COVERAGE`, maintainer decision of 2026-12-02), from the sweep of
large pages that is now the `sizes` dataset (`results/*-sizes.json`).

```sh
# 1. The per-frame CSVs of the default model, as above (SmartDoc with --every 1).
# 2. The redetection margins on SmartDoc (one in 10 frames; --shard i/n splits it over processes).
bun tools/benchmark/src/margins.ts --provider packages/models/docaligner-fastvit-t8 \
  --smartdoc <dir> --out <dir> [--shard i/n]
# 3. Apple Vision, macOS only: the synthetic scenes as PNG files, then the runner (built by
#    `bun run native:test`) over them and over one in 10 SmartDoc frames.
bun tools/benchmark/src/scenes.ts --out <png dir> [--shard i/n]
ls <png dir>/*.png | build-native/vision_bench > vision-synthetic.jsonl
<list of SmartDoc frames> | build-native/vision_bench > vision-smartdoc.jsonl
# 4. The calibration.
bun tools/benchmark/src/calibrate.ts --smartdoc <dir> \
  --smartdoc-csv <out>/docaligner-fastvit-t8-smartdoc15-ch1.csv.gz \
  --synthetic-csv <out>/docaligner-fastvit-t8-synthetic.csv.gz \
  --margins <margins csv> [--margins ...] --vision vision-synthetic.jsonl --vision vision-smartdoc.jsonl
```

Rules (`src/calibrate.ts`):

- A threshold is read from bins of the measurement it is about: 0.05 wide for coverage and
  brightness, 5 degrees for the angle, 50 squared luma levels for the sharpness. A bin counts when
  it has at least 100 frames; its statistic is the median JI of its frames, a missed page counting
  as 0. A preset asks a median JI of 0.95 (`balanced`), 0.98 (`strict`) or 0.90 (`permissive`).
- `minCoverage`: the lower edge of the smallest coverage bin that meets the preset's JI, on
  SmartDoc and on the synthetic set (the larger of the two). `maxCoverage`: the upper edge of the
  largest such bin, synthetic set only (SmartDoc has few close frames). Coverage and angle are
  those of the annotated quad, so a frame the detector missed still falls in its bin.
- `maxAngleDevDeg`, `minBrightness`, `minSharpness`: the same rule on the synthetic set, whose
  tilt, exposure and blur sweep them. Brightness and sharpness are the benchmark's measurements.
- Glare is not calibrated: neither dataset has glare.
- When no bin meets a rule, the value is not calibrated and the source keeps its value; the JSON
  says "no bin met the rule". `limitedBy: "data"` marks a value set where the bins with enough
  frames stop, not by a bin that failed.
- `redetectMargin`: SmartDoc frame `t - 5` stands for the live frame and frame `t` for the photo;
  the library's `findPageQuad` runs as `capture` does, for each margin. The smallest margin whose
  mean JI is within 0.002 of the best.
- `appleVisionMinConfidence`: the smallest of 0, 0.05, ..., 1 at which at most 1 % of the 200
  scenes with no document get a quad. Measured with the Mac's Vision framework, not an iPhone's.

## Device speed and memory (Android)

The example app's live screen measures the device: "Run 120 s" keeps the timings of every result
for 120 s, shows detections per second and the p50/p95 of every step from the camera to the screen,
and logs one `RNSCANNER_BENCH` line with them (`apps/example/src/perf.ts`). A model switch
on that screen picks the model package. A host script reads the line over adb:

```sh
# Open the example on the live screen, start this, then press "Run 120 s".
bun tools/benchmark/src/device.ts --serial <adb serial> --package dev.rnscanner.example [--soak <minutes>] [--label <text>]
```

- It clears logcat, waits for the line (up to 10 minutes) and samples `dumpsys meminfo` TOTAL PSS
  every 5 s meanwhile.
- It writes `results/device/<device model>-<provider>.json`: the device and Android version, the
  timings from the app, its CPU time over the run in % of one core (`cpuPercent`, and by thread), memory (p50, max
  and every sample, KiB) and the date.
- `--soak N` keeps watching for N minutes from the start and fails (exit 1, `soak.passed: false`)
  on a crash of the app in logcat (`FATAL EXCEPTION`, `Fatal signal`, `SIGABRT`) or a change of its
  PID.

Timings from an emulator describe the host computer, not a device. On the web the screen shows the
same timings; memory there is not measured.

### Recorded runs

All on a Samsung Galaxy A07 (SM-A075M, Android 16), release build, battery not charging, no page in
view, except in the last one: a small printed card in view, which the model takes for a page.

| File                                               | What                                                                                               |
| -------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `SM-A075M-docaligner-fastvit-t8.json`              | 120 s, 2026-12-14: version 2.0.0 of the model file, ONNX Runtime's threads sleep between operators |
| `SM-A075M-docaligner-fastvit-t8-before-2.0.0.json` | 120 s, the same hour: the app as of 2026-12-02, version 1.0.0 of the model file, threads spinning  |
| `SM-A075M-docaligner-fastvit-t8-soak30.json`       | 30 minutes, 2026-12-14, version 2.0.0, threads sleeping: no crash, same PID                        |
| `SM-A075M-docaligner-fastvit-t8-page-soak30.json`  | 30 minutes, 2027-01-01, the code of 0.2.0, a printed card in view all the time: no crash, same PID |

- The two 120 s runs differ in CPU time, not reliably in speed: in three runs of each, taking turns,
  version 1.0.0's inference p50 went from 100 to 111 ms by itself and version 2.0.0's stayed within
  105 to 106 ms. The battery saver was on and the scene was dark.
- Detections per second stay at 5 in both. The camera seems to have given about 10 frames a second
  (the lighter models also stop at 10), probably for the dark scene, and a detection that takes over
  100 ms then misses every second frame.
- The soak ended with the phone at 40.6 °C and the detection rate it began with. Memory rose by
  about 7 MB between its third and its last minutes, in a sawtooth, as in the soak of version 1.0.0
  (2026-12-02, in the git history).
- The soak with a card in view found it in every detection of its first two minutes, 6.6 times a second. The phone
  went from 34.5 to 43.2 °C and its battery from 54 to 45 %. Memory rose evenly by about 16 MB between its
  fourth and its last minute, to 211 MB. In two earlier ones (in the git history) it rose by about 19 MB, to
  219 (2027-01-01, plugged in), and by about 13 MB, to 251 (2026-12-22).
- To see whether that is a leak, `dumpsys meminfo` was read by kind once a minute in another 15 minutes,
  on 2027-01-01: 7 MB more after the second minute, none of it in the native heap or the graphics, and
  level at 190 MB from the twelfth on.
- `cpuPercent` of the two 120 s files includes the few seconds between starting the script and the
  run, with the same model; `device.ts` has since left them out.
- The model runs on every frame whether or not a page is there, so the timings do not depend on it;
  the quality checks do, and these runs do not measure them.
- Pass `--label soak<minutes>` to a soak, or it overwrites the plain run's file.

### Where the time goes

Runs of 2026-12-30 on the Galaxy A07: release build, charging, good light, the phone flat over one
printed page. Files
`SM-A075M-<model>-steps.json` (`device.ts --label steps`, 120 s each), `SM-A075M-captures-steps.json`
(`captures.ts --label steps --press`) and `SM-A075M-docaligner-fastvit-t8-operators.json`
(`profile.ts`). All p50, milliseconds.

**A camera frame.** `camera` is how old the frame is when the detector gets it, from the camera's own
timestamp. The camera gave 720x960 frames for the 768x1024 asked for.

| Model                   | camera | copy | preprocess | model | decode | measure | total | to JS | decide | per second | page found |
| ----------------------- | ------ | ---- | ---------- | ----- | ------ | ------- | ----- | ----- | ------ | ---------- | ---------- |
| `docaligner-fastvit-t8` | 137    | 1.37 | 3.74       | 107   | 0.12   | 2.02    | 115   | 0.56  | 0.25   | 6.6        | 100 %      |
| `makeacopy-docquad`     | 139    | 1.35 | 2.97       | 84    | 0.03   | 1.98    | 91    | 0.53  | 0.25   | 6.7        | 100 %      |
| `docaligner-lcnet100`   | 136    | 1.33 | 3.65       | 125   | 0.12   | 2.16    | 133   | 0.60  | 0.17   | 6.5        | 0 %        |
| `docaligner-lcnet050`   | 138    | 1.41 | 3.75       | 22    | 0.00   | 2.16    | 30    | 0.45  | 0.14   | 13.3       | 0 %        |

- The camera gives a frame about every 75 ms here. A detection that takes longer misses every second
  one: the default model would have to get under that line to give more results per second, and
  anything less only lowers the CPU use.
- `docaligner-lcnet100` and `docaligner-lcnet050` never found this page.

**A capture**, 15 photos of about 5 MP: 950 in all (900 to 1257).

| Step                                                                    | ms               |
| ----------------------------------------------------------------------- | ---------------- |
| The camera takes the photo                                              | 508              |
| Photo to an upright bitmap                                              | 65.5             |
| Finding the page                                                        | 176              |
| ... of which the model                                                  | 109              |
| ... of which waiting, mostly for the detection of a camera frame to end | 37.3 (17 to 115) |
| Straightening: reading the bitmap again, warp, filter                   | 17.6, 93.6, 7.7  |
| Saving the page                                                         | 57.4             |
| Saving the whole photo, at the same time as the last two                | 185              |

**Inside the default model**, 50 runs with ONNX Runtime's profiler and no camera (82 ms a run,
against 107 in the app: read the shares): convolutions 74 %, GELU 16 %, resizes 5 %.
Time does not follow the weights: stage 4 has 61 % of them and takes 9 % of the time, stage 1 has
1 % and takes 19 %.

```sh
# After building the example app for Android once (it extracts ONNX Runtime).
bun tools/benchmark/src/profile.ts --serial <adb serial> --model packages/models/docaligner-fastvit-t8
```

### Captures

`captures.ts` times automatic captures on a phone that stands still over a page, from "Scan again"
to the page, and gives up on one after 90 s:

```sh
# Open the example's Scanner tab with the page in view and wait for a captured page first.
bun tools/benchmark/src/captures.ts --serial <adb serial> --package dev.rnscanner.example --label <name> [--count 20] [--press]
```

It is there for the camera's focus. On the Galaxy A07 the continuous autofocus sometimes settles at a
wrong distance, reports that it is focused and stays there: the page is found but never sharp enough,
so it is never captured. The view's `refocus` prop asks for a new scan then. Runs of 2026-12-22, and the
last two of 2027-01-01:

| File                                   | Sharpness limit | `refocus` | Captures                                            |
| -------------------------------------- | --------------- | --------- | --------------------------------------------------- |
| `SM-A075M-captures-limit80-off.json`   | 80 (default)    | off       | 6, of which two took 55 and 78 s; then none in 90 s |
| `SM-A075M-captures-limit420-off.json`  | 420             | off       | 3 in up to 3.5 s; then none in 90 s                 |
| `SM-A075M-captures-limit420-on.json`   | 420             | on        | 20 of 20, median 3.3 s, longest 5.7 s               |
| `SM-A075M-captures-limit80-on.json`    | 80 (default)    | on        | 20 of 20, median 2.9 s, longest 3.4 s               |
| `SM-A075M-captures-2027-01.json`       | 80 (default)    | on        | 20 of 20, median 5.7 s, longest 6.0 s               |
| `SM-A075M-captures-focus-on-hold.json` | 80 (default)    | on hold   | 20 of 20, median 2.8 s, longest 3.4 s               |

- The first run is the fault as it happened. It did not come back with the default limit later that
  day, so the two that follow raise `minSharpness` to 420 for a page whose sharpness is about 550 in focus:
  a lens that is a little off then counts as blurred, and the same fault happens often. They compare
  `refocus` on and off; they are not the speed of captures with the default limit.
- With `refocus` on, a request made the page sharp again in about a second.
- On 2027-01-01 the fault came at every start of the camera: about half a second after it, the page's
  sharpness fell from some 440 to 20 and stayed there until `refocus` asked. Without it, in the same place,
  the page was not sharp again in 20 s, four times of four.
- Until then a capture waited for the focus and then for the hold, one after the other: 0.7 s to the first
  image, 1.5 s of blur, 1.05 s of focus scan, 1.05 s of hold and 0.95 s for the photo and the page. Since then
  the hold counts while only the lens is off, and the camera is asked as soon as the page is held
  (`refocus: true`, "on hold" in the table). That run was made in another place than the one before it. The
  two ways in turns, in that place, five and four captures: 2.8 to 3.0 s against 2.8 to 6.1 s, as the
  autofocus settled wrong in some. In the first place, where it always did: 3.0 s against 5.7 s (medians of six
  and five). Held by hand, with the whole page in view from the start: 2.8 to 3.0 s against 2.8 to 5.5 s (four
  each).
- A `captureMs` above 7000 in the two files with `refocus` off is wrong: the example then counted from
  the page before. That is fixed since; `waitMs`, which the table uses, is not affected.
- Not measured on an iPhone.
