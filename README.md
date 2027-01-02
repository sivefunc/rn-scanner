<p align="center">
  <a href="https://scanner.joan.engineer"><img src="assets/banner.png" width="1280" alt="react-native-scanner: a document scanner for iPhone, Android and web. On the device, with a C++ core."></a>
</p>

<p align="center">
  <a href="https://github.com/sivefunc/react-native-scanner/actions/workflows/ci.yml"><img src="https://github.com/sivefunc/react-native-scanner/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI"></a>
  <a href="https://www.npmjs.com/package/@sivefunc/react-native-scanner"><img src="https://img.shields.io/npm/v/%40sivefunc%2Freact-native-scanner?logo=npm&amp;logoColor=white&amp;color=CB3837" alt="npm"></a>
  <img src="https://img.shields.io/badge/React_Native-New_Architecture-087EA4?logo=react&amp;logoColor=white" alt="React Native, New Architecture">
  <img src="https://img.shields.io/badge/iOS-000000?logo=apple&amp;logoColor=white" alt="iOS">
  <img src="https://img.shields.io/badge/Android-3DDC84?logo=android&amp;logoColor=white" alt="Android">
  <img src="https://img.shields.io/badge/web-WebAssembly-654FF0?logo=webassembly&amp;logoColor=white" alt="Web, with WebAssembly">
  <img src="https://img.shields.io/badge/core-C%2B%2B20-00599C?logo=cplusplus&amp;logoColor=white" alt="C++20 core">
  <img src="https://img.shields.io/badge/ONNX_Runtime-005CED?logo=onnx&amp;logoColor=white" alt="ONNX Runtime">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="MIT license"></a>
</p>

<p align="center">
  <a href="https://scanner.joan.engineer/docs">Documentation</a> ·
  <a href="https://scanner.joan.engineer/benchmarks">Benchmarks</a> ·
  <a href="CHANGELOG.md">Changelog</a> ·
  <a href="https://scanner.joan.engineer/llms.txt">llms.txt</a>
</p>

# react-native-scanner

An open-source document scanner for React Native. It finds the page in the camera, tells the person what to fix, waits
until it is sharp and still, takes the photo and gives it back straight. All of it happens on the device.

- **One core:** iPhone, Android and the web run the same C++ and the same model, so a page scans the same on the three.
- **Ready, or yours:** a scanner view with everything, two hooks for a screen you draw, and functions for photos that
  already exist.
- **Five models** to choose from, measured on 1,000 public pictures, or [bring your own](https://scanner.joan.engineer/docs/adding-a-model).
- **MIT license,** without a key or a server.

It is version 0.x: the API may still change.

## Install

```sh
npm install @sivefunc/react-native-scanner
npx @sivefunc/react-native-scanner model # the default model, into assets/models
```

It needs React Native's New Architecture, and an app with native code of its own: a development build in Expo, not Expo Go.
[Installation](https://scanner.joan.engineer/docs/installation) has the other packages it uses and what each platform needs.

## Use it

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

`page.croppedUri` is the straightened page. [Quick start](https://scanner.joan.engineer/docs/quick-start) goes step by step, and these are the
other ways in:

- [The scanner view](https://scanner.joan.engineer/docs/scanner-view): every prop, the words it says and when it captures.
- [Headless](https://scanner.joan.engineer/docs/headless): your camera and your screen, with two hooks.
- [Still images](https://scanner.joan.engineer/docs/still-images): a file goes in, a straight page comes out.
- [On the web](https://scanner.joan.engineer/docs/web): the same API, and the files it needs.
- [API](https://scanner.joan.engineer/docs/api/DocumentScannerView): every function and type.

## What it was checked on

| Platform                       | Checked on                                                                                                                                                                                                                                                                                        | Not checked yet                                                                                                   |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Android                        | Emulator (API 36, arm64). A budget Android phone: self-test equal to the reference, live outline on the page with the phone held upright, in landscape and flat over the page (5 to 6.6 detections a second), capture, 30 minutes of live camera without a crash, with a page in view and without | Other phones; that a page captured with the phone flat comes out the right way up                                 |
| iOS                            | Simulator: self-test equal to the reference, replay, capture                                                                                                                                                                                                                                      | A real iPhone: live camera frames, photo capture                                                                  |
| Web                            | Chromium: self-test equal to the reference (WebGPU), replay outline. CI: Chromium 92 (2021), Chrome and Firefox find the page of a photo, also with the server of the model and the WebAssembly files stopped                                                                                     | A webcam (Live camera and Scanner tabs)                                                                           |
| Apple Vision provider (opt-in) | macOS's Vision framework (`bun run native:test`): still images, crops, camera frames in each orientation                                                                                                                                                                                          | A real iPhone; the iOS simulator's Vision cannot be used ([why](https://scanner.joan.engineer/docs/apple-vision)) |

"Self-test equal to the reference": the example app's Self-test tab runs the detector on a test
photo and compares its corners with the ones the web pipeline gives on desktop (largest difference
6.0e-8 on Android, iOS and in Chromium).

## Contribute

[Inside the repository](https://scanner.joan.engineer/docs/repository) has the layout and the commands, [the example app](https://scanner.joan.engineer/docs/example-app)
runs the library from its sources, and [AGENTS.md](AGENTS.md) has the rules, for people and for agents.

## License

[MIT](LICENSE). Model weights carry their own license, stated in each model package.
