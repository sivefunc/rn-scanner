# Open-source document scanner library for React Native: design

Date: 2026-11-28 · Status: pending maintainer approval
Working name: `rn-scanner` (final name still open, see §11)

## 1. Intent

An open-source document scanner built for React Native, as an alternative to existing scanners,
paid or free, focused on performance: live document detection inside the app's own camera, with a
layered API so an app can embed a customizable view or go fully headless (a ready-made screen comes
later).

Requirements:

- Fully customizable, with a layered API (view, headless).
- Runs on iOS, Android and Web, including simulators and emulators.
- Performance-first native design, small and well-documented code.
- Shared C++ core (approach A, §4).
- Bun as the toolchain wherever it can be: package manager, scripts, tests, library build, CI.
- A `PROVIDERS.md` ranking detector providers by measured metrics, and listing third-party ones
  (free or not) with how to integrate them.
- An example app demonstrates the library.

## 2. Goals, non-goals, anti-goals

**Goals**

1. Live quad detection at ≥5 detections/s on a budget Android device (MediaTek Helio G99 class)
   with the default model, and an overlay that updates smoothly between detections.
2. Same detections and same behavior on iOS, Android and Web from **one model file** and **one
   decision logic** (stabilizer, quality, auto-capture).
3. Detector is swappable: built-in ONNX models, Apple Vision on iOS, and third-party detectors,
   all behind one public contract (classical fallback later, see §10).
4. **Cross-platform parity first.** The default provider is the same ONNX model on iOS, Android and
   Web, so a document scans the same everywhere. Platform-only providers (Apple Vision) are opt-in
   and never the default (maintainer decision, 2026-11-28).
5. Two API levels in v1 (§6): embeddable view and headless, plus image functions. The ready-to-use
   screen is **v2** (maintainer decision, 2026-11-28).
6. Works without a camera: still-image detection and frame replay (simulators, tests, benchmark).
7. Ships a reproducible benchmark; `PROVIDERS.md` numbers come only from it.

**Non-goals (v1)**

