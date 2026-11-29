# Plan 2: The library working (native module, camera, view, web, replay, iOS)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn plan 1's core into a React Native library an app can use: detect corners on a
still image, then live from the camera, through a headless hook and an embeddable view, on
Android, Web and iOS, plus a replay source for simulators and an example app.

**Architecture:** `packages/rn-scanner` becomes a Nitro module. One C++ HybridObject
(`DocumentDetector`) owns an ONNX Runtime C++ session and a worker thread; it uses plan 1's core
for preprocess/decode/photometrics/warp. The VisionCamera frame worklet only calls
`enqueue(frame)`; results come back through a callback to the JS thread, where plan 1's decision
layer runs. Web uses the same core as WebAssembly with onnxruntime-web in a Web Worker.

**Tech Stack:** React Native 0.88 (New Architecture, Hermes), Expo SDK 58 (example app),
react-native-nitro-modules 0.37.2 + nitrogen 0.37.2, react-native-vision-camera 5.2.x,
react-native-nitro-image 0.15.x, ONNX Runtime C++ API (Android AAR, iOS pod), onnxruntime-web
1.31.1, Bun 1.4.5.

**Spec:** `docs/superpowers/specs/2026-11-28-document-scanner-library-design.md` (§5, §6 levels 2–3,
§5.5 web, §5.6 replay).

## Global Constraints

Everything in AGENTS.md, plus:

- Frame path: the worklet makes **one** Nitro call (`enqueue`) and disposes the frame. It touches no
  SharedValue and runs no other code. All work runs on the detector's own `std::thread`. VisionCamera's
  `useAsyncRunner` is not used (its runtime has no Nitro).
- Per frame, after warm-up: no heap allocation and no exceptions. Plane copies, the input tensor
  and output tensors are buffers allocated once (grow-only) and reused; ORT runs with caller-owned
  tensors (`Value::CreateTensor` over owned memory, or `IoBinding`). ORT throws `Ort::Exception`:
  catch once around `Run` in the worker loop and turn it into an error result; never let it cross
  into the frame path.
- Frame facts (VisionCamera 5 source): request `pixelFormat: 'yuv'`; Android YUV is 3 planes with
  `pixelStride = round(bytesPerRow / width)`; iOS is NV12, 2 planes, `bytesPerRow` may exceed width;
  timestamps are ns on Android and s on iOS. Read `frame.getOrientation()` and `getIsMirrored()` in
  C++. Camera screens set `orientationSource="interface"`.
- VisionCamera hook options are module constants or `useMemo` (identity changes rebuild the
  camera session).
- ONNX Runtime **1.31.1 on every platform** (maintainer decision, 2026-11-29; the newest release
  published on all three registries): web `onnxruntime-web` 1.31.1 (npm), Android
  `com.microsoft.onnxruntime:onnxruntime-android` 1.31.1 (Maven Central), iOS the
  `onnxruntime.xcframework` inside the official NuGet package `Microsoft.ML.OnnxRuntime` 1.31.1
  (the `onnxruntime-c` pod host is broken). Never a second copy of the library. **Every ORT
  artifact is pinned by hash** (maintainer decision, 2026-11-29): `bun.lock` integrity for npm,
  Gradle dependency verification (`gradle/verification-metadata.xml`, sha256) for the Maven AAR,
  a sha256 in the podspec for the NuGet package; a different file fails the build. Android `.so` files
  16 KB aligned (`-DANDROID_SUPPORT_FLEXIBLE_PAGE_SIZES=ON`), checked in CI.
- Parity: native results on the plan 1 fixture photo must equal the web e2e results within
  1e-3 (normalized) per corner.
- Device testing: Android emulator and a budget Android phone with a local build
  (`npx expo run:android`), never a cloud build; one simulator/emulator at a time, closed after use.
- Last task of the plan updates README, AGENTS.md and the maintainer's notes.

## Review Focus

1. **Orientation mapping** (Android `left`/`right` vs our `R90`/`R270`): wrong mapping still
   finds corners on a symmetric page, rotated. → Task 3 test with an asymmetric synthetic frame and
   the device check with the phone held in each orientation.
2. **Plane layout from VisionCamera** (chroma plane height under-counted, row padding): a wrong
   stride shears the tensor silently. → Task 3 host test feeding `PlaneView`s built exactly like
   the adapter builds them.
3. **Native vs web parity**: a different ORT version or build flag could move corners. → Task 2
   parity check against the web e2e numbers.
4. **Auto-capture edge cases parked in plan 1** (N2: detections slower than the grace period
   never capture; N3: a grace-bridged miss can fire with a stale quad; N4: `windowMs` longer than
   the hold). → Task 4.
