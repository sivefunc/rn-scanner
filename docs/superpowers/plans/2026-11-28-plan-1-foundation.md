# Plan 1: Foundation (repo, C++ core, WASM, model package, decision logic)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Everything of `rn-scanner` that can be built and proven on a laptop: the repo and its
gates, the shared C++ core, the same core as WebAssembly, the DocAligner model package, and the
TypeScript decision layer. No device needed. Plan 2 (native module, views, web, example) and
Plan 3 (benchmark, providers, second model, release) build on this.

**Architecture:** A pure C++20 core (`cpp/core`) holds all pixel math and model decoding; it is
compiled natively for host tests now (and into the RN module in Plan 2) and to `core.wasm` for Web.
A TypeScript decision layer (`packages/rn-scanner/src/logic`) turns detections into stable quads,
quality checks, guidance and auto-capture, identically on every platform.

**Tech Stack:** Bun 1.4.5 (workspaces, `bun test`, `bun fmt`, `bun check`), Biome (lint only),
C++20 + CMake + doctest (tests only), Emscripten, onnxruntime-web (tests only), GitHub Actions,
CodeRabbit.

**Spec:** `docs/superpowers/specs/2026-11-28-document-scanner-library-design.md`

## Global Constraints

- License MIT. Public repo: neutral wording; no people's names, internal project names, private
  paths; never quote maintainer messages. No PII in any file, fixture or screenshot.
- Every change lands through a pull request against `main` (one PR per task), CI green, CodeRabbit
  review addressed. Commits: Conventional Commits.
- Less is more: no option, file or dependency without a use in this plan. The C++ core library
  depends on the C++ standard library only (doctest is a test-only dependency).
- Every public symbol (C++ header, exported TS) has a doc comment stating what, units, coordinate
  space and threading where relevant. Comments explain _why_ for platform quirks, with a source.
- Coordinates crossing any API are **normalized to the upright image**: x right, y down, 0..1.
  Corner order is always TL, TR, BR, BL.
- Tests only where a defect would be silent (pixel math, coordinates, corner order, decoding,
  state machines, native-vs-wasm parity). No red-green ceremony.
