<img src="assets/icon.svg" width="64" height="64" alt="">

# rn-scanner

An open-source document scanner for React Native (iOS, Android and Web). It detects a document in
the camera preview with a swappable detector, applies one shared decision layer (stability, quality
checks, auto-capture) and provides image functions for cropping and enhancing the result. The
detection core is C++, shared across platforms and compiled to WebAssembly for the web.

**Status: under construction. Nothing is published yet.** The design is in
[docs/superpowers/specs/2026-11-28-document-scanner-library-design.md](docs/superpowers/specs/2026-11-28-document-scanner-library-design.md).

## What works today

The foundation (plan 1) is done and tested on desktop and in CI. The native module runs on the
Android emulator and on the iOS simulator (example app in `apps/example`); it has not been checked
on an iPhone yet. The web build of the example compiles in CI; it has not been checked in a browser
yet.

| Part                                   | Where                                                                          | State                                                                                                  |
| -------------------------------------- | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------ |
| C++ core: preprocess, decode, geometry | `cpp/core`                                                                     | Done. Host tests, sanitizers in CI                                                                     |
| C++ core: photometrics, warp, enhance  | `cpp/core`                                                                     | Done                                                                                                   |
| The same core as WebAssembly           | `cpp/core/wasm`, `packages/rn-scanner/src/web`                                 | Done. Same results as the native build (parity test)                                                   |
| Model manifest and DocAligner package  | `packages/rn-scanner/src/manifest.ts`, `packages/models/docaligner-fastvit-t8` | Done. End-to-end test on a real photo                                                                  |
| Decision layer (TypeScript)            | `packages/rn-scanner/src/logic`                                                | Done: stabilizer, quality, guidance, auto-capture, coordinates                                         |
| Native module (Nitro, iOS/Android)     | `packages/rn-scanner/cpp`, `packages/rn-scanner/src`                           | `detectImage(image)` and live frames (`useDocumentDetector`). Android emulator; iOS simulator (replay) |
| Scanner hook (headless)                | `packages/rn-scanner/src/useDocumentScanner.ts`                                | `useDocumentScanner`: quad in view pixels, guidance, auto-capture. Tested; not yet on a device         |
| Scanner view and capture               | `packages/rn-scanner/src/DocumentScannerView.tsx`, `capture.ts`                | `<DocumentScannerView>`: camera, overlay, auto-capture, photo to straightened page. Android emulator   |
| Replay source (no camera)              | `packages/rn-scanner/src/useReplaySource.ts`                                   | `useReplaySource`, `source={{ replay }}`: still images, same pipeline. Android emulator                |
| Web                                    | `packages/rn-scanner/src/*.web.ts(x)`, `src/web`                               | Same API: detector in a Web Worker (core in WebAssembly, ONNX Runtime Web), webcam view, replay        |
| Apple Vision provider (iOS, opt-in)    | `packages/rn-scanner/ios`, `src/providers/appleVision.ts`                      | `useAppleVisionDetector`, `provider="apple-vision"`. Tested on macOS's Vision; not on an iPhone        |
| Benchmark, providers list, release     |                                                                                | Plan 3                                                                                                 |

## How detection works

```
image ─▶ C++ preprocess ─▶ model (ONNX Runtime) ─▶ C++ decode ─▶ 4 corners + confidence
          crop, resize,       4 heatmaps of           peak of each
          channel order       128x128 (DocAligner)    heatmap, mapped back
                                                       to the image
                                   ─▶ TypeScript: stabilizer ─▶ quality ─▶ guidance ─▶ auto-capture
```

- Corners are normalized to the upright image (0..1), ordered top-left, top-right, bottom-right,
  bottom-left.
- Everything model-specific (input size, channel order, tensor names, threshold) is in the model's
  `manifest.json`. A model with a new output kind needs a new decoder; nothing else changes.
- On a phone the camera's frame worklet only hands each frame to the native detector, which copies
  it and returns; the model runs in a native worker thread, and only the result reaches JavaScript.
  Frames that arrive while the worker is busy are dropped.
- On the web a Web Worker holds the same core (WebAssembly) and ONNX Runtime Web (WebGPU when the
  browser has it, else WebAssembly). Each new video frame (`requestVideoFrameCallback`) is
  transferred to it as a `VideoFrame` while it is idle; the result comes back to the same
  TypeScript decision layer.
