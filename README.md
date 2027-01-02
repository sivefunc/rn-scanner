<img src="assets/icon.svg" width="64" height="64" alt="">

# react-native-scanner

An open-source document scanner for React Native (iOS, Android and Web). It detects a document in
the camera preview with a swappable detector, applies one shared decision layer (stability, quality
checks, auto-capture) and provides image functions for cropping and enhancing the result. The
detection core is C++, shared across platforms and compiled to WebAssembly for the web.

**Status: 0.x, the API may still change.** Changes are in [CHANGELOG.md](CHANGELOG.md). The design is in
[docs/superpowers/specs/2026-11-28-document-scanner-library-design.md](docs/superpowers/specs/2026-11-28-document-scanner-library-design.md).

## What works today

The same API on every platform: a ready-made scanner view, a headless hook, and still-image
detection. Each platform runs the same C++ core and the same model by default.

| Platform                       | Checked on                                                                                                                                                                                                                                                                                        | Not checked yet                                                                   |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| Android                        | Emulator (API 36, arm64). A budget Android phone: self-test equal to the reference, live outline on the page with the phone held upright, in landscape and flat over the page (5 to 6.6 detections a second), capture, 30 minutes of live camera without a crash, with a page in view and without | Other phones; that a page captured with the phone flat comes out the right way up |
| iOS                            | Simulator: self-test equal to the reference, replay, capture                                                                                                                                                                                                                                      | A real iPhone: live camera frames, photo capture                                  |
| Web                            | Chromium: self-test equal to the reference (WebGPU), replay outline. CI: Chromium 92 (2021), Chrome and Firefox find the page of a photo, also with the server of the model and the WebAssembly files stopped                                                                                     | A webcam (Live camera and Scanner tabs)                                           |
| Apple Vision provider (opt-in) | macOS's Vision framework (`bun run native:test`): still images, crops, camera frames in each orientation                                                                                                                                                                                          | A real iPhone; the iOS simulator's Vision cannot be used (see below)              |

"Self-test equal to the reference": the example app's Self-test tab runs the detector on a test
photo and compares its corners with the ones the web pipeline gives on desktop (largest difference
6.0e-8 on Android, iOS and in Chromium).

## Install

```sh
npm install @sivefunc/react-native-scanner
npx @sivefunc/react-native-scanner model # the default model, into assets/models
```

