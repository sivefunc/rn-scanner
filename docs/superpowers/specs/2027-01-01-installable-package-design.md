# 0.2.0: a package other apps can install

- **Date:** 2027-01-01
- **Status:** approved on 2027-01-01, with npm as the channel and a download ahead of time
- **Plan:** `docs/superpowers/plans/2027-01-01-plan-4-installable-package.md`
- **Extends:** `2026-11-28-document-scanner-library-design.md` (§7 layout, §11 release)

## 1. Why

The library works in this repository's example and nowhere else. An app that installs it today meets
four walls, each checked in the code on 2027-01-01:

1. **It does not compile.** The C++ core is in `cpp/core`, outside `packages/rn-scanner`. The Android
   CMake file, the podspec and five wrapper files climb out of the package to reach it, so an
   installed copy has no core.
2. **It is incomplete without a word.** The WebAssembly core and the worker scripts are build outputs,
   git-ignored. `npm pack` leaves out a listed file that does not exist and reports no error.
3. **Its types are wrong on the web.** TypeScript resolves the native files, so `frameOutput` is typed
   as a VisionCamera output and not as the `<video>` ref it is. The package ships TypeScript sources as
   its types, so an app also checks them with its own, often stricter, options.
4. **It charges every visitor.** The three worker scripts are strings in the app's bundle: 678,089 bytes,
   170 KB compressed (zstd -3), paid by people who never open a camera.

A web app with its own camera screen (its own `<video>`, shutter and guide) also lacks three pieces that
`DocumentScannerView` has: the refocus rule, the guidance names and the limits of a preset.

## 2. Goals and non-goals

**Goals**

- `npm install rn-scanner` and `npx rn-scanner model` give an app the scanner on iOS, Android and the web.
- CI installs what would be published in an app outside the repository, on every pull request.
- Every published version can be traced to the commit and the CI run that made it.
- On the web an app that never opens the camera downloads no worker script.
- A web app with its own camera screen reaches what the view does, through public names.

**Non-goals**

- Running next to `onnxruntime-react-native` in one native app. Two ONNX Runtimes in one binary stay
  unsupported (README, "Install").
- A rate cap and results without a React render, for native apps that keep their own camera: next version.
- A service worker. The browser's own cache keeps the files, and Chrome keeps their compiled code only
  from there.

## 3. Design

### 3.1 The core moves into the package

`cpp/core` becomes `packages/rn-scanner/cpp/core`, with its history. Considered: copying it when packing.
Rejected, because CMake, the podspec and the wrappers would then need two sets of paths, and the set that
users get would be the one no developer runs.

The five `ios/core/*.cpp` wrappers go away: they exist because a podspec cannot list files outside its
folder, and the files are now inside.

### 3.2 The worker scripts are files

`web:build` writes `wasm/worker.js.txt`, `wasm/worker-jspi.js.txt` and `wasm/worker-cpu.js.txt` instead of
three modules with a string. The detector downloads the one for the browser's build of ONNX Runtime, with
the same `download()` as the other files (so offline works the same way), and starts it from a `blob:` URL
as today.