- ONNX Runtime's official builds for Android and iOS contain a telemetry client. rn-scanner turns
  it off unless the app opts in when it builds; see [ONNX Runtime telemetry](#onnx-runtime-telemetry).

## Apple Vision (iOS, opt-in)

On iOS the detector can be Apple's `VNDetectDocumentSegmentationRequest` instead of the model:
`useAppleVisionDetector()` for the headless hook (pass its `detector` to `useDocumentScanner`),
or `<DocumentScannerView provider="apple-vision" />`. It needs no bundled model. It is never the
default, because its results differ from the model's, so a page does not scan the same on iOS as
on Android and the web. It throws on Android and the web.

What differs in its results: `confidence` is Vision's single score for the page (`peaks` repeats
it), a page counts as found from `minConfidence` (default 0.5, a value of ours: Apple documents no
threshold), and the quad starts at the image's top-left corner rather than the page's own (Vision
names corners by position). Metrics, photometrics, the warp and capture are the same code as the
model's.

The iOS simulator cannot show it working: there Vision's document request runs on the CPU only and
answers the same outline for every image. Its code is checked on macOS instead, with the real
Vision framework (`bun run native:test` on a Mac): still images, crops, and camera frames in each
of the four orientations.

## ONNX Runtime telemetry

ONNX Runtime 1.31.1 for Android (the `onnxruntime-android` AAR) and iOS (the xcframework in the
`Microsoft.ML.OnnxRuntime` NuGet package) contains Microsoft's 1DS telemetry client, on by default.
On the iOS simulator, creating ONNX Runtime's environment uploaded a `ProcessInfo` event to
`https://mobile.events.data.microsoft.com/OneCollector/1.0` about 16 seconds after the app started:
device model, CPU, OS version, app name, an installation id and ONNX Runtime's version. It also
created a database under the app's `Library/Application Support/Microsoft/DeveloperTools/`. The
Android AAR also declares a component that starts with the app (`ai.onnxruntime.TelemetryInitializer`,
a content provider).

**By default rn-scanner turns it off:** it sets the environment variable `ORT_DISABLE_TELEMETRY=1`
before ONNX Runtime's first environment exists (for the whole app, so other ONNX Runtime users in
the same app are covered too, and an app's own value of that variable is overwritten), calls
`DisableTelemetryEvents`, and on Android removes the AAR's component from the app's manifest.
The AAR's network permissions stay; React Native apps have them anyway.

How it was checked:

- iOS simulator: before the change the app's URL cache held the upload above. After it, with a
  clean install and a few minutes of detection, there was no `Microsoft` directory in the app's
  data, the URL cache held only the development server, and `lsof` showed no other connections.
- Android emulator (API 36, arm64): the emulator's own packet capture (`emulator -tcpdump`, with
  Wi-Fi off so the app's traffic used the captured interface), the self-test after a clean install
  and a replay scan in another run, three to four minutes each: no DNS lookup of a Microsoft name,
  no connection to a Microsoft address, and nothing from ONNX Runtime's telemetry in the log. The
  app's merged manifest has no `TelemetryInitializer`.
- Android with the switch below on, as a control: the component starts and logs
  `ORTTelemetry: Unable to initialize telemetry` (an `UnsatisfiedLinkError`: its Java code calls a
  native method, `HttpClient.isDeviceIdCollectionEnabled`, that `libonnxruntime.so` 1.31.1 does not
  export), and nothing was sent either. So on Android, version 1.31.1 did not upload anything in
  this test even when allowed; the default turns it off anyway, in case a later version fixes this.

**To turn ONNX Runtime's telemetry on**, set the switch when the app builds. It is a build
setting, so it cannot change at run time. Leaving it unset is the same as off.

| Platform | Where                                 | On                                    | Off (default)                          |
| -------- | ------------------------------------- | ------------------------------------- | -------------------------------------- |
| Android  | the app's `android/gradle.properties` | `RnScanner_enableOrtTelemetry=true`   | `RnScanner_enableOrtTelemetry=false`   |
| iOS      | the top of the app's `ios/Podfile`    | `$RnScannerEnableOrtTelemetry = true` | `$RnScannerEnableOrtTelemetry = false` |

Then rebuild (Android) or run `pod install` again and rebuild (iOS). With the switch on, rn-scanner
compiles without the two calls above (the C++ define `RNSCANNER_ORT_TELEMETRY`) and keeps the
AAR's component, so ONNX Runtime behaves as its own default. The build prints a line saying
telemetry is left on.

