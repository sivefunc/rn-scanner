# Plan 3: providers matrix, benchmark, calibration and first release

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A matrix of detector providers in the repo: each one a model package with its manifest,
measured by the same reproducible benchmark, so an app can keep the default (DocAligner FastViT-T8)
or choose another. Adding a model follows a written guide and passes one check command, in a PR.
Then calibrate the thresholds from data and publish the first release.

**Architecture:** A new workspace `tools/benchmark` (Bun CLI) runs the web pipeline
(`createEngine` from `packages/rn-scanner/src/web/engine.ts`, WebAssembly core, `onnxruntime-web`
on the wasm backend, one thread) over SmartDoc 2015 Challenge 1 and a deterministic synthetic set.
It writes one per-frame CSV (outside the repo) and one summary JSON per provider and dataset
(committed). The manifest gains a second output kind, `coords` (the model outputs the four corners
directly), decoded in the C++ core like `heatmap`. `bun run model:check` validates a model package
and runs it on synthetic scenes; CI runs it on every model package. Calibration and
`docs/PROVIDERS.md` read only the committed results. Device speed comes from the example app's live
screen, read by a host script over `adb`.

**Tech Stack:** Bun 1.4.5, TypeScript, `onnxruntime-web` 1.31.1 (already a dependency),
`jpeg-js` 0.4.4 (already a dependency), C++ core (native and `bun run wasm:build`). Python only
for the one-off NCNN-to-ONNX conversion of DocQuad (Task 5), with pinned requirements.

**Spec:** `docs/superpowers/specs/2026-11-28-document-scanner-library-design.md` (§2 goals 3 and
7, §5.3, §7 `tools/benchmark`, §8, §9, §10, §11).

## Decisions behind this plan

| Decision                                                                                                                                                                                                                                                                                                                                                  | Who                           |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------- |
| DocAligner FastViT-T8 stays the default. The other models are optional providers, measured and listed; none replaces it                                                                                                                                                                                                                                   | Maintainer, 2026-12-01        |
| Default switched to DocAligner LCNet-100 (level on SmartDoc, more pages found on the synthetic set), then back to FastViT-T8 the same day: LCNet-100 finds no page in the one real photo of the tests (`fixtures/notebook-on-desk.jpg`, where T8 does), and on the budget Android phone its inference is slower and its memory larger (`results/device/`) | Maintainer, 2026-12-02 (both) |
| An optional fallback model, off by default, no built-in fallback                                                                                                                                                                                                                                                                                          | Maintainer, 2026-12-02        |
| Two more synthetic datasets, large pages (`sizes`) and pages cut by the frame (`cut`); DocAligner FastViT-SA24 as an optional package downloaded from DocAligner's own site; charts in `docs/PROVIDERS.md` generated from the results                                                                                                                     | Maintainer, 2026-12-02        |
| Output kinds: `coords` (corners directly) in this plan; `mask` (document segmentation, corners fitted in the core) later                                                                                                                                                                                                                                  | Maintainer, 2026-12-01        |
| Adding a model: a guide for people and agents plus a check command, run by CI on PRs                                                                                                                                                                                                                                                                      | Maintainer, 2026-12-01        |
| SmartDoc results carry a note on which models list SmartDoc in their training data; a synthetic set nobody trained on is added                                                                                                                                                                                                                            | Maintainer, 2026-12-01        |
| The SmartDoc copy is the full set (24,889 frames); runs can subsample with `--every`                                                                                                                                                                                                                                                                      | Maintainer, 2026-12-01        |

## Global Constraints

- Numbers in docs come only from a script in the repo (spec §2 anti-goals). Every committed number
  is in a JSON file a script wrote.
- Datasets are never committed. SmartDoc is read from a directory given as `--smartdoc <dir>` (the
  extracted `frames.tar.gz` of release v2.0.0 of the dataset's GitHub copy: `metadata.csv.gz`
  plus `backgroundNN/<model>/frame_NNNN.jpeg`). No private path appears in the repo.
- No PII: the synthetic set is procedural (no photographs, no readable text), as
  `apps/example/scripts/render-replay-frames.ts` already is.
- No new npm dependency. The Python tool in Task 5 pins every package with `--require-hashes`.
- Model files (`*.onnx`) are never committed. They are downloaded from the manifest's `url` and
  checked by sha256.
- Model-specific constants live only in the manifest (spec §2 anti-goals): a new model of an existing
  output kind is a manifest and a file, no code.