`.txt`, because a bundler does not read it as code (Metro rejects ONNX Runtime's dynamic `import()`), and
because servers know it: it goes out as `text/plain`, which they compress. A server that answers a missing
file with its home page (status 200, `text/html`) gives an error that says so, not a syntax error.

`WebFiles` gets three members: `worker`, `workerJspi`, `workerCpu`. That makes seven URLs, so the package
also exports them ready for Expo:

```ts
import { webFiles } from 'rn-scanner/expo' // undefined on iOS and Android
```

An Expo app then needs one line in `metro.config.js` (`assetExts.push('onnx', 'wasm', 'txt')`).

### 3.3 What the package contains

Compiled JavaScript (`lib/`, one file per source file, the `.web` ones beside the others, with source maps)
and compiled types. Sources as `main` work in Metro and nowhere else, and an app's compiler checks a `.ts`
it imports with the app's own options, which `skipLibCheck` does not cover. `tsc` makes both: no build tool
is added.

The types are made twice: as iOS and Android resolve the files, and as the web does. `rn-scanner` has the
first and `rn-scanner/web` the second. The code behind both is the same, because the bundler picks the
`.web` files by platform.

`exports` in `package.json` lists what is public: `.`, `./web`, `./expo`, the files in `wasm/` and
`package.json`. This repository's own apps and tools keep reading the sources, through `paths` in the
tsconfig files, which TypeScript, Bun and Expo's Metro all follow.

### 3.4 For a web app with its own camera screen

| Name                                  | From             | What for                                                              |
| ------------------------------------- | ---------------- | --------------------------------------------------------------------- |
| `useRefocus(state, focusAt, options)` | `rn-scanner`     | The rule of the view: ask for focus when a still page stays blurred   |
| `focusAgain(track)`                   | `rn-scanner/web` | What to ask the browser's camera                                      |
| `Guidance`                            | `rn-scanner`     | The type of `ScannerState.guidance`, to map it to the app's own words |
| `QUALITY_PRESETS`                     | `rn-scanner`     | To change one limit of a preset and keep the rest                     |
| `preloadDetector(options)`            | `rn-scanner/web` | Download what this browser will use before the camera opens           |

`preloadDetector({ modelPath, web })` puts the model, the WebAssembly files and the worker script this
browser will use in its cache, at low priority, without starting a worker or using memory. The first visit
downloads about 10 MB: an app calls it on the screen before the camera. Whatever fails is tried again when
the camera opens.

`modelPath` also takes a `file://` URI on iOS and Android. expo-asset gives one, and after an
over-the-air update (expo-updates) on iOS its path is percent-encoded (`Application%20Support`). An app
that only removes `file://` then hands ONNX Runtime a path that does not exist, and only on updated
phones: it is not seen in a development build or in the version of the store.

`feedVideo` works in browsers without `requestVideoFrameCallback` (Firefox before 132): it looks at
`currentTime` on each animation frame. Today it throws while React attaches the ref.

### 3.5 The release

`bun run pack` builds what has to be built, packs `rn-scanner` and the default model, and fails when a file
it expects is missing or a test or fixture got in. It also runs `publint` and `attw` (are the types wrong?),
the two checks that read a package as npm's users do. CI's new `package` job runs it on every pull request and
installs the result with npm in `tests/consumer`, an Expo app outside the workspaces with strict compiler
options: type check, web export, and a check that the seven web files are there and no worker code is in the
bundle. On a release tag the `android` and `ios` jobs build that app instead of the example, so what is
tested is what is published.

A tag publishes to npm from CI with trusted publishing: GitHub proves to npm which workflow is running, so no
token exists that could leak, and npm shows the commit and the run each version came from (provenance). npm
only lets an existing package be set up that way. So the first version of each package is a release candidate
published by hand, `0.2.0-rc.1` under the tag `next`, which is also what the first apps try.

The GitHub release carries the changelog section and the same two `.tgz` files.

**Which models.** All of them, as manifests. The first candidate had the default model in a package of its own; the
maintainer asked for a better way on the same day. The library now has each model's manifest (link, sha256, license),
and a command of the package downloads the file into the app and checks it, as `setup-skia-web` of React Native Skia
does with its WebAssembly. One package to install, every model the same way, and no download while the app runs.

**Licenses.** The package gets its `LICENSE` and `THIRD_PARTY_NOTICES` (ONNX Runtime Web inside the worker
scripts, Emscripten's runtime inside them too). The command puts each model's license
and notice next to its file (Apache-2.0, section 4).

## 4. Breaking changes

- `WebFiles` needs three more URLs, or `webFiles` from `rn-scanner/expo`.
- Metro's `assetExts` needs `txt`.

Both only on the web. The changelog has the lines to copy.

## 5. Risks

| Risk                                                             | What covers it                                                                |
| ---------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| A moved path breaks iOS, which CI builds only on a tag           | The plan builds both platforms locally in the task that moves the core        |
| The script's download adds a wait to the first start             | Measured on the phone before and after; the script is 34 to 126 KB compressed |
| A published version cannot be replaced, only followed by another | The release candidate is installed and run in real apps first                 |
| An old bundler ignores `exports` in `package.json`               | `main` and `types` say the same for `rn-scanner`                              |

## 6. Done when

1. 0.2.0 is on npm with provenance, and an empty Expo app that installs it from there type checks, exports
   its web version and builds for Android and iOS.
2. `web:check` passes in the three browsers, with and without WebGPU.
3. The first detection on the budget phone is no later than before: 2.5 s on a first visit and 1.3 s on the
   next ones, with the files served from a computer on the same network.
4. The 30-minute run on the budget phone passes with the release's code.