An Expo app that generates `android/` and `ios/` (`expo prebuild`) writes both lines with a config
plugin of its own, listed in `plugins` of its app config:

```js
// plugins/withOrtTelemetry.js
const { withGradleProperties, withPodfile } = require('expo/config-plugins')

module.exports = function withOrtTelemetry(config) {
  config = withGradleProperties(config, (c) => {
    c.modResults.push({ type: 'property', key: 'RnScanner_enableOrtTelemetry', value: 'true' })
    return c
  })
  return withPodfile(config, (c) => {
    c.modResults.contents = `$RnScannerEnableOrtTelemetry = true\n${c.modResults.contents}`
    return c
  })
}
```

## Repository layout

```
cpp/core/            C++20 core, standard library only (tests use doctest)
  include/rnscanner/ public headers: types, preprocess, decode, geometry, luma, imageops
  wasm/              C ABI and the WebAssembly build
  tools/             parity fixture generator
packages/rn-scanner/ the library package (TypeScript; C++ module in cpp/, android/, ios/)
  src/logic/         decision layer
  src/web/           the WebAssembly core's wrapper, the web detector's pipeline and its worker
  wasm/              build output: core.{js,wasm} and the worker script (`*.d.ts` are committed)
  fixtures/          test photos (CC0) and their annotations
packages/models/*/   one package per model: manifest, license, fetch script (the .onnx is a release asset)
docs/superpowers/    design (specs/) and implementation plans (plans/)
```

## Development

Requirements: [Bun](https://bun.com) 1.4.5, CMake ≥ 3.21, Ninja, a C++20 compiler, and
[Emscripten](https://emscripten.org) 7.0.1 for the WebAssembly build.

```sh
bun install
bun run fmt:check && bun run lint && bun run check && bun run test   # what CI's js job runs
bun run cpp:test                                                      # C++ core, native
bun run wasm:build && bun run wasm:test                               # C++ core as WebAssembly
(cd packages/models/docaligner-fastvit-t8 && bun run fetch)          # model file, checked by sha256
bun test packages/rn-scanner/src/e2e.test.ts                          # photo → corners with the model
bun run web:build                                                     # the web detector's worker
```

The example app on the iOS simulator (macOS with Xcode and CocoaPods; the first `pod install`
downloads ONNX Runtime for iOS, 160 MB, into `~/Library/Caches/rn-scanner`):
`cd apps/example && bunx expo run:ios`, or `bunx expo prebuild --platform ios`, then build
`ios/rnscannerexample.xcworkspace` with Xcode or `xcodebuild`. The simulator has no camera: use the
Self-test and Replay tabs.

The example app on the web (after `wasm:build`, `fetch` and `web:build`):
`cd apps/example && bunx expo start --web`, then open the printed URL (localhost: the camera needs
HTTPS or localhost). `bunx expo export --platform web` writes a static build to `apps/example/dist`.

### Using the web detector

The API is the one of iOS and Android, with these differences:

- `modelPath` is the model's URL, and the detector needs the URLs of two WebAssembly files, passed
  as `web: { coreWasm, ortWasm }` (`DetectorOptions`, `useDocumentDetector`, and the `web` prop of
  `DocumentScannerView`): `wasm/core.wasm` of this package and
  `onnxruntime-web/ort-wasm-simd-threaded.jsep.wasm`. With Metro (Expo), add `wasm` and `onnx` to
  `resolver.assetExts` and take the URLs with expo-asset (`apps/example/src/platform.web.tsx`).
- The worker is a prebuilt script inside the package, started from a `blob:` URL, so the app's
  bundler never processes ONNX Runtime Web. A Content Security Policy must allow `worker-src blob:`.
- `useDocumentDetector` returns `frameOutput` as a ref for a `<video>` that plays a camera stream;
  `DocumentScannerView` opens the camera itself (`getUserMedia`).
- `detectImage` and replay sources take an `ImageBitmap` or an `<img>`. Captured pages are JPEG
  object URLs (`blob:`); the photo is the camera frame on show, so `photoSize` is ignored.

Contributions go through pull requests; read [AGENTS.md](AGENTS.md) first.

## License

[MIT](LICENSE). Model weights carry their own license, stated in each model package.
