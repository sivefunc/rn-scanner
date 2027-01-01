# Plan 4: a package other apps can install (0.2.0)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `npm install rn-scanner` and a model gives an app outside this repository the scanner on iOS,
Android and the web.

**Architecture:** The C++ core moves inside `packages/rn-scanner`; the web worker's scripts become files the
browser downloads; the package ships compiled JavaScript, and types for native and for the web. One script
packs both packages and checks the contents, CI installs the result in a separate app, and a tag publishes
it to npm.

**Tech Stack:** Bun 1.5.0, TypeScript 6.0.3 (the example's), npm 11 for the consumer app, CMake, CocoaPods,
Emscripten 7.0.5, GitHub Actions.

**Spec:** `docs/superpowers/specs/2027-01-01-installable-package-design.md`

## Global Constraints

- `AGENTS.md` applies whole. No new runtime dependency; `expo-asset` becomes an optional peer, for
  `rn-scanner/expo` only. `publint` and `@arethetypeswrong/cli` are development tools of the root.
- `onnxruntime-web` stays 1.31.1 and the model file stays the same: corners must not change.
- Each task is one PR, merged on green required checks. Tasks 1 and 2 also build Android and iOS locally.
- Neutral wording: no consumer app is named in code, docs, PRs or the changelog.

## Review Focus

1. A server that answers a missing file with its home page and status 200: the error names the file (Task 2).
2. Offline, second visit: the worker script comes from the browser's cache like the other files (Task 2).
3. A strict consumer (`exactOptionalPropertyTypes`, `noPropertyAccessFromIndexSignature`,
   `noUncheckedIndexedAccess`): no type error comes from the package (Tasks 3 and 4).
4. A build output missing at pack time: `bun run pack` fails and names it (Task 4).
5. A browser without `requestVideoFrameCallback`: frames still reach the detector (Task 3).
6. iOS after an over-the-air update: the model's `file://` URI has `Application%20Support` in it, and the
   model still loads (Task 3).

---

### Task 1: The core moves into the package

**Files:**

- Move: `cpp/core/` to `packages/rn-scanner/cpp/core/` (`git mv`, in a commit of its own)
- Delete: `packages/rn-scanner/ios/core/`
- Modify: `packages/rn-scanner/android/CMakeLists.txt:8-15`, `packages/rn-scanner/RnScanner.podspec:38,57`,
  `packages/rn-scanner/cpp/tests/CMakeLists.txt`, `packages/rn-scanner/cpp/core/wasm/CMakeLists.txt`,
  `package.json` (`cpp:test`, `wasm:build`), `.github/workflows/ci.yml`, `.coderabbit.yaml`, `AGENTS.md`,
  `README.md`, `docs/ADDING-A-MODEL.md`, and the path mentions in `src/types.ts`, `src/web/core.ts`,
  `src/web/core.test.ts`, `src/web/fixtures/README.md`, `tools/benchmark/src/docquad.test.ts`

**Interfaces:**

- Produces: the core at `packages/rn-scanner/cpp/core`, target `rnscanner_core` and headers
  `<rnscanner/...>` unchanged.

- [ ] **Step 1:** `git mv`, and commit it alone so `git log --follow` keeps the history.
- [ ] **Step 2:** Android: `add_subdirectory("${CMAKE_CURRENT_SOURCE_DIR}/../cpp/core" ...)`. The `REAL_PATH`
      lines and their comment go: nothing climbs out of the package any more.
- [ ] **Step 3:** iOS: `s.source_files` gets `"cpp/core/src/*.cpp"` in place of `"ios/core/*.cpp"`;
      `HEADER_SEARCH_PATHS` becomes `$(PODS_TARGET_SRCROOT)/cpp/core/include`. Keep the headers out of
      `source_files`: CocoaPods would flatten them (AGENTS.md, the gotcha on header names).
- [ ] **Step 4:** Fix the remaining paths. Check: `git grep -n "cpp/core" -- ':!docs/superpowers' ':!CHANGELOG.md'`
      shows only `packages/rn-scanner/cpp/core` or paths inside the package.
- [ ] **Step 5:** Build locally: `./gradlew :app:assembleDebug -PreactNativeArchitectures=arm64-v8a` and
      `pod install` plus CI's `xcodebuild` line, both after `expo prebuild --clean`. Expected: both succeed.
- [ ] **Step 6:** PR `refactor: the C++ core lives in the package`. CI's `cpp`, `wasm` and `vision` jobs run
      the suites on the new paths.

### Task 2: The worker scripts are files

**Files:**

- Modify: `packages/rn-scanner/scripts/build-worker.ts`, `packages/rn-scanner/scripts/check-browser.ts`,
  `packages/rn-scanner/scripts/browser-page.web.ts`, `packages/rn-scanner/src/detector.web.ts:20-75,340-350`,
  `packages/rn-scanner/src/detectorModel.ts:12-30`, `packages/rn-scanner/src/web/download.ts`,
  `packages/rn-scanner/src/web/urls.ts`, `packages/rn-scanner/package.json`, `.gitignore`,
  `apps/example/metro.config.js`, `apps/example/src/platform.web.tsx`, `README.md`, `AGENTS.md`
- Create: `packages/rn-scanner/src/expo.ts`, `packages/rn-scanner/src/expo.web.ts`
- Delete: `packages/rn-scanner/wasm/worker-source*.d.ts`
- Test: `packages/rn-scanner/src/detector.web.test.ts`, `packages/rn-scanner/src/web/download.test.ts`

**Interfaces:**

- Produces:

```ts
export interface WebFiles {
  // ...coreWasm, ortWasm, ortWasmJspi, ortWasmCpu as today
  /** URL of `wasm/worker.js.txt` of this package: the worker with `ortWasm`'s build. */
  readonly worker: string
  /** URL of `wasm/worker-jspi.js.txt`, for `ortWasmJspi`. */
  readonly workerJspi: string
  /** URL of `wasm/worker-cpu.js.txt`, for `ortWasmCpu`. */
  readonly workerCpu: string
}
// src/expo.web.ts; src/expo.ts exports undefined
export const webFiles: WebFiles | undefined
```

- [ ] **Step 1: Tests first**, because both defects would be silent in the other browsers:

```ts
test('downloads only the worker script of the build it picked', async () => {
  // with WebGPU and JSPI
  expect(fetched).toEqual(['https://x/worker-jspi.js.txt'])
})
test('a home page in place of a file is an error that names the file', async () => {
  // 200, content-type text/html; charset=utf-8
  expect(download('https://x/worker.js.txt', signal)).rejects.toThrow(
    'cannot fetch https://x/worker.js.txt: the server answered with a web page',
  )
})
```

- [ ] **Step 2:** `build-worker.ts` writes the three `.js.txt` files with the plain code.
- [ ] **Step 3:** `download()` rejects a `text/html` answer. It serves every file, so the model and the
      WebAssembly files get the same message.
- [ ] **Step 4:** `detector.web.ts`: `OrtBuild` holds the two keys of `WebFiles`; `configure` downloads the
      script with the same abort signal as the rest, keeps the `blob:` URL for the page as today, and forgets
      it when the download fails, so that the next `configure` tries again.
- [ ] **Step 5:** `expo.web.ts` with the seven `Asset.fromModule(require(...)).uri`; the example uses it.
      `package.json`: `files`, `exports` for `.`, `./expo`, `./wasm/*`, `./package.json`, and the optional peer.
- [ ] **Step 6:** `bun run web:check` with Chromium 92, Chrome and Firefox, and `--webgpu` with Chrome, on this
      computer before the push (CI runs the same). Expected: all pass, the second visit with the files' server
      stopped included.
- [ ] **Step 7:** On the phone, the release APK's web counterpart as in PR 58: first visit and next visits,
      five times each, before and after. Limit: the medians stay within 0.2 s of 2.5 s and 1.3 s.
- [ ] **Step 8:** PR `feat!: the worker scripts are downloaded, not bundled`.

### Task 3: Compiled package, types, and the pieces for an app's own camera screen

**Files:**

- Create: `packages/rn-scanner/src/filePath.ts`, `packages/rn-scanner/scripts/build-lib.ts`, `packages/rn-scanner/tsconfig.lib.json`,
  `packages/rn-scanner/tsconfig.lib.web.json`, `packages/rn-scanner/src/webEntry.ts`,
  `packages/rn-scanner/src/web/preload.ts`,
  `packages/rn-scanner/src/useRefocus.ts`
- Modify: `packages/rn-scanner/src/index.ts`, `packages/rn-scanner/src/scannerView.tsx:309-342`,
  `packages/rn-scanner/src/DocumentScannerView.tsx`, `packages/rn-scanner/src/DocumentScannerView.web.tsx:203`,
  `packages/rn-scanner/src/useDocumentDetector.web.ts:47-75`, `packages/rn-scanner/package.json`,
  `package.json` (script `lib:build`), `tsconfig.json` and `apps/example/tsconfig.json` (`paths`),
  `.gitignore`, `README.md`
- Test: `packages/rn-scanner/src/useDocumentDetector.web.test.ts`, `packages/rn-scanner/src/filePath.test.ts`

**Interfaces:**

- Consumes: `exports` of Task 2.
- Produces:

```ts
// rn-scanner
export function useRefocus(
  state: ScannerState,
  /** Makes the camera focus at a point of the view, in its pixels. */
  focusAt: (x: number, y: number) => Promise<void>,
  options?: { readonly enabled?: boolean; readonly onHold?: boolean }, // true, false
): void
export type { Guidance }
export { QUALITY_PRESETS }
// src/filePath.ts, internal: the path of a `file://` URI, decoded; any other string as it is
export function filePath(pathOrUri: string): string
// rn-scanner/web: everything of rn-scanner, typed for the web, and
export function focusAgain(track: MediaStreamTrack): Promise<void>
/** Downloads what this browser will use into its cache; resolves when done, rejects when one fails. */
export function preloadDetector(options: {
  readonly modelPath: string
  readonly web: WebFiles
  readonly fallback?: FallbackModel
  readonly signal?: AbortSignal
}): Promise<void>
```

- [ ] **Step 1: Test:** `a browser without requestVideoFrameCallback still feeds the detector`: a fake video
      without the method, `currentTime` 0 then 0.1, two animation frames; `enqueue` is called once for each
      value and not for a repeated one; the cleanup cancels the animation frame.
- [ ] **Step 2:** `feedVideo` falls back to `requestAnimationFrame`.
- [ ] **Step 3: Test**, then `filePath`, used on iOS and Android for `modelPath` of the detector and of the
      fallback. The doc comments and the README then say that `asset.localUri` can be passed as it is:

```ts
expect(filePath('file:///var/Application%20Support/a.onnx')).toBe('/var/Application Support/a.onnx')
expect(filePath('/data/100%25/a.onnx')).toBe('/data/100%25/a.onnx') // a path, not a URI
```

- [ ] **Step 4:** Move `useRefocus` out of `scannerView.tsx` with the signature above; the two views call it.
- [ ] **Step 5: Test:** `preloads only what this browser will use`: with WebGPU and JSPI, the URLs asked are
      `core.wasm`, the `jspi` WebAssembly file, `worker-jspi.js.txt` and the model, all with
      `priority: 'low'`, and every body is read to its end (a body that is not read is not kept). Then
      `preloadDetector`, on `pickOrtBuild` and `download`.
- [ ] **Step 6:** `build-lib.ts` runs `tsc` with each config: JavaScript and source maps into `lib/`, types into
      `types/native` and `types/web`. In `types/web` it then renames `X.web.d.ts` to `X.d.ts` and drops `.web`
      from the import paths. Tried on 2027-01-01: TypeScript 6.0.3 emits both without errors.
- [ ] **Step 7:** `main`, `types` and `exports` in `package.json` point to them. `paths` in the tsconfig files
      keep the repository on the sources: `bun run check`, `bun test` and the example's web export pass
      without `lib/`.
- [ ] **Step 8:** PR `feat: a compiled package, with types for the web`.

### Task 4: Pack, and install it somewhere else

**Files:**

- Create: `scripts/pack.ts`, `tests/consumer/{package.json,App.tsx,app.json,metro.config.js,tsconfig.json}`,
  `packages/rn-scanner/{LICENSE,README.md,THIRD_PARTY_NOTICES}`,
  `packages/models/docaligner-fastvit-t8/LICENSE-MIT`
- Modify: `package.json` (script `pack`), both `package.json` of the packages (`files`, `repository`),
  `.github/workflows/ci.yml`, `README.md` ("Install"), `AGENTS.md`

**Interfaces:**

- Consumes: everything above.
- Produces: `dist/rn-scanner-<version>.tgz` and `dist/rn-scanner-model-docaligner-fastvit-t8-<version>.tgz`.

- [ ] **Step 1:** `pack.ts`: `lib:build`, `web:build`, `npm pack` of both packages, `publint` and `attw`, then reads the list of files
      in each tarball. It fails and names the file when one of these is missing: `cpp/core/src/decode.cpp`,
      `cpp/core/include/rnscanner/luma.hpp`, `wasm/core.wasm`, the three `wasm/worker*.js.txt`,
      `lib/index.js`, `lib/detector.web.js`, `types/native/index.d.ts`, `types/web/webEntry.d.ts`, `LICENSE`, `THIRD_PARTY_NOTICES`, and the model's
      `.onnx`, `LICENSE`, `LICENSE-MIT`, `NOTICE`. It fails when a path matches `.test.`, `fixtures/`,
      `cpp/tests/`, `cpp/core/tests/` or `cpp/core/tools/`.
- [ ] **Step 2:** `tests/consumer`: an Expo 58 app with one screen (`DocumentScannerView` on native, the
      headless hooks from `rn-scanner/web` in `App.web.tsx`), the strict options of Review Focus 3, and no
      entry in the workspaces.
- [ ] **Step 3:** CI job `package`, on pull requests: pack, `npm install --legacy-peer-deps` of both tarballs
      in a copy of the consumer app outside the checkout, `npx tsc --noEmit`, `npx expo export -p web`. Then:
      `dist` has the seven web files and the model, and no `.js` of it contains `em-pthread` (the name ONNX
      Runtime gives its threads, in every worker script).
- [ ] **Step 4:** The `android` and `ios` jobs take the consumer app with the tarballs in place of
      `apps/example`; the 16 KB check stays as it is.
- [ ] **Step 5:** README, "Install": `npm install`, the peers, `assetExts`; for an app that uses it only on
      the web, `expo.autolinking.exclude`. The package's own README is short and links to it: npm shows it.
- [ ] **Step 6:** Run `package`, `android` and `ios` by hand on the branch (Actions, "Run workflow").
      Expected: the three pass. PR `build: installable packages, checked in an app of their own`.
      CodeRabbit reviews the whole block here, once, as a draft with Tasks 1 to 4.

### Task 5: Release 0.2.0 on npm

**Files:** both packages' `package.json` (`private` goes, `publishConfig.access` is `public`),
`packages/rn-scanner/cpp/core/include/rnscanner/version.hpp`, `CHANGELOG.md`, `README.md`, `AGENTS.md`
("A release"), `.github/workflows/ci.yml`, `tools/benchmark/results/device/`

- [ ] **Step 1:** Version `0.2.0-rc.1`, PR, merge, tag. CI's `android` and `ios` jobs pass on the tag with the
      packed files.
- [ ] **Step 2:** The maintainer signs in to npm on this computer once (`npm login`, in the browser, with two
      factors), and `npm publish --tag next` sends the two packages CI packed for that tag.
- [ ] **Step 3:** `npm trust github` for each package, for `ci.yml` of this repository. npm forgets it if CI does
      not publish that package within two days. So right after it: a tag `v0.2.0-rc.2` with the model's package
      at 2.0.0, which CI publishes as the stable version the README's install command takes. Then, in each
      package's settings, publishing with tokens not allowed.
- [ ] **Step 4:** The candidate runs in the apps that wait for it. What they find is fixed here, with one more
      candidate per round, published by CI.
- [ ] **Step 5:** The 30-minute run on the budget phone with this code, a page in view. Pass: `soak.passed` is
      true. Its memory is read against the run of 2027-01-01 (197 to 219 MB, level in a longer one).
- [ ] **Step 6:** Version 0.2.0 in both places; the changelog's Unreleased section becomes 0.2.0, with the
      breaking changes and the lines to copy. Merge, tag `v0.2.0`.
- [ ] **Step 7:** CI's `release` job, on a tag `v*` and after every other job passes, publishes the
      packages whose version npm does not have yet (`latest`, or `next` for a candidate) with provenance, and
      creates the GitHub release with the changelog section and the `.tgz` files. The default model's release
      gets its LICENSE and NOTICE.
- [ ] **Step 8:** In an empty folder: `npm install rn-scanner`, `npm audit signatures`. Expected: the
      signature and the provenance of both packages verified.

---

**Order:** 1, 2, 3, 4, 5. Task 2 touches files Task 1 moves; Task 4 needs all three.
