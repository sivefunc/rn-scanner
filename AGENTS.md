# Engineering rules

These apply to every change, human or agent. The design is in `docs/superpowers/specs/`; the
implementation plans are in `docs/superpowers/plans/`. Read the spec section you touch before
changing it.

## Rules

- **Less is more.** Smallest public API that covers the view and headless levels. No option
  without a real use. No dependency the code can do without; the C++ core has none beyond the
  standard library. Add a dependency only with a stated reason in the PR.
- **Good comments.** Every public symbol has a doc comment: what, units, coordinate space,
  threading. Hot-path code and platform quirks get a comment saying why, with a source (for
  example NV12 has two planes, Android row stride). No comments that restate the code.
- **No PII, ever.** No real ID cards, faces, names, addresses or photos of people in the repo,
  fixtures, screenshots or benchmark data. Test images come from public datasets (license and
  source listed in the fixtures README) or are synthetic.
- **Neutral, factual wording.** The repo is public: no people's names, internal project names or
  private paths, and no quoting of private conversations. Other software is described by facts
  (license, how to plug in, their published numbers labeled as theirs), never disparaged.
- **Hot path.** No heap allocation, no exceptions and no JS inside per-frame code
  (`preprocess`, `decode*`, `measureLuma`, the frame thread). Allocation happens once, outside.
- **Coordinates.** Quads are normalized to the upright image, ordered TL, TR, BR, BL, everywhere.
- **Parity.** iOS, Android and Web run the same C++ core and the same model by default; behavior
  must not differ by platform. Platform-only detectors (Apple Vision) are opt-in providers.
- **Proposals rest on evidence.** Before proposing how the detector should behave, check what the
  reference scanners do (FairScan, MakeACopy and others; cite the code file or doc), say which part
  is a new idea, back it with numbers from a committed script on real data, and make non-obvious
  behavior configurable.
- **Tests where a defect would be silent:** pixel math, coordinates, corner order, decoding, state
  machines, native-vs-wasm parity. No test ceremony beyond that.
- **Releases.** Semantic versioning, changelog, the Android 16 KB ELF check and a 30-minute soak
  on a budget Android device before 1.0. A release is published only when CI's `android` and `ios`
  jobs pass on its tag.

## How work lands

- `main` is protected: required checks `js`, `cpp`, `wasm`; no force pushes. CI also runs `vision`
  (macOS: the Apple Vision runner's tests) and `site` (its build), which are not required checks. Every change is a PR;
  commits follow Conventional Commits.
- CI's `android` and `ios` jobs (the example app built for each platform, 13 to 16 minutes each)
  run only on a release tag (`v*`) or by hand (Actions tab, "Run workflow"), not on pull requests.
  A PR that touches native code (`packages/react-native-scanner/cpp`, `android`, `ios`, the podspec) is built
  for Android and iOS locally before it merges.
- CodeRabbit reviews PRs, but on this repo's free tier only **about one review per hour**, and it
  must be **triggered by hand** (comment `@coderabbitai review`; under 10 stars there are no
  automatic reviews). Spend it on code, one PR at a time. For a stack of PRs, open one draft PR
  with the whole stack against `main`, have it reviewed once, fix on the stack, close the draft.
  PRs that only format or edit docs merge on green CI.
- A CodeRabbit review covers at most 100 files after path filters: split a bigger stack into
  review-only drafts of 100 files or fewer, triggered at least 65 minutes apart. Check every
  comment against the code before fixing it, and answer the wrong ones with evidence.
- Stacked PRs merge bottom-up with merge commits (not squash or rebase, which would duplicate the
  lower commits in the PRs above). Merged branches are deleted, so the next PR retargets to `main`.
- A release: bump the version in `packages/react-native-scanner/package.json` and
  `packages/react-native-scanner/cpp/core/include/rnscanner/version.hpp` (the same number), turn `CHANGELOG.md`'s
  Unreleased section into its own, run the 30-minute soak on a budget Android phone
  (`tools/benchmark/README.md`, "Device speed and memory") with the release's code (a release that changes only names or
  docs since the last run may skip it, and its changelog says so), merge, then tag
  `v<version>` on `main`. The tag runs every CI job; when all pass, `release` publishes to npm and creates
  the GitHub release. A candidate (`0.2.0-rc.1`) goes the same way without the soak, as npm's `next`, and
  its notes are the Unreleased section.