5. **iOS ORT availability** (repo 404, pod host TLS failure as of 2026-11-29). → Task 8 checks
   first and stops for a decision if still broken.

---

### Task 1: Example app and native module skeleton (Android)

**Files:**

- Create: `apps/example/` (Expo SDK 58, dev client, TypeScript, Expo Router not needed: one stack
  of 4 screens later). Workspace dependency on `rn-scanner`.
- Modify: `packages/rn-scanner/package.json` (`main`/`types`/`react-native` fields, peerDeps
  `react-native`, `react-native-nitro-modules`, `react-native-vision-camera`,
  `react-native-nitro-image`; script `specs: "nitrogen"` pinned to nitrogen 0.37.2;
  `files` incl. `nitrogen/generated`, `android`, `ios`, `cpp`, `RnScanner.podspec`)
- Create: `packages/rn-scanner/nitro.json`, `src/specs/DocumentDetector.nitro.ts`,
  `cpp/HybridDocumentDetector.{hpp,cpp}`, `android/{build.gradle,CMakeLists.txt,gradle.properties,src/main/cpp/cpp-adapter.cpp,src/main/java/.../RnScannerPackage.kt}`,
  `react-native.config.js`, `nitrogen/generated/**` (committed)
- Modify: `.github/workflows/ci.yml` (job `android`: build the example's debug APK, then check
  every 64-bit `.so` for 16 KB alignment)

**Interfaces:**