- The ready-to-use screen (review, corner editor, filters, multi-page): v2.
- OCR, PDF generation, document type classification, ID/MRZ reading. Apps add these.
- Curved-page dewarping (UVDoc-class models).
- Generic object / subject segmentation (cut-out of arbitrary objects). Different task.
- Training our own model. v1 ships existing permissively licensed weights.
- LiteRT / TFLite / CoreML / ExecuTorch runtimes. ONNX Runtime only (plus Apple Vision).
- A custom native `CameraOutput` mode (VisionCamera's barcode-scanner style). Nitro can't yet
  implement VisionCamera's Swift/Kotlin output protocols from C++; revisit later.

**Anti-goals (failures even if the feature runs)**

- Any heavy work on VisionCamera's frame thread or any SharedValue touched by the frame worklet
  (an earlier prototype crashed this way after ~28 min of scanning: GC `SuspendAll` SIGABRT).
- Pixels or tensors crossing into JS on the live path.
- Model-specific constants (size, channel order, tensor names, thresholds) outside the model's
  manifest and decoder.
- Bundling or redistributing weights whose license doesn't allow it.
- Numbers in docs that no script in the repo produced.

## 3. Constraints

- React Native New Architecture only, Hermes. VisionCamera ≥ 5.2, `react-native-nitro-modules`
  ≥ 0.37. Works in Expo (dev client / prebuild) and bare RN.
- Android: 64-bit `.so` files 16 KB page-aligned (Play rejects otherwise).
  Pass `-DANDROID_SUPPORT_FLEXIBLE_PAGE_SIZES=ON` and ELF-check in CI.
- ONNX Runtime versions are **pinned** on both platforms (an unpinned `onnxruntime-c` floats
  silently in CocoaPods).
- If the host app also links `onnxruntime-react-native`, two copies of `libonnxruntime` must not
  collide: reuse the same ORT binary dependency, never vendor a second one.
- VisionCamera v5 frame facts (verified against VisionCamera 5.x source): iOS yuv = NV12
  (2 planes); Android YUV_420_888 with row padding (`plane.width` is the row stride); iOS row pitch
  can exceed width; `frame.timestamp` is ns on Android, s on iOS; `frame.orientation` freezes when
  the phone is flat unless `orientationSource="interface"`.
- License of the library: **MIT** (maintainer decision, 2026-11-28). Live patents exist in this
  field (Smart Engines US 12,608,816 B2, Dropbox US11620438B2): avoid those designs.

## 4. Approaches considered

|       | Approach                                                                                                                                                                                                                         | Trade-off                                                                                                                                                              | Decision               |
| ----- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| **A** | Shared C++ core for iOS/Android (Nitro HybridObject, ONNX Runtime C++ API in a native worker). Same C++ core compiled to WebAssembly for Web, inference there via onnxruntime-web. Decision logic in TypeScript shared by all 3. | One model, one behavior everywhere; builds on a pattern already proven in a prototype. iOS doesn't use the Neural Engine for our own model (Apple Vision covers that). | **Chosen, 2026-11-28** |
| B     | Separate native code per platform (Swift+CoreML, Kotlin+LiteRT, TS+ORT web)                                                                                                                                                      | Best per-platform acceleration; three formats, three implementations that drift, 3× tests                                                                              | Rejected               |
| C     | JS-driven (onnxruntime-react-native / fast-tflite called from JS)                                                                                                                                                                | Fastest to start; tensor crosses JS, and it's the pattern that crashed and was slow in a prototype                                                                     | Rejected               |

## 5. Architecture

```
                    ┌──────────────── shared C++ core (cpp/core, no RN deps) ───────────────┐
                    │ preprocess (YUV/RGBA → crop → resize → layout/channels/normalize)      │
                    │ decoders: heatmap · coords(+presence) · mask→quad                      │
                    │ geometry: corner ordering, convexity, coverage, angles                 │
                    │ photometrics: brightness, glare, sharpness (luma)                      │
                    │ image ops: perspective warp, enhance (gray, B&W adaptive, color)       │
                    └──────────┬───────────────────────────────────────┬────────────────────┘
       iOS / Android           │                                       │            Web
 VisionCamera onFrame worklet  │                         getUserMedia <video>
   detector.enqueue(frame) ────┤ Nitro HybridObject (C++)   requestVideoFrameCallback
   (copy planes, return,       │ 1-slot mailbox             → OffscreenCanvas → Web Worker:
    frame.dispose())           │ worker std::thread:          core.wasm preprocess
                               │  core preprocess              onnxruntime-web (WebGPU → WASM)
                               │  ORT C++ session.Run          core.wasm decode
                               │  core decode                         │
                               ▼  callback (~100 bytes)               ▼
                    ┌──────────── TypeScript (shared, runs on the JS thread / main thread) ───┐
                    │ DetectionResult → stabilizer (vote + One-Euro) → quality gate →         │
                    │ guidance status → auto-capture state machine → view coordinates         │
                    └──────────────────────────────────────────────────────────────────────────┘
                                         ▲
                     replay source (images / image sequence) feeds the same path:
                     simulators, tests, benchmark
```

### 5.1 C++ core (`cpp/core`)

Pure C++20, no React Native, Nitro, ORT or platform headers. Operates on plain buffers
(`PlaneView` with bytes/rowStride/pixelStride; RGBA buffers). Contains everything that defines
behavior and must be identical on all platforms: preprocessing, decoders, geometry, photometrics,
warp, enhance. Built three ways: into the RN module (Android CMake, iOS podspec), into
`core.wasm` (Emscripten) for Web, and as a host library for native unit tests.

### 5.2 Native module (`packages/rn-scanner`, Nitro, C++ HybridObjects)

- `DocumentDetector` HybridObject: `enqueue(frame, options)`, `setOnResult(cb)`,
  `detectImage(image)`, `release()`. The frame worklet only calls `enqueue`: it copies planes into a
  preallocated slot (1.4 ms on the budget phone; pattern proven in a prototype), returns a boolean, and the caller
  disposes the frame. A non-ART `std::thread` worker runs preprocess → ORT → decode →
  photometrics, and calls the result callback (Nitro async callback to the JS thread).
- Every step is timed, always: the clock is read a few times per frame, which costs nothing next to
  the model. Results carry the times (`DetectionTimings`, `WarpTimings`, `CaptureTimings`), with the
  total, so time that no step explains shows as waiting.
- All per-frame buffers (plane copies, input tensor, output tensors via ORT IoBinding) are
  allocated once per session and reused.
- ORT: C++ API, CPU execution provider by default, graph optimization `all`, intra-op threads
  configurable. Other execution providers are never assumed (XNNPACK was ~40% slower on a Helio
  G99-class device in a prototype). The one offered is CoreML on iOS, opt-in by the app (`coreML`)
  and for the main model only: it gains on the default model and loses on the others, and has not
  been measured on an iPhone.
- `AppleVisionDetector` (iOS only, C++ HybridObject, opt-in provider, never the default): same
  TS-facing contract, uses `VNDetectDocumentSegmentationRequest` on the frame's `CVPixelBuffer`.
  C++ like the default detector (approach A), so it shares the core's measurements, frame copy and
  perspective warp; only the Vision calls are Objective-C++.
  Its results differ from the ONNX model's; apps choosing it trade parity for no bundled model.

### 5.3 Model providers (manifest + decoder)

A provider = model file + manifest. Manifest (JSON, validated):
`id, version, sha256, file, format: 'onnx', license (code + weights), source URL, training data
provenance, input {width, height, layout NCHW|NHWC, channels RGB|BGR|GRAY, dtype, normalize
(scale/mean/std), resize: stretch|letterbox(padValue), crop: full|visible-preview, upright: bool},
output {kind: heatmap|coords|mask, tensor names, shape}, decoder params (thresholds),
confidence semantics, recommended thresholds`.
Adding a model = new manifest + file, no code, unless its output kind is new.
Built-in providers are separate npm packages so apps only download what they use:

- `rn-scanner-model-docaligner-fastvit-t8` (Apache-2.0 weights per docsaid.org/en/licensing; 6.7 MB),
  the default.
- Optional providers, measured in the same benchmark and listed in `docs/PROVIDERS.md` (maintainer
  decision, 2026-12-01): `rn-scanner-model-docaligner-lcnet100`, `-docaligner-fastvit-sa24`,
  `-docaligner-lcnet050` (point regression, output kind `coords`) and `-makeacopy-docquad`
  (heatmap; its mask head is left out until the `mask` output kind exists).
  The library refuses to load a manifest missing license or sha256.

### 5.4 TypeScript layer (shared by all platforms)

- `stabilizer`: WeScan-style vote over the last N quads for stability decisions; One-Euro filter
  for the displayed quad only. Works in normalized coordinates and milliseconds, not pixels/frames.
- `quality`: per-check scores 0..1 (coverage, angle, aspect, sharpness, brightness, glare, partial),
  thresholds set by the app; named presets (`balanced`, `strict`, `permissive`).
- `guidance`: one primary status + all failing checks:
  `no-document | partial | too-far | too-close | bad-angle | too-dark | glare | blurred | moving | hold-still | ready`.
- `autoCapture`: state machine (searching → locking → countdown → capturing → paused, or
  cooldown with `rearmAfterMs`) with progress 0..1 for the UI; one `sensitivity` knob maps to hold
  duration. After an automatic capture it stays paused until the app re-arms it (`reset` of the
  hook, `rearm` of the view's ref), so a page left in view is not taken twice; `rearmAfterMs`
  re-arms it by itself after that delay instead (decided 2026-11-30). A capture that failed or was
  abandoned re-arms at once (or cools down with `rearmAfterMs`): only a page taken pauses.
- `coordinates`: normalized upright-frame space ↔ preview view space (cover/contain), mirrored.
- Runs on the JS thread at detection rate (5–30 Hz); no worklets needed.

### 5.5 Web (`*.web.ts(x)`)

`<DocumentScannerView>` web version owns a `<video>` from `getUserMedia`. A Web Worker holds
`core.wasm` + onnxruntime-web (WebGPU when available, else WASM SIMD/threads). Frames go to the
worker as `VideoFrame`/`ImageBitmap` (transferable, no copy into JS arrays on the main thread).
Same TS decision layer on the main thread. Requires HTTPS (camera permission).

### 5.6 No camera: still images and replay

- `detectImage(image)` on all platforms (native: `react-native-nitro-image` `Image`, as VisionCamera
  stills use; web: `ImageBitmap`/`HTMLImageElement`).
- `useReplaySource(images, { fps })` pushes an image sequence through the same pipeline and
  decision layer. Used by the iOS simulator (no camera), CI tests, the example app's demo mode,
  and the benchmark. The Android emulator's virtual camera uses the live path.

## 6. Public API (layered)

```ts
// Headless: app owns <Camera> and UI
const detector = useDocumentDetector({ provider: docalignerT8 })        // or 'apple-vision'
const scanner  = useDocumentScanner(detector, { quality: 'balanced', autoCapture: { sensitivity: 0.7 } })
const frameOutput = useFrameOutput({ onFrame: scanner.onFrame })        // worklet: enqueue only
// scanner.state: { quad, displayQuad, confidence, stability, guidance, checks, autoCapture: { progress } }

// Embeddable view: library owns camera + overlay, app customizes
<DocumentScannerView
  provider={docalignerT8}
  overlay={{ strokeColor, fillColor, cornerStyle, guidanceText }}   // or renderOverlay={(state) => …}
  autoCapture={{ enabled: true, sensitivity: 0.7 }}
  onDetection={(state) => …}
  onCapture={(page) => …}
  ref={scannerRef}                                                    // capture(), freeze(), unfreeze(), setTorch()
/>

// Ready-to-use screen (v2, not in v1): camera → review/crop → filter, multi-page
const result = await startDocumentScanner({ pages: 'multiple', filters: ['color','gray','bw'], theme })

// Image ops (all platforms)
detectImage(image) · warpPerspective(image, quad) · enhance(image, 'bw' | 'gray' | 'color')
```

`page = { originalUri, croppedUri, quad (re-detected on the full-res photo), filter, detectorId }`.

## 7. Repository layout (Bun workspaces)

```
cpp/core/                 shared C++ core + host tests
packages/rn-scanner/      the library (Nitro module, TS layer, web impl)
packages/models/*/        one npm package per model provider (manifest + .onnx)
apps/example/             Expo app: iOS, Android, Web; demo, replay mode, on-device benchmark screen
tools/benchmark/          bun CLI: accuracy over datasets (ORT Node + core.wasm), writes results JSON
docs/PROVIDERS.md         generated from tools/benchmark results; lists third-party providers with
                          license notes and integration steps (we never redistribute them)
```

Tooling: Bun 1.5+ (install, scripts, `bun test`, `bun build`, `bun fmt` for formatting,
`bun check` for type checking, `bun lint`).
Emscripten for `core.wasm`, CMake/Gradle/Xcode/Metro where Bun can't replace them. CI on GitHub
Actions with `oven-sh/setup-bun`: `bun fmt --check`, lint, `bun check`, `bun test` (TS + core via
WASM), host C++ tests, Android example build + 16 KB ELF check, iOS example build.

## 7b. Engineering standards

- **Less is more.** Smallest public API that covers the view and headless levels; no option without
  a real use; no dependency the core can do without (the C++ core has none beyond the standard
  library).
- **Good comments.** Every public symbol has a doc comment (what, units, coordinate space,
  threading). Hot-path and platform quirks get a comment saying _why_ (e.g. NV12 has 2 planes,
  Android row stride), with the source. No comments that restate the code.
- **No PII, ever.** No real ID cards, faces, names, addresses or phone photos of people in the repo,
  fixtures, screenshots or benchmark data. Test images come from public datasets (§8) or are
  synthetic/blank documents we make.
- **Neutral, factual wording.** The repo is public: no people's names, internal project names or
  private paths. Other scanners are described by facts (license, how to plug in, their published
  numbers labeled as theirs), never disparaged.
- **Pull requests only.** `main` is protected; every change lands through a PR with CI green and a
  CodeRabbit review. `.coderabbit.yaml` carries path rules for the hot path (no allocations per
  frame, no JS on the frame thread), the no-PII rule and less-is-more.
- **Agent skills in the repo.** Vendored with `bunx skills add` so any contributor's agent gets
  them: Callstack `create-react-native-library`, `react-native-best-practices`, `github-actions`,
  `react-native-testing`; Expo `expo-module` (config plugin parts), `expo-examples`,
  `expo-upgrade`. Plus a short `AGENTS.md` with this section's rules.
- **High bar on releases.** Semantic versioning, changelog, the Android 16 KB ELF check and the
  30-minute soak on a budget Android device before any 1.0.

## 8. Testing and verification

- C++ core: host unit tests + the same tests run against `core.wasm` from `bun test` (proves
  native and web compute the same thing).
- Datasets: the same public standard DocAligner reports on, **SmartDoc 2015 Challenge 1**
  (CC BY 4.0), with its official Jaccard-index protocol, so our numbers line up with DocAligner's
  official ones (cited, not re-typed, in PROVIDERS.md). DocAligner doesn't state which split it
  evaluated; we state ours. Research-only sets (MIDV, RWMD) are referenced, never stored in the
  repo. Small golden fixtures come from SmartDoc frames (attribution kept) and synthetic
  documents; no PII.
- TS decision layer: `bun test` with recorded detection sequences.
- Device: example app benchmark screen reports preprocess/infer/decode p50/p95, detections/s,
  memory, over a 120 s run; run on a budget Android device and one iPhone before a release.
- Soak: 30 min continuous scanning on a budget Android device without a crash before v1.

## 9. Providers document

`docs/PROVIDERS.md`, generated by `bun run providers:report` from the committed benchmark results
(CI checks it is up to date): one row per model package, the default first and the others not
ranked, with its output kind, input, license of code and weights and how to plug it in; accuracy
on SmartDoc 2015 and the synthetic sets (Jaccard index, corner error % of diagonal, false positives
on no-document scenes, pages found by page size and with the page cut by the frame, with charts);
speed and memory on a budget Android phone, a desktop computer's ratio to the default where no phone
run exists, and "iPhone: not measured"; the training data of each model, and the numbers its
authors publish, labeled as theirs.
Third-party entries (e.g. FairScan's GPL model, Scanbot, Dynamsoft, Genius Scan) are listed with
their license and integration notes; we link to them and never ship their files. Names are used
only to refer to them.

## 10. Decisions taken during design (open to change)

- Default model at launch: DocAligner FastViT-T8 (Apache-2.0 weights). MakeACopy DocQuad added
  through the same contract and compared in the benchmark. Decided 2026-12-01 (maintainer): T8
  stays the default; the other models are optional providers in the matrix (§9).
- Default model, 2026-12-02: DocAligner LCNet-100 was made the default and, the same day, FastViT-T8
  again (maintainer decisions; plan 3's decision table has the reasons). FastViT-T8 is the default;
  LCNet-100 is an optional model package.
- Optional fallback model (maintainer decision, 2026-12-02): an app may set a second model that runs
  when the main one finds nothing (`fallback` of `DetectorOptions` and of the view), off by default;
  no model, MakeACopy DocQuad included, is a built-in fallback. One switching rule on every
  platform (`FallbackPolicy`); results say which model answered (`FrameResult.fallback`).
- CPU preprocessing in C++ rather than VisionCamera's GPU resizer; the resizer can be an opt-in
  later.
- Decision logic in TypeScript (not native): shared with Web, testable with `bun test`, cheap at
  5–30 Hz.
- Example app with Expo.
- Providers list: our providers are measured by our benchmark. Third-party ones are listed with
  their **own published numbers, labeled as theirs**, plus license and how to plug them in; they
  are not mixed into our ranking. No trial licenses, no wrappers for them in v1.
- Third-party detectors: the detector contract (TS type + Nitro spec) is public and documented, so
  an outside Nitro module (C++, Swift or Kotlin) can implement it. Built-in ones use the same
  contract.
- Classical no-model fallback: **not in v1** (less is more; the obvious design sits near a live
  patent; a learned-edge model would be a second model kind). The contract leaves room for it.
- 5 detections/s on a budget Android device is a **goal, not a release blocker**. If the default
  misses it, the bake-off decides (MakeACopy DocQuad, int8 tried with accuracy re-checked).
  Between detections the overlay is smoothed with One-Euro only; no motion-sensor prediction
  (Dropbox patent).

## 11. Open

- Final npm name. Working name `rn-scanner` (free on npm as of 2026-11-28). Model packages:
  `rn-scanner-model-<id>` until a scope is chosen.
- Repo: `github.com/sivefunc/rn-scanner` (to be created), with the CodeRabbit app installed.
