# Changelog

All notable changes to this project are listed here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses
[Semantic Versioning](https://semver.org/spec/v2.0.0.html). Versions before 1.0 may change the API
in a minor version.

The packages are not published to npm: install them from this repository at a release tag (README,
"Install").

## [0.1.0] - 2026-12-03

The first version. The library package is `rn-scanner` 0.1.0; the model packages keep their own
version (1.0.0) and download their `.onnx` file from this repository's model releases
(FastViT-SA24 from docsaid.org, its authors' site).

### Added

- **C++ core** (`cpp/core`, standard library only): preprocessing of camera frames into the
  model's input tensor, heatmap and point
  decoding into a quad, quad geometry, photometrics, perspective warp and enhance filters.
  Frames may be YUV 4:2:0 in any plane layout (Android `YUV_420_888`, Apple NV12, I420), RGBA or
  BGRA.
- **WebAssembly build** of the same core, with a parity test against the native build.
- **Model packages** with a manifest that pins license and sha256: DocAligner FastViT-T8 (the
  default), and the optional DocAligner LCNet-100, DocAligner PReg-LC050-XAtt, DocAligner
  FastViT-SA24 and MakeACopy DocQuad. Output kinds `heatmap` and `coords`.
- **Decision layer** (TypeScript): stabilizer, quality checks, user guidance, auto-capture and
  coordinate mapping, with three presets.
- **Native module** (Nitro) on Android and iOS, running ONNX Runtime 1.31.1: `detectImage`,
  `warpImage` and live camera frames through VisionCamera's frame output. ONNX Runtime's telemetry
  is off by default; a build-time switch turns it back on.
- **`useDocumentScanner`**, the headless hook, and **`<DocumentScannerView>`**, the ready-made view
  with camera, outline overlay, guidance, auto-capture and the straightened page.
- **Replay source**: still images through the same steps as the camera, for tests and demos.
- **Web**: the detector in a Web Worker (core in WebAssembly, ONNX Runtime Web) and a webcam view.
- **Apple Vision provider** (iOS, opt-in): `useAppleVisionDetector`, `provider="apple-vision"`.
- **Fallback model** (off by default): a second model runs after a number of frames without a page.
- **Benchmark** (`tools/benchmark`): SmartDoc 2015, a synthetic set, page sizes and cut pages;
  device runs over adb; calibration of the thresholds; the providers table in
  [docs/PROVIDERS.md](docs/PROVIDERS.md).
- **`model:check`** and the guide to add a model ([docs/ADDING-A-MODEL.md](docs/ADDING-A-MODEL.md)).
- **Example app** (Expo) with Scanner, Live camera, Replay and Self-test tabs.

### Known limits

- Not run on a real iPhone: live frames, photo capture and Apple Vision there are unchecked.
- The default model loses pages that fill more than about half of the frame (docs/PROVIDERS.md).
- Thresholds other than the calibrated ones come from the design, not from measurements.

[0.1.0]: https://github.com/sivefunc/rn-scanner/releases/tag/v0.1.0