- Toolchain: Bun ≥ 1.4.5. Lint with Biome (lint-only; `bun lint` is canary-only, oven-sh/bun#46438).
  Format TS/JSON/MD with `bun fmt`, C++ with `clang-format`.

## Review Focus

1. **Android row padding** (`rowStride > width`) and NV12 vs I420 chroma layout: a converter that
   ignores them produces sheared or color-shifted tensors with no error. → Task 2 tests.
2. **Channel order** (BGR vs RGB): the model returns plausible-looking garbage on the wrong order.
   → Task 6 end-to-end golden test.
3. **Orientation**: corners mapped through the wrong rotation look fine on symmetric documents.
   → Task 2 rotation test with an asymmetric marker, Task 3 corner-order test after rotation.
4. **Degenerate quads** (collinear or self-intersecting corners near 45°): must not be reported as
   found. → Task 3 tests.
5. **Auto-capture firing on a moving or partly visible document**. → Task 7 tests.

---

### Task 1: Repository, gates and conventions

**Files:**

- Create: `package.json` (private root, `"workspaces": ["packages/*", "packages/models/*"]`,
  scripts `fmt`, `fmt:check`, `lint`, `check`, `test`, `cpp:test`, `wasm:build`, `wasm:test`)
- Create: `bunfig.toml` (`[fmt]` printWidth 100, singleQuote true, semi false, trailingComma all)
- Create: `biome.json` (formatter disabled, linter recommended rules, files: `packages/**`, `tools/**`)
- Create: `tsconfig.base.json` (strict, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`,
  target ES2022, module ESNext, moduleResolution bundler)
- Create: `.clang-format` (BasedOnStyle Google, ColumnLimit 100)
- Create: `.editorconfig`, `.gitignore` (node_modules, build dirs, `*.onnx`, `.cxx`, `.DS_Store`)
- Create: `LICENSE` (MIT, copyright "rn-scanner contributors")
- Create: `README.md` (one paragraph: what it is, status "under construction", link to the spec)
- Create: `AGENTS.md` (the spec's §7b rules, ≤ 40 lines) and `CLAUDE.md` containing `@AGENTS.md`
- Create: `.coderabbit.yaml`
- Create: `.github/workflows/ci.yml`, `.github/pull_request_template.md`
- Create (generated): agent skills under the dirs the skills CLI chooses

- [ ] **Step 1: Create the GitHub repo.** Ask the maintainer to confirm, then:
      `gh repo create sivefunc/rn-scanner --public --source . --remote origin --push` (pushes the
      existing `main` and `docs/design`). Open PR `docs/design → main` and merge it after review.
- [ ] **Step 2: Write the root config files listed above.**
- [ ] **Step 3: Vendor the agent skills.**
      `bunx skills@latest add callstackincubator/agent-skills -s create-react-native-library -s react-native-best-practices -s github-actions -a claude-code -a codex --copy -y`
      and `bunx skills@latest add expo/skills -s expo-module -s expo-examples -s expo-upgrade -a claude-code -a codex --copy -y`.
      Commit the files and `skills-lock.json`. Check each copied skill's license allows
      redistribution (both sources are MIT per their repos); keep their LICENSE files.
- [ ] **Step 4: `.coderabbit.yaml`.** `reviews.profile: assertive`, `reviews.request_changes_workflow: true`,
      `path_instructions`:
  - `cpp/core/**`: no heap allocation inside per-frame functions (`preprocess`, `decode*`,
    `measureLuma`); no exceptions thrown from per-frame paths; every public declaration documented;
    platform quirks cite a source.
  - `packages/**`: exported symbols documented; coordinates normalized upright TL,TR,BR,BL; no new
    dependency without a stated reason in the PR.
  - `**/fixtures/**`: each file listed in the folder README with source URL and license; no faces,
    IDs, names or other PII.
  - `**/*.md`: neutral, factual wording; no people's names or internal project names.
- [ ] **Step 5: CI** (`ci.yml`, on `pull_request` and `push` to `main`, `oven-sh/setup-bun@v2`
      with `bun-version: 1.4.5`). Jobs: `js` (`bun install --frozen-lockfile`, `bun run fmt:check`,
      `bun run lint`, `bun run check`, `bun test`); `cpp` (ubuntu, `cmake -S cpp/core -B build -G Ninja && cmake --build build && ctest --test-dir build --output-on-failure`, `clang-format --dry-run -Werror` on `cpp/**`).
      The `wasm` job is added in Task 5.
- [ ] **Step 6: Verify locally.** `bun install && bun run fmt:check && bun run lint && bun run check`
      → all exit 0 (no TS sources yet is fine).
- [ ] **Step 7: Branch protection** (ask the maintainer first):
      `gh api -X PUT repos/sivefunc/rn-scanner/branches/main/protection` requiring status checks
      `js` and `cpp`, 0 required approvals, no force pushes. Ask the maintainer to install the
      CodeRabbit GitHub app on the repo.
- [ ] **Step 8: Commit, push branch `chore/repo-setup`, open PR, merge when green.**

---

### Task 2: C++ core: image views and preprocessing

**Files:**

- Create: `cpp/core/CMakeLists.txt` (library `rnscanner_core`, C++20, `-Wall -Wextra -Werror`;
  option `RNSCANNER_BUILD_TESTS` default ON when top-level; tests via doctest v2.4.11 from
  `FetchContent` pinned by tag)
- Create: `cpp/core/include/rnscanner/types.hpp`, `cpp/core/include/rnscanner/preprocess.hpp`
- Create: `cpp/core/src/preprocess.cpp`
- Test: `cpp/core/tests/preprocess_test.cpp`, `cpp/core/tests/main.cpp` (doctest main)

**Interfaces:**

- Produces (`namespace rnscanner`):

  ```cpp
  struct Point { float x, y; };                      // normalized upright image, 0..1
  struct Quad { std::array<Point, 4> p; };           // TL, TR, BR, BL
  struct Plane { const uint8_t* data; int rowStride; int pixelStride; };
  enum class PixelFormat { Yuv420, Rgba8 };
  // Yuv420 covers Android YUV_420_888 (3 planes, any pixelStride), iOS NV12 (u = cbcr, v = cbcr+1,
  // pixelStride 2) and I420 (pixelStride 1). Rgba8 uses planes[0] only.
  struct ImageView { PixelFormat format; int width, height; Plane planes[3]; };
  enum class Rotation { R0, R90, R180, R270 };       // clockwise rotation that makes the image upright
  struct Rect { float x, y, w, h; };                 // normalized upright image

  enum class Layout { NCHW, NHWC };
  enum class Channels { RGB, BGR };
  enum class Resize { Stretch, Letterbox };
  struct InputSpec { int width, height; Layout layout; Channels channels;
                     float scale; std::array<float,3> mean, std; Resize resize; uint8_t pad; };
  // Maps model-input normalized coords back to the upright source (normalized).
  struct InputTransform { float sx, sy, tx, ty; Point toSource(Point modelPt) const; };
  InputTransform preprocess(const ImageView& src, Rotation rot, Rect crop,
                            const InputSpec& spec, float* out);   // out: width*height*3 floats
  ```

  Value written per channel: `(pixel * scale - mean[c]) / std[c]`; with DocAligner's spec
  (`scale = 1/255`, mean 0, std 1) that is `pixel / 255`.

- [ ] **Step 1: Write the headers** with doc comments (the YUV layout note cites the Android
      `ImageFormat.YUV_420_888` docs and Apple's `kCVPixelFormatType_420YpCbCr8BiPlanarFullRange`).
- [ ] **Step 2: Implement `preprocess`.** Single pass over output pixels: map output (u,v) →
      crop rect → rotation → source pixel, bilinear sample Y and nearest-neighbour chroma (upsampled
      coords /2), BT.601 full-range YUV→RGB, write in the requested layout/channel order. Letterbox
      keeps aspect, centers, fills `pad`. No allocation.
- [ ] **Step 3: Tests that pin the silent defects** (`preprocess_test.cpp`):
  - `TEST_CASE("solid colors convert to expected RGB within 2/255")` for pure red, green, blue,
    white, black encoded in YUV (I420).
  - `TEST_CASE("NV12, I420 and padded YUV_420_888 produce identical tensors")` same 64×48 image
    in the three layouts, `rowStride = width + 16` for the padded one → max abs diff ≤ 1e-6.
  - `TEST_CASE("BGR is RGB with channels swapped")`.
  - `TEST_CASE("rotation moves an asymmetric marker to the expected corner")`: white 4×4 block at
    source top-left; after `R90` it is at output top-right; `R180` bottom-right; `R270` bottom-left.
  - `TEST_CASE("InputTransform round-trips")`: a point through crop+letterbox maps back within 1e-5.
- [ ] **Step 4: Run** `cmake -S cpp/core -B build -G Ninja && cmake --build build && ctest --test-dir build`
      → all pass.
- [ ] **Step 5: Commit, PR `feat(core): image views and preprocessing`, merge when green.**

---

### Task 3: C++ core: heatmap decoding and quad geometry

**Files:**

- Create: `cpp/core/include/rnscanner/decode.hpp`, `cpp/core/src/decode.cpp`
- Create: `cpp/core/include/rnscanner/geometry.hpp`, `cpp/core/src/geometry.cpp`
- Test: `cpp/core/tests/decode_test.cpp`, `cpp/core/tests/geometry_test.cpp`

**Interfaces:**

- Consumes: `Point`, `Quad` (Task 2).
- Produces:

  ```cpp
  struct Detection { bool found; Quad quad; float confidence; std::array<float,4> peaks; };
  // data: 4 channels (TL,TR,BR,BL) of h*w floats, already in 0..1 (sigmoid applied by the model).
  // Corner = argmax, refined by the probability-weighted centroid of its 3x3 neighbourhood.
  // Coordinates in heatmap space normalized as (x + 0.5) / w. found = every peak >= threshold
  // and the quad is valid (isValidQuad). confidence = min(peaks).
  Detection decodeHeatmaps(const float* data, int h, int w, float threshold);

  Quad orderCorners(const Quad& q);           // by angle around centroid; first = min(x + y)
  bool isValidQuad(const Quad& q, float aspect);  // convex, non-self-intersecting, area > 1e-3
  struct QuadMetrics { float coverage; float maxAngleDevDeg; bool touchesEdge; };
  // aspect = image width / height; angles measured in pixel-proportional space.
  QuadMetrics measureQuad(const Quad& q, float aspect, float edgeMargin);
  ```

  Default `threshold` for DocAligner: 0.15 (decoder param in the manifest, Task 6). Note in a
  comment: upstream uses resize + Otsu + largest blob at 0.3; argmax+centroid is a deliberate,
  cheaper choice.

- [ ] **Step 1: Write headers with doc comments.**
- [ ] **Step 2: Implement.** `orderCorners` uses `atan2` around the centroid (not the sum/diff
      trick, which collapses near 45°).
- [ ] **Step 3: Tests:**
  - `decode`: synthetic Gaussian blobs (σ = 2 px) at known sub-pixel positions on 128×128 →
    decoded within 0.25 px; one channel below threshold → `found == false`; flat zero heatmap →
    `found == false`.
  - `orderCorners`: a square rotated by 0°, 30°, 45°, 60°, 89° with shuffled input → TL,TR,BR,BL.
  - `isValidQuad`: bow-tie (self-intersecting) → false; three collinear points → false; concave →
    false; normal trapezoid → true.
  - `measureQuad`: full-frame rectangle → coverage 1, `touchesEdge` true; centered half-size
    rectangle → coverage 0.25, maxAngleDevDeg 0 on a non-square aspect (4:3).
- [ ] **Step 4: Run ctest** → pass.
- [ ] **Step 5: Commit, PR `feat(core): heatmap decoding and quad geometry`, merge when green.**

---

### Task 4: C++ core: photometrics, perspective warp, enhancement

**Files:**

- Create: `cpp/core/include/rnscanner/photometrics.hpp`, `cpp/core/src/photometrics.cpp`
- Create: `cpp/core/include/rnscanner/imageops.hpp`, `cpp/core/src/imageops.cpp`
- Test: `cpp/core/tests/photometrics_test.cpp`, `cpp/core/tests/imageops_test.cpp`

**Interfaces:**

- Consumes: `Plane`, `ImageView`, `Quad`, `Rect` (Task 2).
- Produces:
  ```cpp
  struct Photometrics { float brightness; float glare; float sharpness; };
  // On the luma plane inside `region`, sampled on a grid ~320 cells wide (step = max(1, regionPx/320))
  // so values don't depend on resolution. brightness = mean/255; glare = fraction of samples >= 250;
  // sharpness = variance of the 4-neighbour Laplacian on the grid.
  Photometrics measureLuma(const Plane& y, int width, int height, Rect region);

  struct RgbaImage { uint8_t* data; int width, height, rowStride; };
  std::pair<int,int> warpSize(const Quad& q, int srcWidth, int srcHeight); // max opposite edge lengths, px
  // Homography from dst rectangle to src quad (4-point DLT, 8x8 Gaussian elimination with partial
  // pivoting), bilinear sampling, src must be Rgba8. Returns false if the quad is invalid.
  bool warpPerspective(const ImageView& src, const Quad& q, RgbaImage& dst);
  enum class Enhance { Color, Gray, BlackWhite };
  // Gray: BT.601 luma. BlackWhite: Bradley adaptive threshold over an integral image, window =
  // min(w,h)/16, t = 0.15. Color: per-channel 1st–99th percentile contrast stretch.
  void enhance(RgbaImage& img, Enhance mode);
  ```
- [ ] **Step 1: Headers with doc comments.**
- [ ] **Step 2: Implement.** `enhance` may allocate (it runs once per capture, not per frame);
      `measureLuma` must not.
- [ ] **Step 3: Tests:**
  - `measureLuma`: uniform 128 → brightness ≈ 0.502, glare 0, sharpness 0; checkerboard → sharpness
    > 1000; same scene at 640 and 1280 width → sharpness within 15%.
  - `warpPerspective`: warp an axis-aligned quad = crop (pixels equal within 1); warp a synthetic
    perspective-distorted checkerboard back → squares within 2 px of a straight grid.
  - `enhance(BlackWhite)`: page with a soft shadow gradient and dark text strokes → text black,
    paper white on both sides of the gradient.
- [ ] **Step 4: Run ctest** → pass.
- [ ] **Step 5: Commit, PR `feat(core): photometrics, warp and enhance`, merge when green.**

---

### Task 5: The core as WebAssembly, same tests under Bun

**Files:**

- Create: `cpp/core/wasm/exports.cpp` (C ABI over the core), `cpp/core/wasm/CMakeLists.txt`
- Create: `packages/rn-scanner/package.json` (name `rn-scanner`, version `0.0.0`, private until
  Plan 3), `packages/rn-scanner/tsconfig.json`
- Create: `packages/rn-scanner/src/web/core.ts` (typed wrapper), `packages/rn-scanner/wasm/` (build
  output, git-ignored)
- Test: `packages/rn-scanner/src/web/core.test.ts`
- Modify: `.github/workflows/ci.yml` (add `wasm` job), root `package.json` scripts

**Interfaces:**

- Consumes: all core functions (Tasks 2–4).
- Produces (TS, `src/web/core.ts`):
  ```ts
  export interface Core {
    preprocessRgba(
      rgba: Uint8ClampedArray,
      width: number,
      height: number,
      spec: InputSpec,
    ): { tensor: Float32Array; transform: InputTransform }
    decodeHeatmaps(data: Float32Array, h: number, w: number, threshold: number): Detection
    measureQuad(quad: Quad, aspect: number, edgeMargin: number): QuadMetrics
    measureLuma(rgba: Uint8ClampedArray, width: number, height: number, region: Rect): Photometrics
    warpPerspective(
      rgba: Uint8ClampedArray,
      width: number,
      height: number,
      quad: Quad,
    ): { data: Uint8ClampedArray; width: number; height: number } | null
    enhance(
      img: { data: Uint8ClampedArray; width: number; height: number },
      mode: 'color' | 'gray' | 'bw',
    ): void
  }
  export function loadCore(wasmUrl?: string | URL): Promise<Core>
  ```
  TS types `Point`, `Quad` (tuple of 4 points TL,TR,BR,BL), `Rect`, `InputSpec`, `Detection`,
  `QuadMetrics`, `Photometrics` live in `packages/rn-scanner/src/types.ts` and mirror the C++ ones.
- [ ] **Step 1: Install Emscripten** (ask the maintainer before installing: `brew install emscripten`).
- [ ] **Step 2: `exports.cpp`**: `extern "C"` functions with `EMSCRIPTEN_KEEPALIVE`, plain pointers
      and ints; buffers allocated once in TS via exported `rns_malloc/rns_free` and reused.
- [ ] **Step 3: wasm build**: `emcmake cmake -S cpp/core/wasm -B build-wasm -G Ninja && cmake --build build-wasm`
      with `-O3 -msimd128 -sMODULARIZE -sEXPORT_ES6 -sENVIRONMENT=web,worker,node -sALLOW_MEMORY_GROWTH`;
      output `packages/rn-scanner/wasm/core.{js,wasm}`. Also build the doctest suite with emcc
      (`core_tests.js`) from the same test sources.
- [ ] **Step 4: Parity.** `bun packages/rn-scanner/wasm/core_tests.js` runs the identical C++ tests
      compiled to wasm → all pass. `core.test.ts`: `preprocessRgba` on a fixed RGBA gradient equals a
      checked-in expected tensor hash produced by the host build (proves host == wasm byte-for-byte
      within 1e-6).
- [ ] **Step 5: CI `wasm` job** (`mymindstorm/setup-emsdk@v14`, pinned emsdk version): build, run
      `core_tests.js` with Bun, `bun test packages/rn-scanner/src/web`. Add `wasm` to required checks.
- [ ] **Step 6: Commit, PR `feat(web): core compiled to WebAssembly`, merge when green.**

---

### Task 6: Model manifest and the DocAligner FastViT-T8 package

**Files:**

- Create: `packages/rn-scanner/src/manifest.ts` (types + `parseManifest`)
- Create: `packages/models/docaligner-fastvit-t8/{package.json,manifest.json,LICENSE,NOTICE,README.md}`
- Create: `packages/models/docaligner-fastvit-t8/scripts/fetch.ts`
- Create: `packages/rn-scanner/fixtures/README.md` + fixture images
- Test: `packages/rn-scanner/src/manifest.test.ts`, `packages/rn-scanner/src/e2e.test.ts`

**Interfaces:**

- Consumes: `Core` (Task 5), `InputSpec`.
- Produces:
  ```ts
  export interface ModelManifest {
    id: string
    version: string
    file: string
    sha256: string
    format: 'onnx'
    license: { code: string; weights: string; source: string }
    trainingData: string
    input: {
      name: string
      width: number
      height: number
      layout: 'NCHW' | 'NHWC'
      channels: 'RGB' | 'BGR'
      scale: number
      mean: [number, number, number]
      std: [number, number, number]
      resize: 'stretch' | 'letterbox'
      pad: number
      crop: 'full' | 'visible-preview'
    }
    output: { kind: 'heatmap'; name: string; shape: [4, number, number] }
    decoder: { threshold: number }
  }
  export function parseManifest(json: unknown): ModelManifest // throws ManifestError naming the field
  ```
  DocAligner FastViT-T8 values: input `img`, 256×256, NCHW, BGR, scale 1/255, mean 0, std 1,
  stretch, crop `visible-preview`; output `heatmap` `[4,128,128]`; threshold 0.15; license code
  Apache-2.0, weights Apache-2.0 (source https://docsaid.org/en/licensing); training data
  "SmartDoc 2015, MIDV-500/2019/2020, CORD, synthetic (per DocAligner docs; not covered by the
  weights license)".
- [ ] **Step 1: `parseManifest`** + tests: missing `license.weights` → throws naming it; missing
      `sha256` → throws; valid manifest round-trips.
- [ ] **Step 2: Get the weights.** Download upstream `fastvit_t8_h_e_bifpn_256_fp32.onnx` (Google
      Drive id `1W88oOkHjMza6xXbDxrG8k_C-Tf2aYKJ4`, from DocAligner's `heatmap_reg/infer.py`), record its
      sha256 in `manifest.json`. Ask the maintainer to approve publishing it as an asset of a GitHub
      release `models-docaligner-fastvit-t8-v1` in this repo (Apache-2.0 allows redistribution with
      LICENSE + NOTICE). `fetch.ts` downloads from that release URL and verifies the sha256; the
      package's `prepack` runs it. The `.onnx` is never committed.
- [ ] **Step 3: Fixtures.** Two CC0 / CC BY photos from Wikimedia Commons: one sheet of paper on a
      table at an angle, one table with no document. Record URL, author, license in
      `fixtures/README.md`. Annotate the paper's 4 corners by eye (normalized, TL,TR,BR,BL) in
      `fixtures/annotations.json`. No people, IDs or personal data in either image.
- [ ] **Step 4: End-to-end test** (`e2e.test.ts`, uses `onnxruntime-web` as a devDependency, wasm
      backend): load fixture → `core.preprocessRgba` with the manifest spec → ORT run → `decodeHeatmaps`
      → `transform.toSource` per corner. Assert: paper photo `found`, every corner within 3% of the
      image diagonal of the annotation; no-document photo `found == false` or confidence < threshold;
      **the same run with channels set to RGB fails the 3% check** (pins the BGR requirement).
      Skipped with a clear message when the model file is absent; CI fetches it.
- [ ] **Step 5: Run** `bun test packages/rn-scanner` → pass.
- [ ] **Step 6: Commit, PR `feat(models): manifest and DocAligner FastViT-T8 package`, merge when green.**

---

### Task 7: TypeScript decision layer

**Files:**

- Create in `packages/rn-scanner/src/logic/`: `oneEuro.ts`, `stabilizer.ts`, `quality.ts`,
  `guidance.ts`, `autoCapture.ts`, `coordinates.ts`, `index.ts`
- Test: one `*.test.ts` per file

**Interfaces:**

- Consumes: `Detection`, `Quad`, `QuadMetrics`, `Photometrics` types (Task 5 `types.ts`).
- Produces:
  ```ts
  export function createOneEuro(o?: { minCutoff?: number; beta?: number; dCutoff?: number }): (value: number, tMs: number) => number
  // defaults minCutoff 1.0 Hz, beta 0.5, dCutoff 1.0 (tunable; display only)

  export interface Stabilizer { push(d: Detection, tMs: number): StableState; reset(): void }
  export interface StableState { quad: Quad | null; displayQuad: Quad | null; stability: number }
  export function createStabilizer(o?: { window?: number; tolerance?: number }): Stabilizer
  // window 8 detections; a detection "matches" the latest if every corner is within `tolerance`
  // (0.02 of the image diagonal); stability = matches / window; displayQuad = One-Euro per coordinate.

  export type QualityPreset = 'balanced' | 'strict' | 'permissive'
  export interface QualityThresholds { minCoverage: number; maxCoverage: number; maxAngleDevDeg: number
    minBrightness: number; maxGlare: number; minSharpness: number }
  export const QUALITY_PRESETS: Record<QualityPreset, QualityThresholds>
  // balanced: 0.25, 0.9, 25, 0.25, 0.02, 80 · strict: 0.4, 0.85, 15, 0.3, 0.01, 120 ·
  // permissive: 0.15, 0.95, 35, 0.18, 0.05, 50
  export interface QualityChecks { coverage: number; angle: number; brightness: number; glare: number; sharpness: number } // each 0..1, 1 = fully passing
  export function checkQuality(m: QuadMetrics, p: Photometrics, t: QualityThresholds): QualityChecks

  export type Guidance = 'no-document' | 'partial' | 'too-close' | 'too-far' | 'bad-angle'
    | 'too-dark' | 'glare' | 'blurred' | 'moving' | 'hold-still' | 'ready'
  export function guide(input: { found: boolean; metrics: QuadMetrics | null; photo: Photometrics
    stability: number; thresholds: QualityThresholds }): { primary: Guidance; failing: Guidance[] }
  // priority = the order of the union above; partial = touchesEdge with coverage < maxCoverage;
  // too-close = coverage > maxCoverage; moving = stability < 0.5; hold-still = 0.5 ≤ stability < 0.75.

  export type CaptureState = 'searching' | 'locking' | 'countdown' | 'capturing' | 'cooldown'
  export interface AutoCapture { update(primary: Guidance, tMs: number): { state: CaptureState; progress: number; fire: boolean }; done(tMs: number): void; reset(): void }
  export function createAutoCapture(o?: { sensitivity?: number; cooldownMs?: number }): AutoCapture
  // holdMs = 2000 − 1400·sensitivity (default sensitivity 0.7 → 1020 ms); cooldown 1500 ms;
  // fire is true exactly once when countdown completes with primary === 'ready' throughout.

  export function frameToView(p: Point, frame: { width: number; height: number }, view: { width: number; height: number }, mode: 'cover' | 'contain', mirrored: boolean): Point // view px
  export function viewToFrame(...same args, p in view px): Point
  ```
- [ ] **Step 1: Implement each file** with doc comments (units: ms, normalized coords).
- [ ] **Step 2: Tests that pin silent behavior:**
  - stabilizer: identical detections → stability 1; alternating far-apart quads → stability ≤ 0.5;
    jittered input (±0.005) → displayQuad variance lower than input variance.
  - guidance: each condition in isolation yields its own `primary`; two failing → higher priority wins.
  - autoCapture: `ready` held for holdMs → `fire` once; a single `moving` mid-countdown → back to
    `locking`, no fire; `partial` throughout → never fires; after fire → `cooldown` blocks for 1500 ms.
  - coordinates: `viewToFrame(frameToView(p))` round-trips within 1e-6 for cover/contain × mirrored;
    cover on a 4:3 frame in a 9:16 view crops the sides (known point mapping).
- [ ] **Step 3: Run** `bun test packages/rn-scanner/src/logic` → pass; `bun run check`, `bun run lint`.
- [ ] **Step 4: Commit, PR `feat(logic): stabilizer, quality, guidance, auto-capture`, merge when green.**

---

## Done when

All seven PRs merged on `main` with CI green (`js`, `cpp`, `wasm`), and the end-to-end test of
Task 6 passes against the real model. Then a whole-branch review of `main` since the first task
before starting Plan 2.
