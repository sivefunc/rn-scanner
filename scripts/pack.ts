// Packs what goes to npm: `rn-scanner` and the default model, into `dist/*.tgz`. Run: bun run pack
//
// `npm pack` leaves out a file it does not find and says nothing, and half of what an app needs is built
// (WebAssembly, the worker's scripts, the compiled code). So the contents of each package are checked here.
// Needs `bun run wasm:build` first.

import { mkdir, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const dist = join(root, 'dist')

interface Package {
  readonly dir: string
  /** Files an app would miss, one for each part of the package. */
  readonly needs: readonly string[]
}

const PACKAGES: readonly Package[] = [
  {
    dir: 'packages/rn-scanner',
    needs: [
      'lib/index.js',
      'lib/detector.web.js',
      'lib/webEntry.js',
      'types/native/index.d.ts',
      'types/web/webEntry.d.ts',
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
    ],
  },
  {
    dir: 'packages/models/docaligner-fastvit-t8',
    needs: [
      'manifest.json',
      'fastvit_t8_h_e_bifpn_256_fp16_weights.onnx',
      'README.md',
      'LICENSE',
      'LICENSE-MIT',
      'NOTICE',
    ],
  },
]

/** What no app needs. */
const UNWANTED = /\.test\.|(^|\/)(tests|tools|fixtures|scripts)\/|e2e\.expected|core_tests/

const license = await Bun.file(join(root, 'LICENSE')).text()
for (const copy of ['rn-scanner/LICENSE', 'models/docaligner-fastvit-t8/LICENSE-MIT']) {
  if ((await Bun.file(join(root, 'packages', copy)).text()) !== license) {
    throw new Error(`packages/${copy} is not the LICENSE of the repository`)
  }
}

const { version } = await Bun.file(join(root, 'packages/rn-scanner/package.json')).json()
const header = 'packages/rn-scanner/cpp/core/include/rnscanner/version.hpp'
if (!(await Bun.file(join(root, header)).text()).includes(`"${version}"`)) {
  throw new Error(`${header} does not say ${version}`)
}

await rm(dist, { recursive: true, force: true })
await mkdir(dist)
await Bun.$`bun run lib:build && bun run web:build`.cwd(root)
for (const { dir, needs } of PACKAGES) {
  const packed = await Bun.$`npm pack --json --pack-destination ${dist}`.cwd(join(root, dir)).text()
  // The package's own scripts print before it. npm 11 gives a list, npm 12 an object by package name.
  const [info] = Object.values(JSON.parse(packed.slice(packed.search(/^[[{]\s*$/m)))) as [
    { filename: string; size: number; files: { path: string }[] },
  ]
  const files = new Set(info.files.map(({ path }) => path))
  const missing = needs.filter((path) => !files.has(path))
  const unwanted = [...files].filter((path) => UNWANTED.test(path))
  if (missing.length > 0) throw new Error(`${info.filename} has no ${missing.join(', ')}`)
  if (unwanted.length > 0) throw new Error(`${info.filename} has ${unwanted.join(', ')}`)
  console.log(`${info.filename}: ${files.size} files, ${(info.size / 1e6).toFixed(2)} MB`)
}

// As npm's users read the package. Not `require()`, which no bundler for React Native needs.
const [library = ''] = (await readdir(dist)).filter((name) => /^rn-scanner-\d/.test(name))
await Bun.$`bunx publint run ${join(dist, library)} --strict`.cwd(root)
await Bun.$`bunx attw ${join(dist, library)} --profile esm-only --format ascii`.cwd(root)