- npm takes the package only from that job (trusted publishing, set up with `npm trust github`): there is no token.
  A published version cannot be replaced: fix it with the next one. The models are not on npm: the package has their
  manifests, and `npx @sivefunc/react-native-scanner model` downloads a file from its link and checks it.
- `.coderabbit.yaml` holds the review rules per path; keep it in sync with this file.
- Docs move with the code: the last task of every plan, and any PR that adds a command, a package
  or a workflow rule, updates this file, the guides in `apps/site/content/docs` (`repository.mdx` has the layout and the
  commands) and, if it is about what works, `README.md`. Three pages of the site are files of the repository
  (`CHANGELOG.md`, `docs/ADDING-A-MODEL.md`, `docs/PROVIDERS.md`): edit the file.
- When a block of work is merged and pushed, delete `node_modules` and build output in that
  checkout (`build*/`, `tools/benchmark/pictures/`, the generated `apps/example/android` and `apps/example/ios`,
  `packages/react-native-scanner/ios/onnxruntime/`) before leaving it idle; reinstall when work resumes.
  First check that no commit exists only locally: `git log --all --not --remotes --oneline` in
  every clone and worktree. Never delete `.env` files or `.superpowers/`.

## Commands

Bun 1.5.0 runs everything it can. Before pushing, run the checks for what you changed; CI runs all of
them on the PR. Its `js`, `cpp` and `wasm` jobs run `fmt:check` and the rows below, except `bench`, `native.ts`,
`profile.ts`, `specs` and `providers:report`, whose check is one of the tests:

| Command                                              | What it does                                                                                                                                                                                                                                                                                                       |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `bun run fmt` / `fmt:check`                          | Format TS, JSON, YAML, Markdown (`bun fmt`; C++ uses `.clang-format`, CI checks with clang-format 18)                                                                                                                                                                                                              |
| `bun run lint`                                       | `bun lint`: its recommended rules plus those in `bunfig.toml`                                                                                                                                                                                                                                                      |
| `bun run check`                                      | Type check (`bun check`)                                                                                                                                                                                                                                                                                           |
| `bun run test`                                       | All TS tests; wasm and model tests skip if their files are missing                                                                                                                                                                                                                                                 |
| `bun run bench`                                      | The standard accuracy run of every fetched model on 1,000 public pictures (tools/benchmark/README.md)                                                                                                                                                                                                              |
| `bun run providers:report --check`                   | `docs/PROVIDERS.md` and its charts match the committed benchmark results (no flag: regenerates them)                                                                                                                                                                                                               |
| `bun run cpp:test`                                   | C++ core, native build + doctest                                                                                                                                                                                                                                                                                   |
| `bun run native:test`                                | Native module's platform-free C++, host build + doctest; on macOS also the Apple Vision runner                                                                                                                                                                                                                     |
| `bun run wasm:build` / `wasm:test`                   | Core with Emscripten 7.0.5 (same version as CI); C++ suite and wrapper tests on it                                                                                                                                                                                                                                 |
| `bun run web:build`                                  | The web detector's worker, a script per build of ONNX Runtime (`wasm/worker*.js.txt`); needs `wasm:build` first                                                                                                                                                                                                    |
| `bun run lib:build`                                  | Compiles `packages/react-native-scanner` for npm: `lib/`, the types of each platform, and `models/` with the manifest of every model. The repository itself runs on the sources, through `paths` in the tsconfig files                                                                                             |
| `bun run pack` / `consumer`                          | The package for npm in `dist/`, with its contents checked (`publint`, `attw` and `scripts/pack.ts`); then installed with npm in a copy of `tests/consumer`, with the model from `npx @sivefunc/react-native-scanner model`: strict type check and web build. Needs `wasm:build`                                    |
| `bun run web:check [--webgpu] <browser>...`          | The built worker in real browsers, headless; a second visit has the server of the model and WebAssembly files stopped (the page is still served). CI runs it on Chromium 92, Chrome and Firefox, and on Chrome with `--webgpu`. After a change to the worker or to ONNX Runtime, run both on a computer with a GPU |
| `bun run model:fetch <model package>`                | Download the model from the manifest's `url`, check its sha256 (`bun run fetch` in a package does it)                                                                                                                                                                                                              |
| `bun run model:check <model package>`                | Whether a model package is ready for a PR: manifest, sha256, shapes, smoke and empty-scene checks                                                                                                                                                                                                                  |
| `bun tools/benchmark/src/native.ts ...`              | macOS: model files on the native ONNX Runtime, CPU against CoreML (tools/benchmark/README.md)                                                                                                                                                                                                                      |
| `bun tools/benchmark/src/profile.ts ...`             | Android phone over adb: the model's time operator by operator (tools/benchmark/README.md)                                                                                                                                                                                                                          |
| `bun run specs` (in `packages/react-native-scanner`) | Regenerate Nitro's code in `nitrogen/generated` after a change to a `*.nitro.ts` spec                                                                                                                                                                                                                              |