- Produces: `NitroModules.createHybridObject<DocumentDetector>('DocumentDetector')` exported as
  `createDocumentDetector()` from `src/index.ts`; spec `interface DocumentDetector extends
HybridObject<{ ios: 'c++'; android: 'c++' }> { readonly coreVersion: string }` (grows in Tasks 2–3).
- The C++ module compiles plan 1's core sources from `cpp/core/src` through a CMake variable
  `RNSCANNER_CORE_DIR` (default: the repo's `cpp/core`). Packaging the core inside the npm package
  is plan 3.

- [ ] **Step 1:** Scaffold the Nitro module by hand following Nitro 0.37.2 docs
      (`configuration-nitro-json.md`, `how-to-build-a-nitro-module.md`) and VisionCamera's public
      resizer package (`react-native-vision-camera-resizer`: C++ HybridObject, gradle, CMake, podspec)
      as the reference pattern. `cxxNamespace ["rnscanner"]`, `androidCxxLibName "RnScanner"`,
      `iosModuleName "RnScanner"`; CMake: C++20, `-DANDROID_STL=c++_shared`,
      `-DANDROID_SUPPORT_FLEXIBLE_PAGE_SIZES=ON`.
- [ ] **Step 2:** `apps/example`: Expo SDK 58 app with `expo-dev-client`, depends on
      `rn-scanner` (workspace), one screen showing `createDocumentDetector().coreVersion`.
- [ ] **Step 3:** Verify on the Android emulator: `npx expo run:android` from `apps/example`;
      the screen shows the version. Screenshot into the PR. Close the emulator.
- [ ] **Step 4:** CI `android` job (ubuntu, JDK 17, Android SDK; `bun install`, prebuild, gradle
      `assembleDebug`; `zipalign`/`llvm-readelf` check that every arm64/x86_64 `.so` has LOAD alignment
      ≥ 0x4000). Add `android` to required checks once green.
- [ ] **Step 5:** Commit, PR, merge per AGENTS.md.

---

### Task 2: ONNX Runtime on Android and `detectImage`

**Files:**

- Modify: `cpp/core/include/rnscanner/types.hpp`, `cpp/core/src/preprocess.cpp` (+ test): add
  `PixelFormat::Bgra8` (iOS images and some Android bitmaps arrive as BGRA).
- Modify: `packages/rn-scanner/android/build.gradle`, `CMakeLists.txt`: extract the pinned
  `com.microsoft.onnxruntime:onnxruntime-android` AAR (`headers/*.h`, `jni/<abi>/libonnxruntime.so`;
  the AAR has no prefab) and link it.
- Modify: `src/specs/DocumentDetector.nitro.ts`, `cpp/HybridDocumentDetector.*`
- Create: `cpp/OrtSession.{hpp,cpp}` (owns `Ort::Env`, `Ort::Session`, the input/output buffers)
- Create: `src/detector.ts` (TS wrapper), `apps/example/src/SelfTestScreen.tsx`

**Interfaces:**

- Consumes: plan 1 `ModelManifest` (`src/manifest.ts`), core `preprocess`, `decodeHeatmaps`.
- Produces (spec additions):
  ```ts
  interface DetectionResult { found: boolean; quad: Quad | null /* normalized upright, TL,TR,BR,BL */
    confidence: number; peaks: number[]; error?: string
    timings: { preprocessMs: number; inferMs: number; decodeMs: number } }
  configure(manifestJson: string, modelPath: string): Promise<void>   // loads the session once
  detectImage(image: Image): Promise<DetectionResult>                  // nitro-image Image, upright pixels
  release(): void
  ```
  TS: `loadDetector(manifest: ModelManifest, modelPath: string): Promise<Detector>` validates the
  manifest with `parseManifest` and returns the configured HybridObject.
- Model file: the app passes an absolute file path. The example copies the model package's
  `.onnx` with `expo-asset` (Metro `assetExts` gets `onnx`); the library itself has no asset
  dependency.

- [ ] **Step 1:** Pin `onnxruntime-android` 1.31.1 (same as `onnxruntime-web`) and add Gradle
      dependency verification for it (sha256 `d4d50660300ed2c4f38ffdfd5ab5bfa3a22f995f282dda24f42ea3ea55467b49`
      for `onnxruntime-android-1.31.1.aar` from Maven Central, measured 2026-11-29; re-check before
      pinning). Gradle `extractOrt` task +
      CMake `find_library(... NO_CMAKE_FIND_ROOT_PATH)`; make sure `libonnxruntime.so` is packaged in
      the APK (check with `unzip -l`).
- [ ] **Step 2:** `OrtSession`: CPU EP, `GraphOptimizationLevel::ORT_ENABLE_ALL`, intra-op threads
      from an option (default 2), input/output tensors created over owned buffers once from the
      manifest shapes, tensor names from the manifest. All `Ort::Exception`s caught inside
      `OrtSession::run` and returned as an error string.
- [ ] **Step 3:** `detectImage`: `image->toRawPixelData(false)`, read `pixelFormat` (RGBA or BGRA,
      anything else → error result), build an `ImageView`, crop = whole image, preprocess → run →
      decode with the returned transform. Runs off the JS thread (Nitro `Promise::async`).
- [ ] **Step 4: Parity check (the test that pins the silent defect):** the example's self-test
      screen loads the plan 1 fixture `notebook-on-desk.jpg` with nitro-image and runs `detectImage`;
      it compares the 4 corners with the expected values exported from plan 1's web e2e run
      (`packages/rn-scanner/fixtures/expected-notebook.json`, written by a small script from the e2e
      test) and shows PASS when every coordinate is within 1e-3. Run on the emulator; screenshot in PR.
- [ ] **Step 5:** Commit, PR, merge.

---

### Task 3: Live frames on Android (`enqueue` + worker)

**Files:**

- Modify: `cpp/HybridDocumentDetector.*`, spec; Create: `cpp/FrameMailbox.{hpp,cpp}`,
  `cpp/frameAdapter.{hpp,cpp}` (VisionCamera frame → plane copies → `ImageView`),
  `cpp/tests/frameAdapter_test.cpp` (host test, built with plan 1's core tests)
- Create: `src/useDocumentDetector.ts`, `apps/example/src/LiveDebugScreen.tsx`

**Interfaces:**

- Consumes: `HybridFrameSpec` (`#include <VisionCamera/HybridFrameSpec.hpp>`,
  `find_package(react-native-vision-camera)`), core `measureLuma`, `measureQuad`.
- Produces:
  ```ts
  interface FrameResult extends DetectionResult { photo: Photometrics; metrics: QuadMetrics | null
    frame: { width: number; height: number; timestampMs: number; rotation: 0|90|180|270; mirrored: boolean } }
  enqueue(frame: Frame): boolean            // worklet-safe; copies planes, returns; caller disposes
  setOnResult(cb: (r: FrameResult) => void): void
  setVisibleRegion(region: Rect): void       // preview crop, normalized upright (from coordinates.ts)
  ```
  `useDocumentDetector({ manifest, modelPath })` → `{ detector, frameOutput, result }` where
  `frameOutput` comes from `useFrameOutput({ pixelFormat: 'yuv', onFrame })` with options in
  module constants, and `onFrame` is `'worklet'; detector.enqueue(frame); frame.dispose()`
  (dispose in `finally`).
- [ ] **Step 1:** `frameAdapter`: plane copy into grow-only buffers (no per-frame allocation after
      the first frame of a size), `pixelStride = round(bytesPerRow / width)`, NV12 vs 3-plane,
      rotation from `getOrientation()` (Android: `left` → R90, `right` → R270, `down` → R180; verify on
      the device in Step 4), timestamp normalized to ms.
- [ ] **Step 2:** Mailbox of 1 slot + worker `std::thread` started on `configure`, stopped and
      joined on `release`/destructor; a frame is dropped when the slot is busy. Results through the
      stored callback; the result struct is filled in place, no per-frame `ArrayBuffer`.
- [ ] **Step 3: Host tests** (`frameAdapter_test.cpp`): planes built like VisionCamera reports them
      (Android: 3 planes with row padding and pixelStride 2 chroma; iOS: NV12 with `bytesPerRow > width`)
      produce the same tensor as plan 1's reference image; an asymmetric marker lands in the right corner
      for each rotation.
- [ ] **Step 4: Device check:** example live screen draws the raw quad and shows fps/timings on the
      emulator's virtual camera and on a budget Android phone, phone held upright, landscape and flat.
      Record preprocess/infer/decode p50 over 60 s in the PR. Close the emulator.
- [ ] **Step 5:** Commit, PR, merge.

---

### Task 4: Headless scanner hook

**Files:**

- Create: `src/useDocumentScanner.ts`, `src/useDocumentScanner.test.ts` (pure reducer tested with
  `bun test`; the hook is a thin wrapper)
- Modify: `src/logic/stabilizer.ts`, `src/logic/autoCapture.ts` (+ tests) for N2–N4

**Interfaces:**

- Consumes: `FrameResult` stream (Task 3), plan 1 logic.
- Produces:
  ```ts
  useDocumentScanner(detector, { quality?: QualityPreset | QualityThresholds
    autoCapture?: { enabled?: boolean; sensitivity?: number }; onCapture?: () => void
    view?: { width: number; height: number; mode: 'cover' | 'contain' } })
   → { state: ScannerState; reset(): void }
  interface ScannerState { quad: Quad | null; displayQuad: Quad | null; viewQuad: Point[] | null
    confidence: number; stability: number; guidance: Guidance; failing: Guidance[]
    checks: QualityChecks | null; autoCapture: { state: CaptureState; progress: number } }
  ```
- [ ] **Step 1:** `scannerReducer(prev, result, tMs, options) → ScannerState` (pure), the hook
      feeds it from `setOnResult`. `onCapture` fires once per `fire`.
- [ ] **Step 2: N2–N4:** grace period derived from the observed detection interval (at least
      2.5× the median interval); a grace-bridged miss can never be the firing update; `windowMs`
      clamped to the hold. Tests for each, failing on the old code.
- [ ] **Step 3:** Commit, PR, merge.

---

### Task 5: `<DocumentScannerView>` and capture

**Files:**

- Create: `src/DocumentScannerView.tsx`, `src/Overlay.tsx`, `src/capture.ts`
- Modify: spec + `cpp/HybridDocumentDetector.*`: image functions
- Create: `apps/example/src/ScannerScreen.tsx`

**Interfaces:**

- Produces:
  ```ts
  <DocumentScannerView manifest modelPath autoCapture? quality? overlay?: { stroke?: string; fill?: string }
    renderOverlay?: (s: ScannerState) => ReactNode onDetection? onCapture?: (page: Page) => void ref />
  ref: { capture(): Promise<Page>; setTorch(on: boolean): void }
  interface Page { originalUri: string; croppedUri: string; quad: Quad; filter: 'color'|'gray'|'bw'; detectorId: string }
  native: warpImage(image: Image, quad: Quad, filter: 'color'|'gray'|'bw'): Promise<Image>
  ```
- [ ] **Step 1:** View = VisionCamera `<Camera>` (`orientationSource="interface"`, frame output from
      Task 3, photo output) + overlay. Default overlay draws `viewQuad` with `react-native-svg` (peer
      dependency, already in Expo); `renderOverlay` replaces it.
- [ ] **Step 2:** Capture: `capturePhoto` → `toImage()`; if the pixels are not upright (check on
      the device), rotate with nitro-image by `photo.orientation`; `detectImage` on the full photo
      (re-detect, fall back to the live quad when not found); `warpImage`; save both with
      `saveToTemporaryFileAsync`.
- [ ] **Step 3: Device check** on the budget Android phone: auto-capture on a sheet of paper,
      cropped result looks straight; screenshots of the screen and the result in the PR (blank paper or
      a printed public-domain page, no personal documents).
- [ ] **Step 4:** Commit, PR, merge.

---

### Task 6: Replay source (simulators, tests, demo)

**Files:**

- Create: `src/useReplaySource.ts`, `apps/example/src/ReplayScreen.tsx`,
  `apps/example/assets/replay/` (synthetic or CC0 frames, listed with license in a README)

**Interfaces:**

- Produces: `useReplaySource(detector, images: Image[], { fps?: number; loop?: boolean })` pushes
  `detectImage` results into the same `setOnResult` stream, so `useDocumentScanner` and the view
  overlay work without a camera. `DocumentScannerView` gets `source?: 'camera' | { replay: Image[] }`.
- [ ] **Step 1:** Implement; the example's replay screen runs on the Android emulator with the
      camera off. Screenshot in PR.
- [ ] **Step 2:** Commit, PR, merge.

---

### Task 7: Web

**Files:**

- Create: `src/web/worker.ts`, `src/web/detector.web.ts`, `src/DocumentScannerView.web.tsx`,
  `src/useDocumentDetector.web.ts`
- Modify: `cpp/core/wasm/CMakeLists.txt` and `src/web/core.ts` as needed for bundlers (the built
  `core.js` uses a computed import and a Node-only branch, flagged in plan 1)

**Interfaces:**

- Same TS API as native (`loadDetector`, `useDocumentDetector`, `useDocumentScanner`,
  `DocumentScannerView`, `detectImage` on `ImageBitmap | HTMLImageElement`).
- [ ] **Step 1:** Worker holds `core.wasm` + onnxruntime-web (WebGPU when available, else WASM);
      frames from `requestVideoFrameCallback` → `VideoFrame`/`ImageBitmap` transferred to the worker.
- [ ] **Step 2:** The example app runs on web (`npx expo start --web`), self-test (Task 2's
      parity check) passes in the browser, live view works with a webcam. Screenshots in PR.
- [ ] **Step 3:** Commit, PR, merge.

---

### Task 8: iOS

**Files:**

- Create: `packages/rn-scanner/RnScanner.podspec` (deps `VisionCamera`, `NitroImage`; ONNX Runtime
  1.31.1 as a vendored `onnxruntime.xcframework`), iOS bits of the example.

- [ ] **Step 1: Get ONNX Runtime 1.31.1 for iOS from NuGet.** At `pod install`, the podspec downloads
      `https://api.nuget.org/v3-flatcontainer/microsoft.ml.onnxruntime/1.31.1/microsoft.ml.onnxruntime.1.31.1.nupkg`,
      checks its sha256 (pinned in the podspec), extracts `runtimes/ios/native/onnxruntime.xcframework.zip`
      and vendors the framework; cached between installs; nothing committed. Note: CocoaPods does not
      run `prepare_command` for local (`:path`) pods, so the download runs from the podspec's Ruby or an
      npm `postinstall`; pick one and say why. If NuGet is unreachable, **stop and ask the maintainer**
      (fallback: the same file as a release asset of this repo, with its sha256 and ORT's MIT license).
- [ ] **Step 2:** The podspec builds the module, the example runs on the iOS
      simulator with the replay screen (no camera there) and the self-test parity check passes.
- [ ] **Step 3:** Device check on an iPhone if one is available; otherwise say so in the PR.
- [ ] **Step 4:** Commit, PR, merge.

---

### Task 9: Apple Vision provider (opt-in, iOS)

**Files:**

- Create: `src/specs/AppleVisionDetector.nitro.ts` (`HybridObject<{ ios: 'swift' }>`),
  `ios/HybridAppleVisionDetector.swift`, `src/providers/appleVision.ts`

**Interfaces:**

- Same `enqueue` / `setOnResult` / `detectImage` contract and `FrameResult` shape, so
  `useDocumentScanner` takes either detector. Uses `VNDetectDocumentSegmentationRequest` on the
  frame's pixel buffer; corners converted from Vision's bottom-left-origin coordinates to normalized
  upright TL,TR,BR,BL. Never the default.
- [ ] **Step 1:** Implement; example toggle on iOS; check on the simulator with replay and on a
      device if available.
- [ ] **Step 2:** Commit, PR, merge.

---

### Task 10: Docs, CI and notes

- [ ] **Step 1:** README (what works now, install, minimal headless and view examples), AGENTS.md
      (new commands: example app, Android/iOS builds, device-check rules; gotchas found in this plan),
      `.coderabbit.yaml` paths for `packages/rn-scanner/cpp`, `android`, `ios`, `apps/example`.
- [ ] **Step 2:** Update the maintainer's memory notes (state, where things live, decisions).
- [ ] **Step 3:** Commit, PR, merge.

## Done when

Tasks 1–10 merged with CI green (`js`, `cpp`, `wasm`, `android`, plus `ios` if Task 8 ran), the
parity self-test passing on Android, web and (if available) iOS, and the live scanner checked on
a budget Android phone. One consolidated CodeRabbit review of the plan and one whole-plan review
before calling it done.
