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
Android emulator (example app in `apps/example`); it has not been checked on a phone yet.

| Part                                   | Where                                                                          | State                                                                                                |
| -------------------------------------- | ------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------- |
| C++ core: preprocess, decode, geometry | `cpp/core`                                                                     | Done. Host tests, sanitizers in CI                                                                   |
| C++ core: photometrics, warp, enhance  | `cpp/core`                                                                     | Done                                                                                                 |
| The same core as WebAssembly           | `cpp/core/wasm`, `packages/rn-scanner/src/web`                                 | Done. Same results as the native build (parity test)                                                 |
| Model manifest and DocAligner package  | `packages/rn-scanner/src/manifest.ts`, `packages/models/docaligner-fastvit-t8` | Done. End-to-end test on a real photo                                                                |
| Decision layer (TypeScript)            | `packages/rn-scanner/src/logic`                                                | Done: stabilizer, quality, guidance, auto-capture, coordinates                                       |
| Native module (Nitro, iOS/Android)     | `packages/rn-scanner/cpp`, `packages/rn-scanner/src`                           | Android: `detectImage(image)` and live frames (`useDocumentDetector`), on the emulator; iOS next     |
| Scanner hook (headless)                | `packages/rn-scanner/src/useDocumentScanner.ts`                                | `useDocumentScanner`: quad in view pixels, guidance, auto-capture. Tested; not yet on a device       |
| Scanner view and capture               | `packages/rn-scanner/src/DocumentScannerView.tsx`, `capture.ts`                | `<DocumentScannerView>`: camera, overlay, auto-capture, photo to straightened page. Android emulator |
| Replay source (no camera)              | `packages/rn-scanner/src/useReplaySource.ts`                                   | `useReplaySource`, `source={{ replay }}`: still images, same pipeline. Android emulator              |
| Web camera                             |                                                                                | Plan 2                                                                                               |
| Benchmark, providers list, release     |                                                                                | Plan 3                                                                                               |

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
- On Android the library turns ONNX Runtime's telemetry off and removes its startup component.
  ONNX Runtime's AAR still declares network permissions, which React Native apps have by default.

## Repository layout

```
cpp/core/            C++20 core, standard library only (tests use doctest)
  include/rnscanner/ public headers: types, preprocess, decode, geometry, photometrics, imageops
  wasm/              C ABI and the WebAssembly build
  tools/             parity fixture generator
packages/rn-scanner/ the library package (TypeScript)
  src/logic/         decision layer
  src/web/           typed wrapper over the WebAssembly core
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
```

Contributions go through pull requests; read [AGENTS.md](AGENTS.md) first.

## License

[MIT](LICENSE). Model weights carry their own license, stated in each model package.
