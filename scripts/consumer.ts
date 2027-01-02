// Installs the packed library (`bun run pack`) with npm in a copy of `tests/consumer` outside the repository, as an app
// does, and checks it there: types, and the web build. Run: bun run consumer [<empty folder>]
//
// In the repository the packages are linked and run from their sources, so nothing else here would notice a file
// missing in the package, a wrong entry of `exports` or a type error in an app's stricter compiler. The folder stays:
// CI builds the Android and iOS apps in it.

import { cp, mkdtemp, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const app = process.argv[2] ?? (await mkdtemp(join(tmpdir(), 'react-native-scanner-consumer-')))

await cp(join(root, 'tests/consumer'), app, { recursive: true })
const [packed, ...others] = (await readdir(join(root, 'dist'))).filter((n) => n.endsWith('.tgz'))
if (!packed || others.length > 0) throw new Error('dist/ has not the one package: bun run pack')
await Bun.$`npm install --no-audit --no-fund ${join(root, 'dist', packed)}`.cwd(app)
// The README's second command: the default model, from its link.
await Bun.$`npx @sivefunc/react-native-scanner model`.cwd(app)
await Bun.$`npx tsc --noEmit`.cwd(app)
await Bun.$`npx expo export --platform web --output-dir web-build`.cwd(app)

const built = await readdir(join(app, 'web-build'), { recursive: true })
/** One of each, whatever hash Metro put in its name. */
const FILES = [
  /\/core\.[0-9a-f]+\.wasm$/,
  /\/ort-wasm-simd-threaded\.[0-9a-f]+\.wasm$/,
  /\/ort-wasm-simd-threaded\.jsep\.[0-9a-f]+\.wasm$/,
  /\/ort-wasm-simd-threaded\.jspi\.[0-9a-f]+\.wasm$/,
  /\/worker\.js\.[0-9a-f]+\.txt$/,
  /\/worker-cpu\.js\.[0-9a-f]+\.txt$/,
  /\/worker-jspi\.js\.[0-9a-f]+\.txt$/,
  /\.onnx$/,
]
for (const file of FILES) {
  const found = built.filter((path) => file.test(path)).length
  if (found !== 1) throw new Error(`the web build has ${found} files like ${file}, not one`)
}
for (const path of built.filter((path) => path.endsWith('.js'))) {
  // The name ONNX Runtime gives its threads: it is in every worker script.
  if ((await Bun.file(join(app, 'web-build', path)).text()).includes('em-pthread')) {
    throw new Error(`the app's bundle ${path} has the worker's code`)
  }
}
console.log(`the package works in ${app}`)