### The site

`apps/site` (Next.js, Fumadocs) is exported to static files. In that folder: `bun run dev`, and `bun run build`, which
writes `out/` and fails on a link that goes nowhere. Both first make the API's pages from the library's types.

- Every exported function and type needs a doc comment: without one the site does not build.
- A push to `main` publishes it at scanner.joan.engineer: Cloudflare Workers Builds is connected to this repository, and
  the commit's check is `Workers Builds: react-native-scanner`. Never deploy by hand. `bun run deploy:check` builds the
  site and rehearses the deploy; `bunx wrangler dev` serves `out/` as Cloudflare does, with its addresses and headers.
- The connection's settings: root directory `apps/site`, build command `bun install --frozen-lockfile && bun run build`,
  deploy command `npx wrangler@4.177.0 deploy`, variables `SKIP_DEPENDENCY_INSTALL=1` and `BUN_VERSION=1.5.0`.
  GitHub's app "Cloudflare Workers and Pages" has to have access to this repository (the account's settings, Installed
  GitHub Apps): without it a build started by hand works, and a push starts none.
- A page is listed once in `src/lib/pages.ts`, which gives its entry in `sitemap.xml` and its social image; one that is not
  there stops the build.
- The figures show the library's real answers for the photos in `public/photos`. After a change of the default model, of
  the quality limits or of a photo, run `bun apps/site/scripts/answers.ts` (its header says what it needs).
- The benchmarks' pages read `tools/benchmark/results` when they are built. A new model also needs its name and color in
  `src/lib/benchmarks.ts`, and when to use it in `src/benchmarks/words.ts`; the build fails without them.
- The photos are listed with source and license in `public/photos/README.md`: CC0 or public domain, and never a person, a
  name or somebody's document.
- All pictures are drawn by one WebGL2 context (`src/photos/painter.ts`), because a browser allows few. A new picture uses
  `useScene`, not a context of its own. Only the home page's desk (`src/home/desk.ts`) has another, which it gives back. A
  browser can take a context away, as a phone's does in the background: both start again when that happens.
- The script that sets the theme is the first thing in the body. In a `<head>` written in the layout, React sometimes
  failed to take the page over and drew it again without the theme (error 418, React 19.3, only under load).
- Look at a change in Chrome, Firefox and Safari: Firefox rounds the width of each letter in a canvas, and the titles came
  out too wide only there.

### Example app and devices

| Platform      | Command (in `apps/example`, after `bun install` and the four models' fetch, the site's "The example app") |
| ------------- | --------------------------------------------------------------------------------------------------------- |
| Android       | `npx expo run:android` (`--device <name>` picks the emulator or phone)                                    |
| iOS simulator | `bunx expo run:ios`, or prebuild, `pod install` and `xcodebuild` (see the iOS gotcha below)               |
| Web           | `bunx expo start --web`, after `bun run wasm:build` and `bun run web:build` at the root                   |

- Builds for a device or an emulator are local (`expo run:*`, Gradle, Xcode), never a cloud build
  service such as EAS.
- One emulator or simulator at a time. Shut down what you started (by PID or udid), with the
  Metro and web servers you started.
- Emulator and simulator timings run on the host's CPU and change with its load and power mode:
  they are not device numbers. Speed claims come from a device.
- Speed and memory are quoted from the committed device results
  (`tools/benchmark/results/device/`) when they exist. A host number scaled to a device is an
  estimate: label it as one, and never use it in place of a device measurement.
