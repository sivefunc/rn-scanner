# Changelog

All notable changes to this project are listed here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses
[Semantic Versioning](https://semver.org/spec/v2.0.0.html). Versions before 1.0 may change the API
in a minor version.

On npm since 0.2.0, as `rn-scanner` until 0.2.1.

## [Unreleased]

## [0.3.1] - 2027-01-02

### Fixed

- **Web:** the detector starts on iPhones with iOS 17, in Safari and in every other browser there. No model loaded
  (`model-open`, `RangeError: Out of memory`), and the camera stayed without guidance. Two causes, both in Safari 17: it gives
  no shared memory of 2 GB or more, of which ONNX Runtime reserves 4 GB and uses 48 MB with the default model, and
  before 17.5 it computes wrong an instruction that ONNX Runtime has used since 1.24
  ([microsoft/onnxruntime#33426](https://github.com/microsoft/onnxruntime/issues/33426)). Checked on iPhones with iOS 17.0,
  17.3, 17.5, 18.0 and 27. iPhones with iOS before 16.4 have no WebAssembly SIMD, which ONNX Runtime needs, and stay without it.

### Known limits

- The 30-minute run on a phone is still the one of 0.2.1: since then the code of iOS and Android changed only in names, and this
  version changes only the web's.
- On the web, iOS 26 and 16.4 to 16.7 are unchecked.
- On a real iPhone the detector has run on camera frames in an app (iPhone 15, iOS 17.6, 26 ms each, with 0.2.1), without a page
  in view. Finding one there, Apple Vision and `coreML` are unchecked. The other limits of 0.2.0, below, are the same.

## [0.3.0] - 2027-01-02

### Added

- **A site, [scanner.joan.engineer](https://scanner.joan.engineer):** the documentation, with a page for every function and type, and the benchmarks
  of every model. Each page of the documentation is also Markdown for agents, at its address plus `.md`.

### Changed

- **The package has a new name, `@sivefunc/react-native-scanner`.** To move an app from `rn-scanner`, change the name in
  `package.json` and in the imports, also those of `/web`, `/expo` and `/models/...`; the command is now
  `npx @sivefunc/react-native-scanner model`. The API, the pod (`RnScanner`) and the build switches
  (`RnScanner_enableOrtTelemetry`, `$RnScannerEnableOrtTelemetry`) are the same. An app that leaves the library out of
  autolinking writes the new name there too. Messages and logs start with `react-native-scanner`. On iOS the next
  `pod install` downloads ONNX Runtime once more, into `~/Library/Caches/react-native-scanner`. `rn-scanner` stays on npm
  at 0.2.1.

### Known limits

- The 30-minute run on a phone is the one of 0.2.1: since then only names changed in the library's code (messages,
  comments and paths).
- The limits of 0.2.0, below, are the same.

## [0.2.1] - 2027-01-02

### Fixed

- **iOS, Android:** a detector that is released frees its copy of the last camera frame at once. It stayed until the
  garbage collector took the detector's object: on a Galaxy A07, opening and closing an app's camera screen 30 times in
  40 seconds left 67 MB of native memory instead of 100.

## [0.2.0] - 2027-01-01

### Added

- **Threads on the web, opt-in.** With `threads: 2` or more, on a cross-origin isolated page (two
  response headers, README, "Threads on the web"), the model's WebAssembly runs on that many threads.
  The default on the web is one, as before. `DocumentScannerView` has the `threads` prop.
- **Timings of every step.** `DetectionTimings` also has the copy of the frame (`copyMs`), the quality
  measurements (`measureMs`), the total with its waits (`totalMs`) and the start on the clock of
  `performance.now()` (`startMs`). A captured `Page` says how long each step of the capture took
  (`Page.timings`, `CaptureTimings`), and `warpImage` its own (`WarpTimings`).
- **Benchmark:** the device run times the way from the camera to the screen and the CPU time of every
  thread, the capture run every step of a capture, and `profile.ts` the default model operator by
  operator on the phone.
- **`npx rn-scanner model [name]`:** downloads a model into the app, checks its sha256 and puts its license next to it.
  The library has the manifest of every model (`rn-scanner/models/<name>`), so there is one package to install and an app
  carries only the model it uses.
- **Diagnostics: `addDiagnosticsListener`.** One listener hears what loads and on what it runs, what fails and why, and
  how each scan and capture went, for the app's own logs and error tracking (README, "When something fails"). What
  failed has a code (`ScannerErrorCode`), also in the errors thrown (`ScannerError`) and as `errorCode` of
  `useDocumentDetector`. Before, a model that could not use the GPU ran on the CPU without a word.
- **`Page.originalSize`:** width and height of the whole photo.
- **`rn-scanner/web`:** the library with the types it has on the web, for web files. Also `preloadDetector`, which
  downloads what the browser will use before the camera opens, and `focusAgain`.
- **For an app with its own camera screen:** `useRefocus`, the rule by which the view asks the camera to focus;
  `QUALITY_PRESETS`, to change one limit and keep the rest; and the type `Guidance`.
- **Standard benchmark:** `bun run bench` measures every model on the same 1,000 pictures of five public
  photo sets and the synthetic set, downloads only those, and orders the models in docs/PROVIDERS.md
  with confidence intervals. `--full` takes every picture.

### Changed

- **The package contains compiled JavaScript and type declarations**, and says in `exports` what is public. Imports
  such as `rn-scanner/src/...` no longer work.
- **`modelPath` may be null or undefined** while the app does not have the file yet: the detector waits for it.
- **`modelPath` also takes a `file://` URI** on iOS and Android, as expo-asset gives it. Its path is decoded: after an
  over-the-air update on iOS it contains `Application%20Support`, and an app that only removed `file://` had no
  detector then.
- **The web detector works in browsers that do not tell when a video shows a frame** (Firefox before 132).
- **What a capture keeps on the web is a choice, `capture.webSource`.** By default a video frame of 1440x1920,
  which is there at once, where taking a photo would stop the video (Chrome), and a photo of `photoSize`
  in Safari since 18.4; `'photo'` and `'video'` insist on one. Before, it was a frame of 1280x960
  (README, "The photo on the web").
- **A mild blur is noticed, on every platform.** A page held still is compared with the sharpest view of it in
  the last seconds, and is `blurred` with less than 35 % of that sharpness (`strict` 50 %, `permissive` 20 %):
  no automatic capture, and `refocus` asks the camera. `QualityThresholds.minSharpnessShare` changes it; limits
  that do not name it compare nothing.
- **`refocus` works on the web** (Chrome): the view makes the camera focus again on a page that stays blurred,
  and whenever the camera opens, which now and then leaves it out of focus.
- **Browsers download less on the first visit, and start sooner.** They get the smallest build of ONNX Runtime
  that uses what they have: 14.8 MB instead of 29.5 without WebGPU, 17.9 MB with WebGPU and JavaScript Promise
  Integration (Chrome 137, Firefox 153, Safari 27 and later).
- **Breaking, web: the detector's worker is a file the browser downloads, no longer part of the app's bundle.**
  That takes 670 KB (170 compressed) off the bundle of every visitor; a browser downloads one script of 94 to
  432 KB with the rest. `WebFiles` has five new required URLs: `ortWasmJspi`, `ortWasmCpu`, `worker`, `workerJspi`
  and `workerCpu`. In an Expo app, take them all from the new `rn-scanner/expo`, and let Metro serve `.txt`:

  ```ts
  import { webFiles } from 'rn-scanner/expo' // web={webFiles}
  // metro.config.js
  config.resolver.assetExts.push('onnx', 'wasm', 'txt')
  ```

- **An automatic capture no longer waits for the focus first and for the hold after it.** The time a page is
  held still counts while only the lens is off, and on Android the camera is asked to focus on each page as
  soon as it is held, not after 1.5 s of blur. On a phone whose autofocus settles wrong as the camera opens, a
  page was there after 3.0 s instead of 5.7; with an autofocus that works nothing changes. `refocus: 'blurred'`
  asks only when a page stays blurred.
- On the web a second model (`fallback`) is loaded after the first, not beside it.
- **The web detector loads without a connection** from the copies the browser keeps, also once they are stale.
- **The web's live search and captures are quicker.** Pixels are read through the GPU, frames are looked at
  with their long side at 1280 pixels, and no frame is searched during a capture. Where the browser gives
  the camera's own pixels in a form the core knows, it reads them instead of a converted copy: 0.03 s less per search on a
  budget phone.
- **A capture on the web reads the photo's pixels once,** for finding the page and for straightening it, instead
  of once for each (`WebDocumentDetector.hold`).
- **The web detector starts sooner from the second visit on.** ONNX Runtime's WebAssembly is compiled
  from its URL, so Chrome keeps the compiled code (README, "Web"). A later `configure` of the same
  detector does not download or compile it again.
- The detector's thread is named `rnscanner`, so profilers show it.
- The device run's `totalMs` is now measured from the copy to the result, waits included; before, it
  was the sum of preprocess, inference and decode.
- `threads` must be a whole number of at least 1 on every platform; anything else is refused with a
  `RangeError`. The web took 0 as "as many as ONNX Runtime likes".
- Changing `autoCapture.sensitivity` no longer forgets how steady the page has been.

### Removed

- `loop` of `useReplaySource`: the images always start again after the last one.

### Fixed

- **Web:** a camera that stops by itself (unplugged, permission withdrawn) is reported to `onError`, and
  so is a detector's worker that fails after the model has loaded. The view just stopped finding pages.
- **`rearm()` during a manual capture** is no longer undone when that capture ends.
- **Replay with images of different shapes:** each result is placed and measured with its own image's
  size, not the one before it. On the web, an `<img>` still loading when the view opens is drawn once it
  has loaded.
- A sensitivity that is not a number counts as the default; auto-capture never fired.
- The web and the native detectors take the same values of `afterMisses`.
- The web worker closes the image of a `warpImage` asked for before any model has loaded.
- A replaced native `configure` stops before it loads the next model; it loaded both.
- The types `QualityThresholds` and `QualityPreset` are exported.

### Known limits

- Not run on a real iPhone: live frames, photo capture, Apple Vision and `coreML` there are unchecked. On the
  simulator, an app with the packed library finds a page in still images and captures it.
- Tested on one phone, a budget Android one, in the example app and in another app. The 30-minute run had a small
  printed card in view, not a full sheet.
- The torch on the web is not checked on a real phone.
- The default model loses pages that fill more than about half of the frame (docs/PROVIDERS.md).

## [0.1.0] - 2026-12-22

The first version. The library package is `rn-scanner` 0.1.0. The model packages have their own
versions (the default model 2.0.0, the others 1.0.0) and download their `.onnx` file from this
repository's model releases (FastViT-SA24 from docsaid.org, its authors' site).

### Added

- **C++ core** (`cpp/core`, standard library only): preprocessing of camera frames into the
  model's input tensor, heatmap and point
  decoding into a quad, quad geometry, photometrics, perspective warp and enhance filters.
  Frames may be YUV 4:2:0 in any plane layout (Android `YUV_420_888`, Apple NV12, I420), RGBA or
  BGRA.
- **WebAssembly build** of the same core, with a parity test against the native build.
- **Model packages** with a manifest that pins license and sha256: DocAligner FastViT-T8 (the
  default), and the optional DocAligner LCNet-100, DocAligner PReg-LC050-XAtt, DocAligner
  FastViT-SA24 and MakeACopy DocQuad. Output kinds `heatmap` and `coords`. The default model's file
  is 6.7 MB: DocAligner's 13.2 MB file rewritten by a committed script, not retrained, with the same
  accuracy on every benchmark set.
- **Decision layer** (TypeScript): stabilizer, quality checks, user guidance, auto-capture and
  coordinate mapping, with three presets.
- **Native module** (Nitro) on Android and iOS, running ONNX Runtime 1.31.1: `detectImage`,
  `warpImage` and live camera frames through VisionCamera's frame output. ONNX Runtime's telemetry
  is off by default; a build-time switch turns it back on. On Android its threads sleep between
  operators instead of spinning, which lowers the app's CPU use.
- **`coreML` option** (iOS, off by default): runs the main model with CoreML. A model CoreML does not
  take runs on the CPU, and the detector's `usesCoreML` says which one it was.
- **`useDocumentScanner`**, the headless hook, and **`<DocumentScannerView>`**, the ready-made view
  with camera, outline overlay, guidance, auto-capture and the straightened page. Its `onError`
  reports a model that cannot be loaded or that fails while it runs, camera and torch errors, and
  failed automatic captures.
- **`refocus`** (iOS and Android, on by default): the view asks the camera to focus again on a page
  that is held still but stays blurred, because a camera's own autofocus can settle at a wrong
  distance and stay there.
- **Replay source**: still images through the same steps as the camera, for tests and demos.
- **Web**: the detector in a Web Worker (core in WebAssembly, ONNX Runtime Web) and a webcam view.
- **Apple Vision provider** (iOS, opt-in): `useAppleVisionDetector`, `provider="apple-vision"`.
- **Fallback model** (off by default): a second model runs after a number of frames without a page.
- **Benchmark** (`tools/benchmark`): SmartDoc 2015, a synthetic set, page sizes and cut pages;
  device runs over adb, with speed, memory, CPU use and the time automatic captures take; model
  files on the CPU and with CoreML on a Mac; calibration of the thresholds; the providers table in
  [docs/PROVIDERS.md](docs/PROVIDERS.md).
- **`model:check`** and the guide to add a model ([docs/ADDING-A-MODEL.md](docs/ADDING-A-MODEL.md)).
- **Example app** (Expo) with Scanner, Live camera, Replay and Self-test tabs.

### Known limits

- Not run on a real iPhone: live frames, photo capture, Apple Vision and `coreML` there are
  unchecked.
- Tested on one phone, a budget Android one. The 30-minute run with a page in view passed before
  `refocus` was added and was not repeated with it; 20 automatic captures in a row were
  (tools/benchmark/README.md, "Captures").
- The torch on the web is not checked on a real phone.
- The default model loses pages that fill more than about half of the frame (docs/PROVIDERS.md).
- Thresholds other than the calibrated ones come from the design, not from measurements.

[0.3.1]: https://github.com/sivefunc/react-native-scanner/releases/tag/v0.3.1
[0.3.0]: https://github.com/sivefunc/react-native-scanner/releases/tag/v0.3.0
[0.2.1]: https://github.com/sivefunc/react-native-scanner/releases/tag/v0.2.1
[0.2.0]: https://github.com/sivefunc/react-native-scanner/releases/tag/v0.2.0
[0.1.0]: https://github.com/sivefunc/react-native-scanner/releases/tag/v0.1.0