The second command downloads the model that finds the page (6.7 MB), checks its sha256 and puts it in the app's folder,
with its license: commit it, or run the command in `postinstall`. The app bundles it, so nothing is downloaded from here
while it runs. `npx @sivefunc/react-native-scanner models` lists the others, and [Models](#models) compares them. Write
the name with its scope: `react-native-scanner` alone is another package on npm. Until version 0.2.1 this library was
`rn-scanner` ([changelog](CHANGELOG.md)).

The library needs React Native's New Architecture, and an app with native code of its own: a development build in Expo,
not Expo Go.

1. What the app also needs, with the versions the library is developed and tested with. In an Expo app,
   `npx expo install` picks the ones of its SDK:

   | Package                                                                   | Version                         | For                                                        |
   | ------------------------------------------------------------------------- | ------------------------------- | ---------------------------------------------------------- |
   | `react-native-vision-camera`                                              | 5.2.5                           | camera, frames, photos (iOS, Android)                      |
   | `react-native-vision-camera-worklets`, `react-native-worklets`            | 5.2.5, 0.13.3                   | VisionCamera's frame output                                |
   | `react-native-nitro-modules`, `react-native-nitro-image`                  | 0.37.2, 0.15.2                  | the native module and its still images                     |
   | `react-native-svg`                                                        | 15.16.0                         | the view's default overlay                                 |
   | `expo-asset`                                                              | 58.0.21                         | the model as a file, `@sivefunc/react-native-scanner/expo` |
   | `onnxruntime-web`, `react-native-web`, `react-dom`, `@expo/metro-runtime` | 1.31.1, 0.21.4, 19.3.0, 58.0.19 | web only                                                   |

   `onnxruntime-web` has to be exactly 1.31.1: the web worker is built for it.

2. Metro bundles the model as an asset, and on the web also the files of the detector:

   ```js
   // metro.config.js
   const { getDefaultConfig } = require('expo/metro-config')
   const config = getDefaultConfig(__dirname)
   config.resolver.assetExts.push('onnx', 'wasm', 'txt')
   module.exports = config
   ```

3. An app that uses it only on the web can leave its native part out of iOS and Android, in `package.json`. It
   then imports the library only from `.web` files:

   ```json
   { "expo": { "autolinking": { "exclude": ["@sivefunc/react-native-scanner"] } } }
   ```

4. Per platform:
   - **Android:** nothing to add. Gradle fetches `onnxruntime-android` 1.31.1 from Maven Central
     and stops the build if the AAR's sha256 differs from the pinned one. The app needs the
     `CAMERA` permission.
   - **iOS:** `pod install` runs `RnScanner.podspec`, which downloads ONNX Runtime 1.31.1 for iOS
     once (the NuGet package `Microsoft.ML.OnnxRuntime`, 160 MB) into
     `~/Library/Caches/react-native-scanner` (or `$RNSCANNER_CACHE_DIR`), checks its sha256, and links it
     statically. The app needs `NSCameraUsageDescription`.
   - **Web:** see [Web](#web).

   Not supported on iOS and Android: an app that also has `onnxruntime-react-native`, which brings a second copy
   of ONNX Runtime.

ONNX Runtime's telemetry is off by default on both native platforms; see
[ONNX Runtime telemetry](#onnx-runtime-telemetry).

## Use it

### The scanner view

`DocumentScannerView` opens the back camera, draws the page's outline, tells the user what to fix,
and captures on its own when the page has been held steady. Every capture gives a `Page`: the
straightened page and the whole photo as JPEG files, and the page's corners in the photo. It
needs camera permission (VisionCamera's `useCameraPermission`).

```tsx
import { useAssets } from 'expo-asset'
import { DocumentScannerView, type Page } from '@sivefunc/react-native-scanner'
import { webFiles } from '@sivefunc/react-native-scanner/expo' // undefined on iOS and Android
import manifest from '@sivefunc/react-native-scanner/models/docaligner-fastvit-t8'

const MODEL = require('./assets/models/docaligner-fastvit-t8.onnx')

export function Scan({ onPage }: { onPage: (page: Page) => void }) {
  const [assets] = useAssets(MODEL)
  return (
    <DocumentScannerView
      style={{ flex: 1 }}
      manifest={manifest}
      modelPath={assets?.[0]?.localUri}
      web={webFiles}
      onCapture={onPage}
      onError={(e) => console.warn(e.message)}
    />
  )
}
```

`modelPath` is the model's file: a path or a `file://` URI, as expo-asset gives it, and a URL on the web. While it is
still undefined the camera is shown and the detector waits.

Its `ref` (`DocumentScannerViewRef`) has `capture()` for a capture button, `rearm()` and
`setTorch(on)`. After a page is taken, automatically or with `capture()`, auto-capture is paused
(`state.autoCapture.state` is `'paused'`) so a page left in view is not taken twice: call
`rearm()` when the user is ready for the next page, or set `autoCapture.rearmAfterMs` to re-arm by
itself that long after each capture. An automatic capture that fails is reported through `onError`
and re-arms by itself. `capture()` works while paused. Without the view, `useDocumentScanner`
returns `pause()` for a page the app takes itself, and `reset()` to re-arm.

| Prop                                  | Default                                                                              | What it does                                                                                                                                                                                                                   |
| ------------------------------------- | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `manifest`, `modelPath`               | required for the model                                                               | The model's `manifest.json` and the path of its `.onnx` file (on the web, its URL)                                                                                                                                             |
| `provider`                            | `'model'`                                                                            | `'apple-vision'`: Apple Vision instead of the model, iOS only; see [Apple Vision](#apple-vision-ios-opt-in)                                                                                                                    |
| `coreML`                              | `false`                                                                              | iOS only: runs the model with CoreML instead of on the CPU; see [CoreML](#coreml-ios-opt-in)                                                                                                                                   |
| `threads`                             | `2`, on the web `1`                                                                  | Threads the model runs on; for more than one on the web see [below](#threads-on-the-web)                                                                                                                                       |
| `source`                              | `'camera'`                                                                           | `{ replay: images }`: still images instead of the camera, no permission (simulator, tests, demos); headless: `useReplaySource`                                                                                                 |
| `autoCapture`                         | `{ enabled: true, sensitivity: 0.7 }`                                                | Sensitivity 0..1: the page must be held 2000 ms at 0, 600 ms at 1; `rearmAfterMs`: see above                                                                                                                                   |
| `quality`                             | `'balanced'`                                                                         | `'strict'`, `'permissive'`, or your own limits (`QualityThresholds`); a page is also blurred next to its sharpest view (`minSharpnessShare`)                                                                                   |
| `refocus`                             | `true`                                                                               | When the camera is asked to focus: `true` before a page is captured (Android: while it is held still; web: as the camera opens, Chrome only) and when it stays blurred; `'blurred'` only then, as `true` on iOS; `false` never |
| `filter`                              | `'color'`                                                                            | The look of the page: `'color'`, `'gray'`, `'bw'`                                                                                                                                                                              |
| `capture`                             | `{ redetect: 'around-live', margin: 0.2, photoSize: 'document', webSource: 'auto' }` | How a capture finds the page on the photo; see below                                                                                                                                                                           |
| `overlay`, `renderOverlay`            | the built-in overlay                                                                 | Colors and guidance texts of the built-in overlay, or a function that draws your own                                                                                                                                           |
| `onDetection`, `onCapture`, `onError` |                                                                                      | Every scanner state; every auto-captured page; model, camera, torch and capture errors                                                                                                                                         |
| `isActive`                            | `true`                                                                               | `false` stops the camera, for example while the app shows a page                                                                                                                                                               |
| `web`                                 |                                                                                      | Web only, required there: the WebAssembly files' URLs                                                                                                                                                                          |

The library has no texts of its own: `overlay.guidance` maps each guidance (`'partial'`,
`'too-dark'`, `'hold-still'`, ...) to the app's words, as `apps/example/src/ScannerScreen.tsx`
does.

### Capture settings

A capture takes a photo, finds the page on it again, straightens it and saves both images. The
`capture` prop (`CaptureSettings`) sets how:

| Field       | Values                                                     | Default         |
| ----------- | ---------------------------------------------------------- | --------------- |
| `redetect`  | `'around-live'`, `'whole-photo'`, `'off'`                  | `'around-live'` |
| `margin`    | fraction of the live quad's box added on each side         | 0.2             |
| `photoSize` | `'document'` (about 5 MP), `'max'`, or `{ width, height }` | `'document'`    |
| `webSource` | on the web, `'auto'`, `'photo'` or `'video'`; see below    | `'auto'`        |

- `'around-live'` runs the model on the live quad's bounding box plus the margin, cut from the
  photo. The model's input is 256x256: on a 12.5 MP photo from a budget phone the whole photo,
  shrunk to it, gave a confidence of 0.17 (and nothing at all from a 768x1024 copy), the box
  around the live quad 0.84.
- If that finds nothing it tries the whole photo, then keeps the live quad mapped onto the photo,
  and with no live quad takes the whole photo as the page. `Page.quadSource` says which one gave
  the corners.
- `'whole-photo'` searches only the whole photo; `'off'` skips the search and uses the live quad.
- On the web a capture keeps a video frame or a photo, as `webSource` says ([The photo on the
  web](#the-photo-on-the-web)).

### A fallback model (optional)

A detector can hold a second model that runs when the main one finds nothing. It is off unless the
app sets it, and no model is a built-in fallback:

```tsx
// Stable across renders: a new object reloads both models.
const fallback = useMemo(
  () => ({ manifest: FALLBACK_MANIFEST, modelPath: fallbackPath, afterMisses: 5 }),
  [fallbackPath],
)
return <DocumentScannerView manifest={manifest} modelPath={modelPath} fallback={fallback} />
```

The same `fallback` goes in the options of `useDocumentDetector` and `loadDetector` (type
`FallbackModel`).

- **Camera frames.** After `afterMisses` frames in a row (default 5) on which the main model finds
  nothing, the fallback runs on the same frame. If it finds the page, it keeps the next frames; the
  main model gets one frame back every `afterMisses + 1`, and all of them again as soon as it finds
  the page. When the fallback loses the page, the main model takes over.
- **Still images** (`detectImage`, so also the capture's search on the photo and replay sources):
  the fallback runs when the main model finds nothing.
- **Which model answered:** `FrameResult.fallback` is true for the fallback's results, and a page
  it found gets its `detectorId`. iOS, Android and the web follow the same rule (one state machine,
  `src/logic/fallback.ts` and `cpp/FallbackPolicy.hpp`, tested on the same cases).

What it costs:

- **Memory:** both models are loaded when the detector is configured, as two ONNX Runtime sessions,
  so the app holds the second model's weights and tensors for as long as the detector lives (the
  model files are 4.8 MB to 13 MB, except `docaligner-fastvit-sa24` at 83 MB). Not measured on a
  device with two models yet.
- **Time:** with no page in view the fallback runs, after the main model, on one frame in
  `afterMisses`, which then runs both models. While the fallback holds the page, one frame
  in `afterMisses + 1` runs both models. A still image where the main model finds nothing runs both.
  `timings` adds up both models' steps when both ran.

### CoreML (iOS, opt-in)

`<DocumentScannerView coreML />`, or `coreML: true` in the options of `useDocumentDetector` and
`loadDetector`, runs the model with Apple's CoreML, on the GPU when CoreML picks it, instead of on the CPU. It is
the same model and gives the same corners. **It has not been measured on an iPhone**, so it is off by
default. On a Mac (M1 Pro, one frame every 100 ms, `tools/benchmark/results/native-mac.json`):

| Default model    | Inference p50 | CPU time per frame | Peak memory | Load   |
| ---------------- | ------------- | ------------------ | ----------- | ------ |
| CPU (by default) | 31.0 ms       | 73.5 ms            | 82 MB       | 34 ms  |
| CoreML           | 11.3 ms       | 7.1 ms             | 128 MB      | 444 ms |

- Use it with the default model. The other packages gain nothing: the two LCNets were slower with
  CoreML than on the CPU, and CoreML refuses `makeacopy-docquad`.
- A model CoreML refuses runs on the CPU, with a line in the device's log. The detector's
  `usesCoreML` says which one it was.
- The fallback model always runs on the CPU. Android and the web ignore the option.
- The example app's Self-test tab runs both ways on iOS and shows both timings.

### Apple Vision (iOS, opt-in)

On iOS the detector can be Apple's `VNDetectDocumentSegmentationRequest` instead of the model:
`<DocumentScannerView provider="apple-vision" />`, or `useAppleVisionDetector()` for the headless
hook (pass its `detector` to `useDocumentScanner`). It needs no bundled model; `manifest` and
`modelPath` are ignored. It is never the default, because its results differ from the model's, so
a page does not scan the same on iOS as on Android and the web. It throws on Android and the web.

What differs in its results: `confidence` is Vision's single score for the page (`peaks` repeats
it), a page counts as found from `minConfidence` (default 0.8, `DEFAULT_MIN_CONFIDENCE`, a value of
ours, measured on macOS: Apple documents no threshold). Like the built-in model, Vision names
corners by their place in the image, so a page upside down in the image comes out upside down. Metrics, photometrics, the warp and
capture are the same code as the model's. Pages get the `detectorId` `'apple-vision'`.

The iOS simulator cannot show it working: there Vision's document request runs on the CPU only and
answers the same outline (a band at the bottom of the image) for every image. Its code is checked
on macOS instead, with the real Vision framework (`bun run native:test` on a Mac): still images,
crops, and camera frames in each of the four orientations.

### Headless: your own camera and UI

`useDocumentDetector` loads the model and gives a VisionCamera frame output; `useDocumentScanner`
turns its results into the scanner state (quad, guidance, stability, auto-capture). Draw it as you
like; `capturePage` makes a page from a photo output.

```tsx
import { useState } from 'react'
import { Button, StyleSheet, Text, View } from 'react-native'
import { Camera, usePhotoOutput } from 'react-native-vision-camera'
import {
  capturePage,
  type Page,
  photoResolution,
  useDocumentDetector,
  useDocumentScanner,
} from '@sivefunc/react-native-scanner'
import manifest from '@sivefunc/react-native-scanner/models/docaligner-fastvit-t8'

export function MyScanner({ modelPath, onPage }: { modelPath: string; onPage: (p: Page) => void }) {
  const { detector, frameOutput, result, error } = useDocumentDetector({
    manifest,
    modelPath,
  })
  const photoOutput = usePhotoOutput({ targetResolution: photoResolution('document') })
  const [view, setView] = useState({ width: 0, height: 0 })
  const { state, reset } = useDocumentScanner(detector, {
    view: { ...view, mode: 'cover' }, // for state.viewQuad, in this view's pixels
    // Returns the capture's promise: auto-capture stays `capturing` until it settles, then
    // `paused` until `reset()` (the next page), unless `autoCapture.rearmAfterMs` is set. A
    // rejection (the capture failed) re-arms it instead, so the page is tried again.
    onCapture: () => {
      const live = state.quad && result ? { quad: state.quad, frame: result.frame } : null
      const detectorId = `${manifest.id}@${manifest.version}`
      return capturePage(photoOutput, detector, { filter: 'color', detectorId, live }).then(
        onPage,
        (e: Error) => {
          console.warn(e.message)
          throw e
        },
      )
    },
  })
  return (
    <View style={{ flex: 1 }} onLayout={(e) => setView(e.nativeEvent.layout)}>
      <Camera
        style={StyleSheet.absoluteFill}
        device="back"
        isActive
        outputs={[frameOutput, photoOutput]}
        orientationSource="interface"
        resizeMode="cover"
      />
      <Text>{error ?? state.guidance}</Text>
      {state.autoCapture.state === 'paused' && <Button title="Next page" onPress={reset} />}
    </View>
  )
}
```

- The camera must use `orientationSource="interface"`, so frames are upright relative to the
  screen.
- Both hooks re-render the component that calls them at every detection, about five times a second on a
  budget phone. Keep them in a small component of their own, apart from what is expensive to draw. In an app
  with a Skia overlay on the same screen, every detection drew it again and the graphics memory of a Galaxy
  A07 grew by about 6 MB a second, to over 400 MB; with the hooks apart it stayed at 25 MB.
- When the preview stream's aspect differs from the frames' (the frames are 4:3), pass its size
  as `view.preview`, or `viewQuad` is offset; `DocumentScannerView` reads it from its own preview
  output.
- Corners are normalized 0..1 in the upright frame, ordered top-left, top-right, bottom-right,
  bottom-left.
- `state.guidance` (type `Guidance`) is the one thing to tell the user. To change one limit of the checks and
  keep the rest: `quality: { ...QUALITY_PRESETS.balanced, maxCoverage: 0.8 }`.
- `useRefocus(state, focusAt)` asks your camera to focus when a page held still stays blurred, as the view
  does.

On the web the same two hooks run on your own `<video>`. Import them from `@sivefunc/react-native-scanner/web`, which
is the same code with the web's types, and only in web files:

```tsx
import { useCallback, useState } from 'react'
import { webFiles } from '@sivefunc/react-native-scanner/expo'
import {
  focusAgain,
  useDocumentDetector,
  useDocumentScanner,
  useRefocus,
} from '@sivefunc/react-native-scanner/web'
import manifest from '@sivefunc/react-native-scanner/models/docaligner-fastvit-t8'

export function MyWebScanner({ modelPath, stream }: { modelPath: string; stream: MediaStream }) {
  const { detector, frameOutput, error } = useDocumentDetector({
    manifest,
    modelPath,
    web: webFiles,
  })
  const [view, setView] = useState({ width: 0, height: 0 })
  const { state } = useDocumentScanner(detector, { view: { ...view, mode: 'cover' } })
  const [track] = stream.getVideoTracks()
  useRefocus(state, async () => (track ? focusAgain(track) : false))
  const video = useCallback(
    (v: HTMLVideoElement | null) => {
      if (!v) return
      v.srcObject = stream
      setView({ width: v.clientWidth, height: v.clientHeight })
      return frameOutput(v) // React calls what it returns when the video goes away
    },
    [stream, frameOutput],
  )
  return (
    <div>
      <video ref={video} autoPlay muted playsInline style={{ width: '100%', objectFit: 'cover' }} />
      {error ?? state.guidance}
    </div>
  )
}
```

### Still images

```ts
import { Images } from 'react-native-nitro-image'
import { loadDetector } from '@sivefunc/react-native-scanner'
import manifest from '@sivefunc/react-native-scanner/models/docaligner-fastvit-t8'

export async function findPage(modelPath: string, photoPath: string) {
  const detector = await loadDetector(manifest, modelPath)
  try {
    const image = await Images.loadFromFileAsync(photoPath)
    const result = await detector.detectImage(image)
    if (!result.found || !result.quad) return null
    const page = await detector.warpImage(image, result.quad, 'color') // RGBA pixels
    return { quad: result.quad, confidence: result.confidence, page }
  } finally {
    detector.release()
  }
}
```

`detectImage` never rejects for a missing page: `found` is false and `quad` null. `warpImage`
returns `{ buffer, width, height, timings }`; `pageFromImage` does the whole capture (search, warp, JPEG
files) for an image that did not come from the camera.

### When something fails

Add one listener when the app starts, and send what it gets to your logs or your error tracking. The library itself
sends nothing anywhere:

```ts
import { addDiagnosticsListener } from '@sivefunc/react-native-scanner'

addDiagnosticsListener((event) => {
  if ('code' in event)
    reportError(event.code, event) // load-failed, detection-failed, capture-failed, camera-failed
  else if (event.type === 'load-finished' || event.type === 'scan-ended') track(event.type, event)
})
```

| Event                                       | What it tells                                                                                                                                                                                                         |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `load-started`, `load-finished`             | The model, how long it took and what it runs on: CoreML, WebGPU or the CPU, and why not the faster one when that was tried. On the web also the GPU, the build of ONNX Runtime and every file, with its network bytes |
| `load-failed`                               | The code and the text                                                                                                                                                                                                 |
| `first-result`                              | The first camera frame looked at, with the time of each step: without it, no frame reaches the detector                                                                                                               |
| `detection-failed`, `detection-recovered`   | Frames that cannot be looked at: once for each error, not for each frame, and how many it was                                                                                                                         |
| `scan-ended`                                | A scanner was closed: for how long it was open, when the first page was seen and was ready, how long the user was told each thing, the countdowns that were lost, the captures and the speed                          |
| `capture-finished`, `capture-failed`        | The size of the photo, what found the page and the time of each step; or the step that failed                                                                                                                         |
| `camera-failed`, `refocus`, `photo-skipped` | The camera of `DocumentScannerView`, its autofocus, and captures on the web that kept the video frame                                                                                                                 |

Events have no image, no corner and nothing of what the page says. A failure has a `code` that stays the same between
versions (`ScannerErrorCode`), for example `model-missing`, `model-open`, `download-refused`, `worker-failed`,
`capture-photo` or `camera-denied`. The errors the library throws and hands to `onError` are `ScannerError`s with the
same code, and `useDocumentDetector` returns it as `errorCode`. One exception: for a manifest that is not valid,
`loadDetector` throws a `ManifestError`, which has the `field` and no code; the event and `errorCode` say
`manifest-invalid`.

### Where the time goes

Every result says how long each of its steps took, in milliseconds, on every platform:

- `FrameResult.timings` (`DetectionTimings`): getting the pixels, preprocess, the model, decode, the
  quality measurements, and the whole from start to result. What the total has over the steps is
  waiting. `startMs` is on the clock of `performance.now()`, so a listener can also tell how long the
  result took to reach JavaScript.
- `Page.timings` (`CaptureTimings`): the photo, decoding it, finding the page on it, straightening it
  and saving both files. The whole photo is saved while the page is straightened, so these add up to
  more than `totalMs`.
- `WarpedImage.timings` (`WarpTimings`): reading the image, the warp and the filter.

Measured on a budget phone, step by step, also inside the model:
[tools/benchmark/README.md](tools/benchmark/README.md), "Where the time goes".

## Web

The API is the one of iOS and Android, with these differences:

- `modelPath` is the model's URL, and the detector needs the URLs of its files, passed as `web`
  (`DetectorOptions`, `useDocumentDetector`, and the `web` prop of `DocumentScannerView`). In an Expo app they
  come ready, with `wasm`, `onnx` and `txt` in `resolver.assetExts` of `metro.config.js`:

  ```ts
  import { webFiles } from '@sivefunc/react-native-scanner/expo' // undefined on iOS and Android
  ```

  Elsewhere, serve the seven files of `WebFiles` and pass their URLs: `wasm/core.wasm` and three
  `wasm/worker*.js.txt` of this package, and three builds of ONNX Runtime from `onnxruntime-web`, listed
  [below](#the-first-download-and-offline).

- The worker's script is a prebuilt file, one for each build of ONNX Runtime. The detector downloads the one
  it needs, so none of it is in the app's bundle, and starts it from a `blob:` URL. A Content Security Policy
  must allow `worker-src blob:`.
- ONNX Runtime Web uses WebGPU when the browser has it, else WebAssembly, on one thread by default
  (below). The detector picks the smallest build that uses what the browser has, and the browser downloads
  only that one.
- `useDocumentDetector` returns `frameOutput` as a ref for a `<video>` that plays a camera stream;
  `DocumentScannerView` opens the camera itself (`getUserMedia`). The camera needs HTTPS or
  localhost.
- `detectImage` and replay sources take an `ImageBitmap` or an `<img>`. Captured pages are JPEG
  object URLs (`blob:`).

### The first download, and offline

The files are downloaded on first use, and the browser keeps them:

| File                                                              | For browsers                                              | Size    | Compressed (gzip / zstd -3 / Brotli 11) |
| ----------------------------------------------------------------- | --------------------------------------------------------- | ------- | --------------------------------------- |
| `ortWasmJspi`: `onnxruntime-web/ort-wasm-simd-threaded.jspi.wasm` | with WebGPU and JSPI (Chrome 137, Firefox 153, Safari 27) | 17.9 MB | 4.5 / 4.0 / 2.8 MB                      |
| or `ortWasm`: `onnxruntime-web/ort-wasm-simd-threaded.jsep.wasm`  | with WebGPU, older                                        | 29.5 MB | 7.0 / 5.9 / 4.1 MB                      |
| or `ortWasmCpu`: `onnxruntime-web/ort-wasm-simd-threaded.wasm`    | without WebGPU                                            | 14.8 MB | 3.9 / 3.4 / 2.4 MB                      |
| The default model                                                 | all                                                       | 6.7 MB  | 6.2 / 6.2 / 5.9 MB                      |
| The worker's script that goes with the build, and `core.wasm`     | all                                                       | 0.5 MB  | 0.1 MB                                  |

JSPI is JavaScript Promise Integration: WebAssembly waits for the GPU by itself. Without it, ONNX Runtime
needs a larger build to do so. On a budget phone the `ortWasmJspi` build was ready in two thirds of the time and
Chrome took less than half the memory ([measurements](https://github.com/sivefunc/rn-scanner/pull/58)).

What the server sends decides how long that takes, and how the next visit goes:

- **Compress the `.wasm` files.** Servers differ: Caddy does it by default once `encode` is on, nginx only
  compresses the types listed in `gzip_types`. Chrome also keeps no file larger than an eighth of its
  cache, which shrinks with the free space: by its source code, 29.5 MB is too much with less than about
  1.2 GB free, and would be downloaded at every visit.
- **Send them as `application/wasm`, without `Cache-Control: no-store`.** Chrome then also keeps the
  compiled code, and the next visit loads the detector in about half the time
  ([measured on a budget phone](https://github.com/sivefunc/rn-scanner/pull/45)).
- **Give each version of a file its own URL**, as Metro does in a production build, with
  `Cache-Control: public, max-age=31536000, immutable`.

To have them before the camera opens, call `preloadDetector` on the screen before it:

```ts
import { webFiles } from '@sivefunc/react-native-scanner/expo'
import { preloadDetector } from '@sivefunc/react-native-scanner/web'

preloadDetector({ modelPath, web: webFiles }).catch(() => {}) // the camera asks again for what is missing
```

It only downloads: no worker starts, and its requests have a low priority.

Without a connection the detector takes the copies the browser keeps, however old, so an app whose page
opens offline has its scanner too, after one visit with the scanner open. CI checks the
detector's part in Chromium 92, Chrome and Firefox: the page is served, and the server of the model and the
WebAssembly files is stopped.

The browser drops those copies when its cache fills up with other sites. An app with a service worker can
keep them longer: answer the requests for these files from Cache Storage, and delete them there when
their URL changes. Chrome keeps the compiled code then too. The browser may still clear them when the
device runs out of space, unless it grants the app `navigator.storage.persist()`.

### The photo on the web

On iOS and Android a capture takes a photo. In the browser that is not always best: Chrome on Android
closes the video to take one, for about a second on a budget phone, while a frame of the video is there at
once. `capture.webSource` says which one a capture keeps:

| `webSource`        | What is kept                                                                                               |
| ------------------ | ---------------------------------------------------------------------------------------------------------- |
| `'auto'` (default) | The video frame on show when it is large enough, else a photo                                              |
| `'photo'`          | A photo (`takePhoto()`: Chrome, Samsung Internet, Safari since 18.4), unless the frame is as large already |
| `'video'`          | Always the video frame                                                                                     |

- Large enough is 1440x1920 for the default `photoSize`, and `photoSize` itself for another one: with
  `photoSize: 'max'` a capture is a photo. From 1440x1920 printed pages read nearly as well as from the
  photo, and a capture took a budget phone less than half the time
  ([measurements](https://github.com/sivefunc/rn-scanner/pull/52)).
- `DocumentScannerView` asks the camera for the video that goes with the choice: 1920x1440 when a frame
  will be kept, 1280x960 when a photo will. With `'video'` and a `photoSize` in pixels, that size. In a
  test that kept frames of 2560x1920 one after another, the browser of a budget phone closed the page.
- In Safari `DocumentScannerView` asks for 1280x960 with `'auto'`, so a capture is a photo: Safari adds it to
  the camera that is running. Not tried on an iPhone.
- The live search looks at frames shrunk to 1280 pixels, so a larger video does not slow it down.
- Without a photo (a browser that takes none, such as Firefox; a camera that gives none in 10 seconds, or one
  no larger than the frame; the console says so) the frame is kept.
- With your own `<video>`, `capturePage` follows the same rules with the frames you asked for, in Safari
  too: from a frame of 1440x1920 it takes a photo only with `webSource: 'photo'`.

### Threads on the web

On iOS and Android the model runs on two threads; in the browser, on one, unless the app sets
`threads`. More threads change nothing where the browser has WebGPU, which goes first. Without it,
measure on the phones you care about: on a budget phone with two fast cores and six slow ones a photo took
either half the time or three times as long, when Chrome put one of the two threads on a slow core
([measurements](https://github.com/sivefunc/rn-scanner/pull/44)).

The browser allows it only on a cross-origin isolated page, one whose server sends these two headers
with the HTML:

```
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: credentialless
```

Without them, or in a browser that does not know them, the model runs on one thread whatever `threads`
says, with the same corners. `crossOriginIsolated` in the browser's console says which. They change
how the page treats other sites, so try the whole app with them:

- With `credentialless`, images and scripts of other sites load, but are asked for without cookies.
  Chrome 96 and Firefox 119 (desktop) know it; Safari and Firefox for Android do not, and stay on one
  thread.
- With `require-corp` instead, Safari 16.4, Firefox for Android and Chrome from 87 also use the
  threads, but every image, script or font of another site is blocked unless that site allows it
  (CORS or `Cross-Origin-Resource-Policy`).
- With either, an `<iframe>` of another site is blocked unless that site sends the headers too, and a
  window the page opens on another site (a login popup, for example) has no `window.opener`.

## Models

The library has the manifest of each model: its link, sha256 and license, and what it takes and gives.
`npx @sivefunc/react-native-scanner model <name>` downloads the file into the app (`--to <folder>`, default
`assets/models`), and `import manifest from '@sivefunc/react-native-scanner/models/<name>'` is its manifest. The detector
takes any of them, also one of your own with a manifest like these, and every one runs the same way on iOS, Android and
the web. [docs/PROVIDERS.md](docs/PROVIDERS.md) compares them: accuracy on 1,000 public pictures (`bun run bench`), on
SmartDoc 2015 and synthetic scenes (also with large pages and pages cut by the frame), speed and memory on a budget
Android phone, licenses and training data. It is generated from `tools/benchmark/results/` (see
`tools/benchmark/README.md`).

| Model                                                                | Output    | Role                           |
| -------------------------------------------------------------------- | --------- | ------------------------------ |
| [`docaligner-fastvit-t8`](packages/models/docaligner-fastvit-t8)     | `heatmap` | Default                        |
| [`docaligner-lcnet100`](packages/models/docaligner-lcnet100)         | `heatmap` | Optional                       |
| [`docaligner-fastvit-sa24`](packages/models/docaligner-fastvit-sa24) | `heatmap` | Optional; still images (heavy) |
| [`docaligner-lcnet050`](packages/models/docaligner-lcnet050)         | `coords`  | Optional                       |
| [`makeacopy-docquad`](packages/models/makeacopy-docquad)             | `heatmap` | Optional                       |

FastViT-T8 is the default: it finds the page in the one real photo of the tests
(`packages/react-native-scanner/fixtures/notebook-on-desk.jpg`, an open notebook) and LCNet-100 does not;
and on the budget Android phone of `tools/benchmark/results/device/`, LCNet-100's inference is
slower (median 120 ms against 106 ms) and the app's memory (PSS) larger. On the synthetic set
LCNet-100 finds more pages (934 of 1000 against 851), and on SmartDoc 2015 the two are level.

## How detection works

```
image ─▶ C++ preprocess ─▶ model (ONNX Runtime) ─▶ C++ decode ─▶ 4 corners + confidence
          crop, resize,       4 heatmaps of           peak of each
          channel order       128x128 (DocAligner)    heatmap, mapped back
                                                       to the image
                                   ─▶ TypeScript: stabilizer ─▶ quality ─▶ guidance ─▶ auto-capture
```

The default model outputs heatmaps (output kind `heatmap`). The core also decodes models that
output the four corners as numbers with a presence score (`coords`, for example
`packages/models/docaligner-lcnet050`).

- Corners are normalized to the upright image (0..1), ordered top-left, top-right, bottom-right,
  bottom-left.
- Everything model-specific (input size, channel order, tensor names, threshold) is in the model's
  `manifest.json`. A model with a new output kind needs a new decoder; nothing else changes. To add
  a model, see [docs/ADDING-A-MODEL.md](docs/ADDING-A-MODEL.md).
- On a phone the camera's frame worklet only hands each frame to the native detector, which copies
  it and returns; the model runs in a native worker thread, and only the result reaches JavaScript.
  Frames that arrive while the worker is busy are dropped.
- On the web a Web Worker holds the same core (WebAssembly) and ONNX Runtime Web (WebGPU when the
  browser has it, else WebAssembly). Each new video frame (`requestVideoFrameCallback`) is
  transferred to it as a `VideoFrame` while it is idle; the result comes back to the same
  TypeScript decision layer. The core reads the camera's own YCbCr planes, as on iOS and Android, when the
  browser gives them upright, unscaled and in BT.601 colors (I420 or NV12); any other frame, or one whose
  planes cannot be read, is drawn on a canvas and read as RGBA.
- ONNX Runtime's official builds for Android and iOS contain a telemetry client. react-native-scanner turns
  it off unless the app opts in when it builds; see [ONNX Runtime telemetry](#onnx-runtime-telemetry).

## ONNX Runtime telemetry

ONNX Runtime 1.31.1 for Android (the `onnxruntime-android` AAR) and iOS (the xcframework in the
`Microsoft.ML.OnnxRuntime` NuGet package) contains Microsoft's 1DS telemetry client, on by default.
On the iOS simulator, creating ONNX Runtime's environment uploaded a `ProcessInfo` event to
`https://mobile.events.data.microsoft.com/OneCollector/1.0` about 16 seconds after the app started:
device model, CPU, OS version, app name, an installation id and ONNX Runtime's version. It also
created a database under the app's `Library/Application Support/Microsoft/DeveloperTools/`. The
Android AAR also declares a component that starts with the app (`ai.onnxruntime.TelemetryInitializer`,
a content provider).

**By default react-native-scanner turns it off:** it sets the environment variable `ORT_DISABLE_TELEMETRY=1`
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

Then rebuild (Android) or run `pod install` again and rebuild (iOS). With the switch on, react-native-scanner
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

## The example app

`apps/example` is an Expo app with four tabs: **Self-test** (the detector on a test photo,
compared with the reference corners), **Live camera** (the raw detections and their timings),
**Scanner** (`DocumentScannerView`) and **Replay** (the scanner on still images, no camera; on iOS
a button switches it to Apple Vision). Its `android/` and `ios/` folders are generated by
`expo prebuild` and not in git.

First, from the repository root: `bun install`, then the files of the four models its model
switches offer (Metro bundles each one, so a missing file stops the bundle):

```sh
for m in docaligner-fastvit-t8 docaligner-lcnet050 docaligner-lcnet100 makeacopy-docquad; do
  bun run model:fetch packages/models/$m
done
```

| Platform                      | Run (from `apps/example`)                                                                                                                                               | Needs                                                                |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| Android (emulator or a phone) | `npx expo run:android` (`--device <name>` picks one)                                                                                                                    | Android SDK, Java 17 (as CI)                                         |
| iOS simulator                 | `bunx expo run:ios`, or `bunx expo prebuild --platform ios`, `pod install` in `ios/`, then build `ios/reactnativescannerexample.xcworkspace` with Xcode or `xcodebuild` | macOS, Xcode, CocoaPods; the first `pod install` downloads 160 MB    |
| Web                           | `bunx expo start --web`, then open the printed URL                                                                                                                      | `bun run wasm:build` and `bun run web:build` first (repository root) |

- The iOS simulator and the Android emulator without a camera: use the Self-test and Replay tabs.
- `bunx expo export --platform web` writes a static web build to `apps/example/dist`.
- The camera on the web needs HTTPS or localhost.

## Repository layout

```
packages/react-native-scanner/  the library package
  src/                   TypeScript: hooks, view, capture, detector wrappers
  src/logic/             decision layer
  src/web/               the WebAssembly core's wrapper, the web detector's pipeline and its worker
  cpp/                   the native module (Nitro HybridObjects, ONNX Runtime session, frame thread)
  cpp/core/              C++20 core, standard library only (tests use doctest)
    include/rnscanner/   public headers: types, preprocess, decode, geometry, luma, imageops
    wasm/                C ABI and the WebAssembly build
    tools/               parity fixture generator
  android/, ios/         platform builds (Gradle with CMake; podspec, Apple Vision runner)
  wasm/                  build output: core.{js,wasm} and the worker script (`*.d.ts` are committed)
  fixtures/              test photos (CC0) and their annotations
packages/models/*/       one package per model: manifest and license (the .onnx is a release asset)
tools/benchmark/         accuracy and speed benchmarks, `model:fetch` and `model:check`
apps/example/            Expo example app (iOS, Android, Web)
apps/site/               scanner.joan.engineer: Next.js and Fumadocs, exported to static files
  content/docs/          the guides (MDX). The API's pages are made from the types when it is built
tests/consumer/          an app that installs the packed library with npm, as users do
docs/ADDING-A-MODEL.md   how to add a model package
docs/superpowers/        design (specs/) and implementation plans (plans/)
```

## Development

Requirements: [Bun](https://bun.com) 1.5.0, CMake ≥ 3.21, Ninja, a C++20 compiler, and
[Emscripten](https://emscripten.org) 7.0.5 for the WebAssembly build.

```sh
bun install
bun run fmt:check && bun run lint && bun run check && bun run test   # what CI's js job runs
bun run providers:report --check                                      # docs/PROVIDERS.md matches the results (`test` checks it)
bun run bench                                                         # accuracy of every model on 1,000 public pictures
bun run cpp:test                                                      # C++ core, native
bun run native:test                                                   # native module's portable C++ (+ Apple Vision on macOS)
bun run wasm:build && bun run wasm:test                               # C++ core as WebAssembly
(cd packages/models/docaligner-fastvit-t8 && bun run fetch)          # model file, checked by sha256
bun test packages/react-native-scanner/src/e2e.test.ts                # photo → corners with the model
bun run model:check packages/models/docaligner-fastvit-t8             # a model package's checks
bun run web:build                                                     # the web detector's worker, one per build of ONNX Runtime
(cd packages/models/docaligner-lcnet100 && bun run fetch)             # the second model the next command uses
bun run web:check [--webgpu] <browser binary>...                      # that worker in real browsers, headless
bun run pack && bun run consumer                                      # the package for npm, installed in an app of its own
```

Contributions go through pull requests; read [AGENTS.md](AGENTS.md) first.

## License

[MIT](LICENSE). Model weights carry their own license, stated in each model package.