- Corners: normalized to the upright image, ordered TL, TR, BR, BL as the detector labels them: by their place in the image (TL at the image's top left), for the built-in model and Apple Vision (maintainer decision, 2026-12-01).
- Hot path: `decodeCoords` follows the rules of `decodeHeatmaps` (no allocation, no exceptions).
- A PR that touches native code is built for Android and iOS locally before it merges (Task 4).

## Review Focus

1. A frame where the model finds no quad: JI is 0 and the frame counts. It is not skipped. Test in
   Task 1.
2. A predicted quad partly outside the document, or covering more than it: clipping and area are
   right. Tests in Task 1.
3. A page rotated in the frame, so its own TL is not the image's top-left: JI does not depend on
   corner order, and corner error pairs corners by place (the closest of the four ways to start the annotated quad). Test in Task 1.
4. A `coords` model whose presence output is low but whose points still form a quad: `found` is
   false. And corners outside 0..1 or a mirrored quad: `found` is false. Tests in Task 4.
5. A model with the right shapes but the wrong normalization (`input.scale` 1 instead of 1/255 on
   T8, which barely reacts to a wrong channel order: 33 vs 29 of 50 pages found): `model:check`
   fails it and points at the preprocessing fields to compare. Test in Task 3.

---

### Task 1: Benchmark on SmartDoc 2015

**Files:**

- Create: `tools/benchmark/package.json` (name `rn-scanner-benchmark`, private, scripts `bench`,
  `calibrate`, `providers:report`)
- Create: `tools/benchmark/src/metrics.ts`, `tools/benchmark/src/metrics.test.ts`
- Create: `tools/benchmark/src/smartdoc.ts`, `tools/benchmark/src/smartdoc.test.ts`
- Create: `tools/benchmark/src/run.ts` (the CLI), `tools/benchmark/src/pipeline.ts`
- Create: `tools/benchmark/README.md` (how to get SmartDoc, its license CC BY 4.0 and citation,
  every command)
- Modify: root `package.json` workspaces: add `"tools/*"`; root scripts `bench`
- Create: `tools/benchmark/results/` (summary JSON files, committed)

**Interfaces:**

- Produces:
  - `homography(from: Quad4, to: Quad4): Mat3` and `applyH(h: Mat3, p: Pt): Pt`, where `Pt = { x: number; y: number }` and `Quad4 = readonly [Pt, Pt, Pt, Pt]`, in pixels.
  - `polygonArea(poly: readonly Pt[]): number`: shoelace formula, absolute value.
  - `clipConvex(subject: readonly Pt[], clip: readonly Pt[]): Pt[]` (Sutherland–Hodgman).
  - `jaccardSmartDoc(pred: Quad4 | null, gt: Quad4, docW: number, docH: number): number`. This is the official protocol: map `pred` through the homography that takes `gt` to the rectangle `(0,0) (docW,0) (docW,docH) (0,docH)`, then take the IoU against that rectangle. `null` gives 0.
  - `cornerErrorPct(pred: Quad4, gt: Quad4, imgW: number, imgH: number): number`: the mean corner distance as a percentage of the image diagonal. Corners are paired by place: the closest of the four ways to start the annotated quad.
  - `loadSmartDoc(dir: string, every: number): AsyncIterable<SmartDocFrame>`, where `SmartDocFrame = { id: string; background: string; path: string; gt: Quad4; docW: number; docH: number }`. `id` is `backgroundNN/<model>/frame_NNNN`. SmartDoc's CSV order tl, bl, br, tr becomes TL, TR, BR, BL. `every` keeps frames whose index satisfies `(frame_index - 1) % every === 0`.
  - `createBenchPipeline(manifestPath: string, modelPath: string): Promise<{ detect(img: Pixels, crop?: Rect): Promise<FrameResult>; manifest: ModelManifest }>`. It is `createEngine` with `onnxruntime-web`, wasm backend, `numThreads = 1`, the same setup as `packages/rn-scanner/src/e2e.test.ts`.
  - The per-frame CSV goes to `--out <dir>/<provider>-<dataset>.csv.gz`. Columns: `id,background,found,confidence,ji,cornerErrPct,coverage,brightness,sharpness,glare,inferMs`.
  - The summary JSON goes to `tools/benchmark/results/<provider>-<dataset>.json`. Type `BenchSummary = { provider: string; modelSha256: string; dataset: 'smartdoc15-ch1' | 'synthetic'; every: number; frames: number; found: number; meanJI: number; meanJIByBackground: Record<string, number>; cornerErrPct: { p50: number; p95: number }; falsePositiveRate: number | null; trainingData: string; runtime: string; date: string }`.

- [ ] **Step 1: Write the metric tests** in `metrics.test.ts`:
  - `jaccardSmartDoc(gt, gt, 100, 141) === 1` within 1e-9.
  - A prediction that is the GT shifted by half the document width gives `1/3` within 1e-9.
  - A prediction twice the size of the GT, centered, gives `0.25`.
  - `null` gives `0`.
  - A rotated GT (the page's TL at the image's top-right) with an identical prediction gives `1`.
  - `cornerErrorPct` for a prediction off by 3, 4 pixels at every corner on a 300×400 image gives `5 / 500 * 100 = 1`.
  - `clipConvex` of two unit squares offset by 0.5 has area `0.25`.
- [ ] **Step 2: Run** `bun test tools/benchmark/src/metrics.test.ts`. Expected: FAIL, the module is missing.
- [ ] **Step 3: Implement `metrics.ts`.** Solve the homography with the 8×8 direct linear transform and Gaussian elimination. Polygons are counter-clockwise or clockwise; take the absolute area.
- [ ] **Step 4: Run it again.** Expected: PASS.
- [ ] **Step 5: Write `smartdoc.test.ts`.** It parses an inline 3-row CSV in SmartDoc's header order (`bg_name,...,tl_x,tl_y,bl_x,bl_y,br_x,br_y,tr_x,tr_y`) and checks the corner reorder and `every = 2`. Implement `smartdoc.ts`: read `metadata.csv.gz` with `node:zlib` `gunzipSync`.
- [ ] **Step 6: Implement `pipeline.ts` and `run.ts`.**
  - Usage: `bun run bench --provider <model package dir> --dataset smartdoc --smartdoc <dir> [--every N] --out <dir>`.
  - Decode JPEGs with `jpeg-js`.
  - Print progress every 500 frames.
  - The summary prints the training-data note.
- [ ] **Step 7: Smoke run** with `--every 50` (about 500 frames) on `docaligner-fastvit-t8`. Expected: meanJI above 0.95. DocAligner publishes 0.9906 for T8; the gap comes from our argmax decoder and the possible train/test overlap, and the README says so.
- [ ] **Step 8: Full run** with `--every 1` (24,889 frames). Commit the summary JSON. Write the run time in the README.
- [ ] **Step 9: Commit** `feat(benchmark): SmartDoc 2015 accuracy benchmark`.

### Task 2: Synthetic set and scenes with no document

**Files:**

- Create: `tools/benchmark/src/render.ts`: page, procedural backgrounds, perspective. Moved out of `apps/example/scripts/render-replay-frames.ts`.
- Modify: `apps/example/scripts/render-replay-frames.ts`, to import `render.ts`.
- Create: `tools/benchmark/src/synthetic.ts`, `tools/benchmark/src/synthetic.test.ts`
- Modify: `tools/benchmark/src/run.ts` (`--dataset synthetic`)

**Interfaces:**

- Consumes: Task 1's metrics, pipeline and CSV/JSON writers.
- Produces:
  - `renderScene(seed: number, kind: 'page' | 'empty'): { pixels: Pixels; quad: Quad4 | null; params: SceneParams }`. It is deterministic. `SceneParams = { aspect: number; coverage: number; rotationDeg: number; tiltDeg: number; background: 'noise' | 'wood' | 'checker' | 'gradient'; gain: number; blurSigma: number }`.
  - The set is seeds `0..999` of kind `page` and `1000..1199` of kind `empty`, at 1080×1440 (the 3:4 camera frame). The JI reference for a synthetic page uses `docW`/`docH` from its aspect (height 1000).
  - `falsePositiveRate` = found / empty scenes.

- [ ] **Step 1: Move the drawing code to `render.ts`.** Regenerate the replay frames. `git diff --stat apps/example/assets/replay` must show no change, so the PNGs stay byte-identical.
- [ ] **Step 2: Write `synthetic.test.ts`:**
  - the same seed gives the same pixels (hash);
  - an `empty` scene has `quad === null`;
  - for seed 7, the quad's area divided by the image area is within 0.01 of `params.coverage`;
  - the parameter ranges hold over seeds 0..999: aspect in {1.414 A4, 1.294 Letter, 3.0 receipt, 1.586 ID-1 card}, coverage 0.08–0.92, rotation 0–360, tilt 0–35°, gain 0.3–1.2, blur sigma 0–3.
- [ ] **Step 3: Implement `synthetic.ts`.**
  - Use a mulberry32 random generator.
  - Sample the page with an inverse homography and bilinear filtering.
  - Apply the gain and a separable Gaussian blur.
  - Skip pages whose quad falls outside the image: redraw with the next sub-seed.
- [ ] **Step 4: Run** the synthetic set on DocAligner. Commit `results/docaligner-fastvit-t8-synthetic.json`.
- [ ] **Step 5: Commit** `feat(benchmark): synthetic scenes and no-document scenes`.

### Task 3: `model:check`, one fetch for every model, and the guide to add a model

Today each model package carries its own copy of `scripts/fetch.ts` with the URL in the code. After
this task, the manifest says where the file comes from, one shared command downloads it, and one
command tells a contributor (person or agent) whether a model package is ready for a PR.

**Files:**

- Modify: `packages/rn-scanner/src/manifest.ts` (+ test): a required `url` (https, where the `.onnx` is downloaded from)
- Modify: `packages/models/docaligner-fastvit-t8/manifest.json` (`url` of the existing release asset), its `package.json` (`fetch` runs the shared script); delete its `scripts/fetch.ts`
- Create: `tools/benchmark/src/fetch.ts`, `tools/benchmark/src/check.ts`, `tools/benchmark/src/check.test.ts`
- Create: `docs/ADDING-A-MODEL.md`
- Modify: `AGENTS.md` (link to the guide and the two commands), `.github/workflows/ci.yml` (`wasm` job: fetch and check every model package), `.coderabbit.yaml` (path rule for `packages/models/**`: manifest complete, license of code and weights, training data stated, no `.onnx` committed)

**Interfaces:**

- Consumes: Task 1's `createBenchPipeline`, Task 2's `renderScene` and the metrics.
- Produces:
  - `bun run model:fetch <package dir>`: downloads `manifest.url` to `<package dir>/<manifest.file>`, checks the sha256, and skips the download when the file is already there with the right hash.
  - `bun run model:check <package dir> [--smartdoc <dir> --every N]`. It exits 0 only when every check passes, and prints one line per check. The checks, in order:
    1. The manifest parses (license, sha256 and url required).
    2. The file's sha256 matches.
    3. The model loads in `onnxruntime-web`, and its tensor names and shapes match the manifest (`checkModelShapes`).
    4. **Smoke:** 50 easy synthetic pages (coverage at least 0.4, tilt at most 10°, blur sigma at most 1). The median corner error must be at most 5 % of the diagonal (3 % in the first draft; raised by the maintainer after DocAligner LC050, correctly set up, measured 4.4 %).
    5. **Empty scenes:** 50 synthetic scenes with no page. At most 20 % may be found (10 % in the first draft; raised by the maintainer after LC050 found one in 12 %).
    6. With `--smartdoc`, it also runs the benchmark and writes the summaries.
  - When check 4 fails, `check.ts` reruns the smoke with the channel order swapped, then with the corners in the opposite order. It names one as the likely mistake only when it reads clearly better (at least 10 more pages found of 50 and a lower median corner error, `diagnoseSmoke`); otherwise it says it could not tell.
  - `checkSmoke(results: readonly SmokeCase[]): { pass: boolean; medianCornerErrPct: number }`, a pure function, tested alone.

- [ ] **Step 1: Write `check.test.ts`:**
  - `checkSmoke` with corner errors `[1, 2, 2.5]` passes, and with `[2, 4, 5]` fails;
  - on the T8 model (skipped when the `.onnx` is missing), a manifest with `input.scale` 1 instead of 1/255 fails check 4, and the line names `input.scale` among the fields to compare (a flipped `channels` does not fail T8's smoke, so it cannot be the test).
- [ ] **Step 2: Implement `fetch.ts`** and the `url` field. Move T8 to it. Run `bun run model:fetch packages/models/docaligner-fastvit-t8`. Expected: "already present, sha256 ok".
- [ ] **Step 3: Implement `check.ts`.** Run `bun run model:check packages/models/docaligner-fastvit-t8`. Expected: all checks pass.
- [ ] **Step 4: Write `docs/ADDING-A-MODEL.md`.** It is written for people and for coding agents: numbered steps, each with the command and the expected output.
  1. Licenses: the code, the weights, and what the training data allows. A model goes in only if its weights license allows redistribution.
  2. Getting an ONNX file: from PyTorch (`torch.onnx.export`, opset 17); from TFLite or a SavedModel (`tf2onnx`); from NCNN (Task 5's converter as the worked example). Fixed batch of 1.
  3. Reading the preprocessing from the upstream code: size, resize mode, channel order, scale, mean and std. The guide shows where to find each one, using T8 and LC050 as examples.
  4. Picking the output kind (`heatmap` or `coords`), and filling in the manifest. Every field is in a table.
  5. `model:fetch`, `model:check`, and the benchmark with SmartDoc.
  6. Opening the PR: what CI runs, and what the review checks.

  A model whose output kind does not exist yet needs a decoder in the core. The guide links the `coords` commit from Task 4 as the example.

- [ ] **Step 5: CI.** In the `wasm` job, after the build, run a loop over `packages/models/*`: `model:fetch` then `model:check`. The `.onnx` is cached by manifest hash, as T8 is today.
- [ ] **Step 6: Commit** `feat: model:check, shared model fetch and the guide to add a model`.

### Task 4: Output kind `coords`, with DocAligner LC050

A `coords` model outputs the four corners directly instead of four heatmaps. The first one is
DocAligner's point-regression LC050 (`lcnet050_p_multi_decoder_l3_d64_256_fp32.onnx`, listed in
upstream `docaligner/point_reg/infer.py` with a Google Drive `file_id`). Per that file:

- input `img`, 256×256, stretched, /255, NCHW;
- outputs `points` (8 values: x, y per corner, normalized to the input) and `has_obj` (a page is
  present when it is above 0.5).

The authors report a SmartDoc JI of 0.9596 (0.9199 on background 5) at 0.22 GFLOPs, against 1.7
for T8. The same kind covers DocCornerNet and LDRNet if they are converted to ONNX later.

**Files:**

- Modify: `cpp/core/include/rnscanner/decode.hpp`, `cpp/core/src/decode.cpp`, `cpp/core/tests/decode_test.cpp`
- Modify: `cpp/core/wasm/exports.cpp`, `packages/rn-scanner/src/web/core.ts`
- Modify: `packages/rn-scanner/src/manifest.ts` (+ test), `src/types.ts` (`DetectorModel`), `src/detectorModel.ts`
- Modify: `packages/rn-scanner/src/web/engine.ts` (+ test): `RunModel` returns named outputs; decode by kind
- Modify: `packages/rn-scanner/cpp/OrtSession.cpp/.hpp`, `HybridDocumentDetector.cpp`, `detectorCommon.cpp`: read every output the manifest names; decode by kind
- Modify: `packages/rn-scanner/src/specs/DocumentDetector.nitro.ts` if the model config crosses Nitro, then `bun run specs`
- Create: `packages/models/docaligner-lcnet050/` (same layout as `docaligner-fastvit-t8`)

**Interfaces:**

- Produces:
  - In the manifest, `output` becomes a union. `{ kind: 'heatmap'; name; shape: [4, h, w] }` stays. The new kind is `{ kind: 'coords'; name: string; layout: 'xy' | 'yx'; order: [Corner, Corner, Corner, Corner]; presence?: { name: string; threshold: number } }`, with `Corner = 'TL' | 'TR' | 'BR' | 'BL'`. `order` is the model's corner order; it is mapped to TL, TR, BR, BL. Everything a model needs is in the manifest.
  - `Detection decodeCoords(const float* points, const float* presence, float threshold, const CornerOrder& order, bool yx, const InputTransform& toImage)` in `decode.hpp`.
    - `points` holds 8 floats normalized to the model input.
    - `presence` may be null, meaning no presence output.
    - `found` is true only when the presence is at or above `threshold` and the mapped quad passes `isValidQuad`.
    - `confidence` is the presence value, or 1 when there is none.
    - `peaks` are all set to `confidence`.
    - It does not allocate and does not throw.
  - The wasm export `decodeCoords` and `Core.decodeCoords(points: Float32Array, presence: number | null, threshold: number, order: readonly Corner[], yx: boolean, transform: InputTransform): DecodedQuad`.
  - `RunModel = (input: Float32Array, dims: readonly number[]) => Promise<Readonly<Record<string, Float32Array>>>`.

- [ ] **Step 1: Write the C++ tests** in `decode_test.cpp`:
  - identity transform, points `(0.1,0.1) (0.9,0.1) (0.9,0.9) (0.1,0.9)`, presence 0.9 gives `found`, confidence 0.9, and the same corners;
  - presence 0.4 with threshold 0.5 gives `!found`;
  - `order` `TL, BL, BR, TR` reorders correctly;
  - `yx` swaps x and y;
  - a mirrored quad gives `!found`;
  - a letterbox transform maps corners like the heatmap test does.
- [ ] **Step 2: Run** `bun run cpp:test`. Expected: FAIL, `decodeCoords` is missing.
- [ ] **Step 3: Implement `decodeCoords`.** Run `bun run cpp:test`. Expected: PASS.
- [ ] **Step 4: Export it to wasm and the `Core` type.** Add the parity case to `core.test.ts`: the same inputs as Step 1, the same quads as native within 1e-6. Run `bun run wasm:build && bun run wasm:test`.
- [ ] **Step 5: Manifest.**
  - `parseManifest` accepts the `coords` kind and refuses an `order` that is not a permutation of the four corners.
  - The manifest tests cover both.
  - `checkModelShapes` checks `points` as `[1, 8]` (or `[1, 4, 2]`) and the presence as `[1, 1]` or `[1]`.
- [ ] **Step 6: Web engine.** `createEngine` decodes by kind, and `engine.test.ts` gets a `coords` case with a fake `RunModel`. The worker returns every named output.
- [ ] **Step 7: Native.** `OrtSession` reads the output names from the model config, and `HybridDocumentDetector` decodes by kind. Run `bun run native:test`.
- [ ] **Step 8: Write the LC050 package.**
  - Download from upstream's link, record the sha256, and publish it as the release asset `models-docaligner-lcnet050-v1` (approved with Task 5's assets). The manifest's `url` points there.
  - Read the corner order and whether `has_obj` is a probability from upstream's training repository or by running it on synthetic seed 7, and write the source in the package README.
  - The manifest uses `kind: 'coords'`. `channels` follows upstream (`cb.imread` gives BGR, as for T8).
- [ ] **Step 9:** Run `model:check packages/models/docaligner-lcnet050`. Expected: all checks pass. Then run the benchmark on both datasets and commit the two summaries. Add the `coords` section to `docs/ADDING-A-MODEL.md`.
- [ ] **Step 10: Build** the example app for Android (A07) and the iOS simulator, as AGENTS.md asks for native changes. On both, the Self-test tab passes and the Replay tab finds the pages with LC050 selected.
- [ ] **Step 11: Commit** `feat: coords output kind, DocAligner LC050 provider`.

### Task 5: Two more heatmap providers: MakeACopy DocQuad and DocAligner LC100

Both are optional providers for the matrix. Neither replaces the default.

**DocQuad** is shipped by MakeACopy only as NCNN (`.param`/`.bin`, converted from ONNX opset 17).
MakeACopy does not publish the ONNX file or the checkpoint ("Datasets and intermediate checkpoints
are not redistributed", training README). The graph has only standard layers: Convolution 40,
ConvolutionDepthWise 15, InnerProduct 16 (squeeze-excite), HardSwish 20, HardSigmoid 8, Pooling 8,
BinaryOp 21, Interp 3, Split 22. That is why it can be converted back. Inputs are RGB, /255,
NCHW, 256×256 with black letterbox padding (`DocQuadDetector.java`). Outputs are `out0` (4 corner
maps, 64×64, no activation after the last convolution) and `out1` (a mask, 64×64, unused until the
`mask` kind exists).

**LC100** is a lighter version of T8 with the same output kind and preprocessing
(`lcnet100_h_e_bifpn_256_fp32.onnx`, upstream `docaligner/heatmap_reg/infer.py`). The authors
report a SmartDoc JI of 0.9892, against 0.9906 for T8, at 1.6 GFLOPs against 1.7. It needs only a
manifest.

**Files:**

- Create: `packages/models/makeacopy-docquad/{package.json,manifest.json,README.md,LICENSE,NOTICE,tsconfig.json}`
- Create: `packages/models/makeacopy-docquad/scripts/convert/{convert.py,check.py,requirements.txt,README.md}`
- Create: `packages/models/docaligner-lcnet100/` (same layout as `docaligner-fastvit-t8`)
- Create: `tools/benchmark/src/docquad.test.ts`, which is skipped when the `.onnx` is missing.

**Interfaces:**

- Consumes: Task 3's `model:fetch` and `model:check`.
- Produces:
  - `docquadnet256.onnx`, with input `in0` `[1,3,256,256]` and output `heatmap` `[1,4,64,64]`. The output is `Sigmoid(out0)`, appended by the converter so that values are 0..1 as `decodeHeatmaps` expects. Only if MakeACopy's postprocessor treats `out0` as probabilities already is no Sigmoid added; the converter README records which.
  - The DocQuad manifest: `id: makeacopy-docquad`, `input: { name: in0, width: 256, height: 256, layout: NCHW, channels: RGB, scale: 1/255, mean: [0,0,0], std: [1,1,1], resize: letterbox, pad: 0, crop: visible-preview }`, `output: { kind: heatmap, name: heatmap, shape: [4,64,64] }`, and `decoder.threshold` taken from MakeACopy's postprocessor, with the line cited in the README.
  - Its `trainingData`: "UVDoc, SmartDoc 2015 (sequence-disjoint split), DTD textures (research-use statement), per MakeACopy's training README".

- [ ] **Step 1: Pin the source.**
  - Take the MakeACopy commit with `gh api repos/egdels/makeacopy/commits/main --jq .sha`.
  - Download `app/src/main/assets/docquad/*` at that commit and check `SHA256SUMS`.
  - Write the SHA in the converter README.
- [ ] **Step 2: Read MakeACopy's postprocessor** (`DocQuadPostprocessor.java`). Write three facts in the converter README, each with a line reference:
  - the corner channel order;
  - whether `out0` gets a sigmoid;
  - the pixel-center convention from a 64×64 cell to the 256 input.

  If the convention is not `(cx + 0.5) / 64`, **stop and report to the maintainer** before adding any manifest field.

- [ ] **Step 3: Write `convert.py`.**
  - Parse `.param` (format version 7767517) and read `.bin` in layer order. Handle NCNN's 4-byte storage flag per weight blob (fp32 or fp16).
  - Emit the same graph as ONNX (opset 17) with `onnx.helper`.
  - Append the Sigmoid if Step 2 says so.
- [ ] **Step 4: Write `check.py`.**
  - Run NCNN (the `ncnn` Python package) and ONNX Runtime (`onnxruntime` 1.31.1) on 20 SmartDoc frames, letterboxed as `DocQuadDetector.java` does.
  - Expected: the largest absolute difference of `out0` (before the Sigmoid) is at most 1e-4 on every frame.
  - **Stop rule:** if it is not met after one working day, stop and report the difference per layer to the maintainer.
- [ ] **Step 5: Write `docquad.test.ts`.** Synthetic seed 7 at 1920×1080 (16:9, letterbox on two sides): corner error below 2 % of the diagonal, corners in order TL, TR, BR, BL.
- [ ] **Step 6: Write both packages.**
  - LICENSE: Apache-2.0 text.
  - NOTICE: the upstream attribution. DocQuad's also says "converted from NCNN to ONNX by scripts/convert".
  - DocQuad's README names the DTD research-use statement as a licensing note.
- [ ] **Step 7: Publish the release assets** `models-makeacopy-docquad-v1` and `models-docaligner-lcnet100-v1` (`gh release create`). The maintainer approves this at plan review; it is outward-facing. Put each `url` and sha256 in the manifest.
- [ ] **Step 8:** Run `model:check` on both. Expected: all checks pass. Then run the benchmark on both datasets for each, and commit the four summary JSONs.
- [ ] **Step 9: Commit** `feat(models): MakeACopy DocQuad (converted to ONNX) and DocAligner LC100`.

### Task 6: Device performance run

The live screen already shows the 60 s median of the timings
(`apps/example/src/LiveDebugScreen.tsx`). This task turns it into the measurement spec §8 asks for.

**Files:**

- Create: `apps/example/src/perf.ts`, `apps/example/src/perf.test.ts`
- Modify: `apps/example/src/LiveDebugScreen.tsx`. Add a "Run 120 s" button and a model switch listing every model package the app depends on.
- Modify: `apps/example/package.json`: add the LC050, LC100 and DocQuad packages as workspace dependencies.
- Create: `tools/benchmark/src/device.ts`

**Interfaces:**

- Consumes: Tasks 4 and 5 (the model packages).
- Produces:
  - `summarize(samples: readonly PerfSample[], durationMs: number): PerfSummary`. `PerfSample = { tMs: number; preprocessMs: number; inferMs: number; decodeMs: number }`. `PerfSummary = { detectionsPerS: number; preprocessMs: P; inferMs: P; decodeMs: P; totalMs: P }` with `P = { p50: number; p95: number }`, nearest-rank percentiles.
  - `benchLine(s: PerfSummary, provider: string, platform: string): string` gives `RNSCANNER_BENCH ` + JSON, under 1,000 characters.
  - `bun tools/benchmark/src/device.ts --serial <adb serial> --package <app id> [--soak <minutes>]`. It clears logcat and waits for the line. It samples `adb shell dumpsys meminfo <app id>` TOTAL PSS every 5 s. It writes `tools/benchmark/results/device/<model>-<provider>.json`, where `<model>` comes from `adb shell getprop ro.product.model`. With `--soak` it also fails on a logcat `FATAL` / `SIGABRT` for the app or a change of its PID.

- [ ] **Step 1: Write `perf.test.ts`:**
  - the p50/p95 of `[1..100]` are 50 and 95;
  - one sample gives that sample for both;
  - `detectionsPerS` of 600 samples over 120,000 ms is 5;
  - `benchLine(...).length < 1000`.
- [ ] **Step 2: Implement `perf.ts`.** Expected: PASS.
- [ ] **Step 3: Change the screen.** The button runs for 120 s, then shows the summary and logs `benchLine`. On the web, memory is "not measured".
- [ ] **Step 4: Measure.**
  - Run on the A07 with `CI=1 npx expo run:android`, taking a screenshot before touching the phone.
  - Do one run per model, pointed at a printed synthetic page.
  - Commit one device JSON per model.
  - Do the same in Zen on the Mac for the desktop-browser column.
- [ ] **Step 5: Commit** `feat(example): 120 s performance run with a device report`.

### Task 7: Calibrate the thresholds with data

**Files:**

- Create: `tools/benchmark/src/calibrate.ts`, `tools/benchmark/src/calibrate.test.ts`
- Create: `tools/benchmark/results/calibration.json`
- Create: `packages/rn-scanner/cpp/tests/vision_bench.mm`, plus a macOS-only target in `packages/rn-scanner/cpp/tests/CMakeLists.txt`
- Modify: `packages/rn-scanner/src/logic/quality.ts` (`QUALITY_PRESETS`), `src/logic/redetect.ts` (`DEFAULT_REDETECT_MARGIN`), `src/providers/appleVision.ts` (`DEFAULT_MIN_CONFIDENCE`), and their tests where they pin values.

**Interfaces:**

- Consumes: the default model's (T8) per-frame CSVs (Tasks 1 and 2) and `renderScene` params.
- Produces: `calibration.json`, `{ minCoverage, maxCoverage, maxAngleDevDeg, minBrightness, minSharpness, redetectMargin, appleVisionMinConfidence }` per preset. Each value comes with the rule and the bin counts behind it.

The rules, to be confirmed by the maintainer at plan review. Bins are 0.05 wide and need at least 100
frames.

| Value                                             | Rule                                                                                                |
| ------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `balanced`                                        | median JI ≥ 0.95                                                                                    |
| `strict`                                          | median JI ≥ 0.98                                                                                    |
| `permissive`                                      | median JI ≥ 0.90                                                                                    |
| `minCoverage`                                     | the smallest coverage bin that meets the preset's JI, on both datasets                              |
| `maxCoverage`                                     | the largest such bin, synthetic set only: SmartDoc has few close frames                             |
| `minBrightness`, `minSharpness`, `maxAngleDevDeg` | the same rule on the synthetic set, whose gain, blur and tilt sweep them                            |
| Glare                                             | stays: neither set has glare. `calibration.json` says "not calibrated".                             |
| `redetectMargin`                                  | the smallest margin in {0.05, 0.10, 0.15, 0.20, 0.30} whose mean JI is within 0.002 of the best     |
| `appleVisionMinConfidence`                        | the smallest value that keeps the false-positive rate at or below 1 % on the empty synthetic scenes |

How the last two are measured:

- **`redetectMargin`:** SmartDoc frame `t - 5` is "live" and frame `t` is "the photo". Detect on `t` within `cropAround(live, m)`, as the library's `around-live` mode does. Every 10th frame.
- **`appleVisionMinConfidence`:** run `vision_bench` on macOS over SmartDoc every 10th frame and the synthetic set. Write in the JSON that this was measured on macOS, not on an iPhone.

- [ ] **Step 1:** Write `calibrate.test.ts`: the bin rule on a hand-made 3-bin table picks the expected bin, and a bin under 100 frames is skipped.
- [ ] **Step 2:** Implement `calibrate.ts` and run it. Commit `calibration.json`.
- [ ] **Step 3:** Write `vision_bench.mm`: it reads image paths from stdin and prints one JSON line per image, `{ path, found, confidence, quad }`. Build it with `bun run native:test` on macOS. Run it and feed its output to `calibrate.ts --vision <file>`.
- [ ] **Step 4:** Copy the values into the three source files, each with a comment naming `calibration.json`. Update the tests that pin them. Run `bun run test`.
- [ ] **Step 5: Commit** `feat: thresholds calibrated on SmartDoc and synthetic data`.

### Task 8: The providers matrix, `docs/PROVIDERS.md`

**Files:**

- Modify: spec §5.3 and §10: DocAligner T8 stays the default; the other models are optional providers in the matrix (maintainer decision, 2026-12-01). Spec §9 gains the output kind column.
- Create: `tools/benchmark/src/providers.ts`, `tools/benchmark/third-party.json`, `docs/PROVIDERS.md` (generated)
- Modify: `.github/workflows/ci.yml` (`js` job: `bun run providers:report --check`), `README.md` (link)

**Interfaces:**

- Consumes: every `results/*.json` file, `results/device/*.json` and `calibration.json`.
- Produces: `bun run providers:report [--check]`. `--check` exits 1 when the committed page differs from the generated one.

- [ ] **Step 1:** Write `third-party.json`: FairScan, Scanbot, Dynamsoft, Genius Scan, ML Kit document scanner and Apple VisionKit. For each: license, link, how to plug it in, and their own published numbers with the source URL, labeled as theirs. Facts come from `research/` notes, rechecked on the day of writing.
- [ ] **Step 2:** Write `providers.ts`. The page has:
  - one table with a row per model package (default first, marked): output kind, input size, license of code and weights, file size, npm package, SmartDoc JI, synthetic JI, corner error p50/p95, false-positive rate, A07 detections/s and p95 total, desktop browser, and "iPhone: not measured";
  - a column "SmartDoc in training data";
  - the third-party table below it, never ranked with ours.
- [ ] **Step 3:** Generate the page, add the CI check, and commit `docs: providers page generated from the benchmark`.

### Task 9: First release

The maintainer decides at plan review:

- the npm name (spec §11; `npm view <name>` checks it is free);
- the version (proposed `0.1.0`: the spec keeps 1.0 for after the soak and an iPhone run);
- which model packages are published to npm with the library (T8 always).

**Files:**

- Modify: `packages/rn-scanner/package.json` and the model packages' `package.json` (name, version, `private` removed, `repository`, `files`)
- Create: `CHANGELOG.md` (Keep a Changelog format; entries for plans 1 to 3)
- Modify: `README.md` (install from npm), `AGENTS.md` (release steps)

- [ ] **Step 1:** Set names and versions. Run `npm pack --dry-run` in each package, and check that no `.onnx`, fixture, build directory or `node_modules` is listed.
- [ ] **Step 2:** Write `CHANGELOG.md`.
- [ ] **Step 3: Soak.**
  - Run `bun tools/benchmark/src/device.ts --soak 30` on the A07, on the Scanner tab, pointed at a printed synthetic page.
  - Expected: no crash and the same PID after 30 minutes. Commit the soak JSON (PSS over time).
- [ ] **Step 4:** Merge to `main`, then tag `v0.1.0`. the maintainer says "push" for the tag. Expected: CI's `android` job (including the 16 KB check) and `ios` job pass on the tag.
- [ ] **Step 5:** Publish to npm (`npm publish` per package) and create the GitHub release with the changelog section. the maintainer runs or approves each command.

## How the work lands

Six PRs, stacked, merged bottom-up with merge commits:

1. Tasks 1–2 (benchmark)
2. Task 3 (model:check, fetch, guide)
3. Task 4 (`coords`, native: built for Android and iOS locally before it merges)
4. Task 5 (two heatmap providers)
5. Tasks 6–8 (device run, calibration, providers matrix)
6. Task 9 (release)

CodeRabbit reviews one draft PR with the whole stack, at most 100 files (split in two drafts if it
is larger). There is one review at the end of each block, not per task.

## Later (not in this plan)

- Output kind `mask`: a document mask, with the four corners fitted in the C++ core. It would read
  DocQuad's `out1` and segmentation models (decided 2026-12-01: both kinds, `coords` first).