- The iOS simulator and an emulator without a camera can only run the Self-test and Replay tabs.

Gotchas:

- `bun fmt` runs a package.json script named `fmt` if one exists; the scripts pass `--no-script`.
- Local build directories (`build/`, `build-wasm/`, `build-native/`) are git-ignored, but `bun fmt --check` with no
  path also scans them when they exist; check your own files or delete those directories.
- The parity reference tensors in `packages/react-native-scanner/src/web/fixtures/` come from the native build
  (`packages/react-native-scanner/cpp/core/tools/parity_fixture.cpp`); regenerate them only when preprocessing
  changes on purpose (see that folder's README).
- The web example and the browser load the worker from one of `wasm/worker*.js.txt`, the one with the
  build of ONNX Runtime the browser can use (one script cannot hold several: each of its threads would
  start them all): after changing anything under `packages/react-native-scanner/src/web/` that the worker imports, run `bun run web:build`
  again (Metro does not rebuild it).
- `apps/example/android` and `apps/example/ios` are generated by `expo prebuild` (git-ignored):
  never edit them by hand; settings go in `app.json` or a config plugin. After adding a native
  dependency run `bunx expo prebuild --clean`, which deletes and regenerates both folders.
- The web worker runs from a `blob:` URL, which is no base for relative URLs: the main thread
  resolves every URL against the page
  (`src/web/urls.ts`), and the worker fetches ONNX Runtime's `.wasm` itself, so ONNX Runtime never
  resolves a path of its own. A new file the worker fetches goes the same way. ONNX Runtime starts
  its threads from that same `blob:` URL, so the whole script also runs in every thread (a worker
  named `em-pthread`): nothing at the top level of `worker.ts` may touch `self.onmessage` there.
  ONNX Runtime has no way to take a compiled module, so `src/web/ortWasm.ts` answers its
  `WebAssembly.instantiate` with one; check it on a version bump (`web:check`, with and without
  `--webgpu`; `e2e.test.ts` starts the build Bun loads, not the browser's). The worker is prebuilt with Bun because
  Metro rejects ONNX Runtime Web's dynamic `import()`.
- `./gradlew :app:assembleRelease` does not bundle the JavaScript again when only
  `packages/react-native-scanner/src` changed (the task says UP-TO-DATE), and the APK keeps the old code:
  force it with `./gradlew :app:createBundleReleaseJsAndAssets --rerun :app:assembleRelease`.
- The ONNX Runtime build for JavaScript Promise Integration (`jspi`) never finishes two sessions created at
  once: the worker creates the model and the fallback one after the other (`src/web/worker.ts`).
- Firefox opens visited pages again in the background, for its thumbnails. A browser check that counts
  requests or reports must count only those of the visit it asked for (`scripts/check-browser.ts`).
- A limit in a test (a tolerance, a largest difference) is measured first, on the native build and on the
  WebAssembly one, with a short script. Two guessed ones failed only in CI.
- After an over-the-air update (expo-updates), expo-asset's `localUri` on iOS is a percent-encoded URI
  (`Application%20Support`). Removing `file://` is not enough, and neither a development build nor the
  version of the store shows it. The detector decodes it (`cpp/filePath.hpp`); an app that opens a file of
  its bundle by its path has to do so too, and to test it on an updated build.
- VisionCamera's `focusTo` starts no focus scan on Android unless `adaptiveness` is `'locked'`: with
  its default the call succeeds and the lens stays where it is (VisionCamera 5.2.5, CameraX 1.7).
- The static web export (`expo export --platform web`) has asset paths under
  `__node_modules/.bun/`; a static server that hides dot-directories answers 404 for ONNX
  Runtime's `.wasm`. `bunx expo serve` serves it.
- Apple Vision on the iOS simulator is not usable: its document request runs on the CPU only and
  returns the same band at the bottom of every image. Check Vision code on macOS with
  `bun run native:test` (real Vision: stills, crops, frames in four orientations). Vision is
  called only from `packages/react-native-scanner/ios/visionRunner.mm` (Objective-C++); the rest of that
  detector is C++ shared with the default one.
- Adding a model: follow [docs/ADDING-A-MODEL.md](docs/ADDING-A-MODEL.md); `model:check` must
  pass, and CI's `wasm` job runs it on every package in `packages/models/` except
  `docaligner-fastvit-sa24` (an 83 MB optional model; check it by hand when its manifest changes).
- CoreML (`coreML`, iOS, opt-in) is only fast when it takes a model whole: one operator it lacks
  splits the graph and brings back most of the cost. The default model's file is rewritten for that
  (`packages/models/docaligner-fastvit-t8/scripts/optimize/`). ONNX Runtime logs the number of
  parts (`number of partitions supported by CoreML`) when there is more than one.
- Model files (`*.onnx`) are never committed. A model package's `manifest.json` pins the file's
  sha256, and the library refuses a manifest without license or sha256.
- iOS build of the example: `cd apps/example && bunx expo prebuild --platform ios`, then
  `pod install` in `ios/` and `xcodebuild` (see CI's `ios` job). `pod install` reads
  `RnScanner.podspec`, which downloads ONNX Runtime from NuGet once into
  `~/Library/Caches/react-native-scanner` (or `$RNSCANNER_CACHE_DIR`) and extracts it into
  `packages/react-native-scanner/ios/onnxruntime/` (git-ignored).
- macOS file systems ignore case, and CocoaPods links the pod's headers under `RnScanner/`. A core
  header whose name matches one of the module's headers (for example the generated
  `Photometrics.hpp`) is shadowed by it on iOS: `<rnscanner/photometrics.hpp>` resolved to the Nitro
  struct, which is why that header is `rnscanner/luma.hpp`. Name new core headers apart from the
  Nitro spec's types.

## Dependencies to watch

- **ONNX Runtime 1.31.1 on every platform** (released 2026-10-26 on npm and Maven, 2026-10-28 on
  NuGet; the newest version all three registries have). Web: `onnxruntime-web` (npm). Android:
  `onnxruntime-android` (Maven Central). iOS: the `onnxruntime.xcframework` inside the official NuGet
  package `Microsoft.ML.OnnxRuntime`, because the `onnxruntime-c` pod downloads from
  `download.onnxruntime.ai`, which on 2026-11-29 failed TLS. Change the version on all three
  together: on 2026-12-22, 1.32.0 was on Maven and NuGet but npm's latest was still 1.31.1. The apps
  take their files from these registries, not from the `microsoft/onnxruntime` GitHub repository,
  which was unavailable for about four weeks in late 2026; only `tools/benchmark/native` uses its
  release archive. The apps use Microsoft's builds as published (maintainer decision, 2026-12-14): a
  CPU-only build of our own from that source is less than half the size on Android, but would have to
  be hosted, trusted by the library's users and rebuilt for every version.
  Both native builds contain Microsoft's 1DS telemetry client, which the library turns off by default
  (the site's guide "Telemetry and privacy"): `OrtSession` sets `ORT_DISABLE_TELEMETRY=1` before the first
  `Ort::Env` (`DisableTelemetryEvents` alone comes too late), and the library's Android manifest
  removes the AAR's telemetry provider. Keep the two build switches that turn it on
  (`RnScanner_enableOrtTelemetry`, `$RnScannerEnableOrtTelemetry`) with the same meaning and in step
  with that guide's table. Recheck all of this on a version bump, and the system libraries the iOS
  static library needs (podspec).
- **Expo decides the native versions.** React Native, React, `react-native-worklets`,
  `react-native-svg`, `react-native-web` and TypeScript stay at what the installed Expo SDK expects,
  even when npm has newer ones: `bunx expo install --check` in `apps/example` says which.
- Pin exact versions **and hashes**: `bun.lock` integrity (npm), a sha256 check of the AAR in
  `packages/react-native-scanner/android/build.gradle` (Maven; it runs in every app's build, while Gradle's
  `verification-metadata.xml` would belong to the app's root project; the runtime dependency is
  declared `strictly`, so another version in the app fails resolution instead of replacing the
  checked library), the sha256 of the .nupkg in
  `packages/react-native-scanner/ios/onnxruntime.rb` (NuGet), and the sha256 of doctest's archive in the two test
  `CMakeLists.txt`. A changed file fails the build instead of being used. Unpinned pods float silently.
  Binaries are never committed.

## Agent skills

Vendored in `.claude/skills` and `.agents/skills` (see `skills-lock.json`); do not edit them by
hand. Local agent working notes go in `.superpowers/`, which is git-ignored.
