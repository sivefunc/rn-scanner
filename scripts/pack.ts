// Packs what goes to npm into `dist/sivefunc-react-native-scanner-<version>.tgz`. Run: bun run pack
//
// `npm pack` leaves out a file it does not find and says nothing, and half of what an app needs is built
// (WebAssembly, the worker's scripts, the compiled code). So the contents of the package are checked here.
// Needs `bun run wasm:build` first.

import { mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const dist = join(root, 'dist')

/** Files an app would miss, one for each part of the package. */
const NEEDS = [
  'bin/react-native-scanner.js',
  'lib/index.js',
  'lib/detector.web.js',
  'lib/webEntry.js',
  'types/native/index.d.ts',
  'types/web/webEntry.d.ts',
  'models/ids.json',
  'models/docaligner-fastvit-t8.js',
  'models/docaligner-fastvit-t8.d.ts',
  'models/docaligner-fastvit-t8.LICENSE.txt',
  'wasm/core.wasm',
  'wasm/worker.js.txt',
  'wasm/worker-jspi.js.txt',
  'wasm/worker-cpu.js.txt',
  'cpp/HybridDocumentDetector.cpp',
  'cpp/core/CMakeLists.txt',
  'cpp/core/src/decode.cpp',
  'cpp/core/include/rnscanner/luma.hpp',
  'nitrogen/generated/android/RnScanner+autolinking.cmake',
  'android/build.gradle',
  'RnScanner.podspec',
  'ios/onnxruntime.rb',
  'README.md',
  'LICENSE',
  'THIRD_PARTY_NOTICES',
]

/** What no app needs. */
const UNWANTED = /\.test\.|(^|\/)(tests|tools|fixtures|scripts)\/|e2e\.expected|core_tests|\.onnx$/

const text = (path: string) => Bun.file(join(root, path)).text()
if ((await text('packages/react-native-scanner/LICENSE')) !== (await text('LICENSE'))) {
  throw new Error('packages/react-native-scanner/LICENSE is not the LICENSE of the repository')
}

const { version } = JSON.parse(await text('packages/react-native-scanner/package.json'))
const header = 'packages/react-native-scanner/cpp/core/include/rnscanner/version.hpp'
if (!(await text(header)).includes(`"${version}"`)) {
  throw new Error(`${header} does not say ${version}`)
}

await rm(dist, { recursive: true, force: true })
await mkdir(dist)
await Bun.$`bun run lib:build && bun run web:build`.cwd(root)
const packed = await Bun.$`npm pack --json --pack-destination ${dist}`
  .cwd(join(root, 'packages/react-native-scanner'))
  .text()
// npm 11 gives a list, npm 12 an object by package name.
const [info] = Object.values(JSON.parse(packed)) as [
  { filename: string; size: number; files: { path: string }[] },
]
const files = new Set(info.files.map(({ path }) => path))
const missing = NEEDS.filter((path) => !files.has(path))
const unwanted = [...files].filter((path) => UNWANTED.test(path))
if (missing.length > 0) throw new Error(`${info.filename} has no ${missing.join(', ')}`)
if (unwanted.length > 0) throw new Error(`${info.filename} has ${unwanted.join(', ')}`)
console.log(`${info.filename}: ${files.size} files, ${(info.size / 1e6).toFixed(2)} MB`)

// As npm's users read the package. Not `require()`, which no bundler for React Native needs.
const tarball = join(dist, info.filename)
await Bun.$`bunx publint run ${tarball} --strict`.cwd(root)
await Bun.$`bunx attw ${tarball} --profile esm-only --format ascii`.cwd(root)
