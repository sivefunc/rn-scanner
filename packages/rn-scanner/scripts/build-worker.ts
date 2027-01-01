// Builds the web detector's worker (src/web/worker.ts, with the WebAssembly core's loader and
// ONNX Runtime Web) into the scripts `wasm/worker*.js.txt`. The detector downloads the one it needs and
// starts it (`workerScript` in detector.web.ts). `.txt`, so that an app's bundler serves them as files and
// never reads them as code: Metro, for one, rejects the dynamic `import()` in ONNX Runtime Web.
//
// One per ONNX Runtime build (src/web/ortBuild.web.ts picks one). Not one with all:
// ONNX Runtime runs the whole script again in each of its threads, where every build in it would start
// and answer.
//
// Needs `bun run wasm:build` first (it imports wasm/core.js). Run: bun run web:build

import { fileURLToPath } from 'node:url'

// fileURLToPath, not `.pathname`: a checkout path with a space would stay `%20`-encoded.
const entry = fileURLToPath(new URL('../src/web/worker.ts', import.meta.url))

/** Takes `onnxruntime-web` from another of its entries. */
const from = (entry: string): Bun.BunPlugin => ({
  name: entry,
  setup(build) {
    const path = fileURLToPath(import.meta.resolve(entry))
    build.onResolve({ filter: /^onnxruntime-web$/ }, () => ({ path }))
  },
})

for (const { name, plugins } of [
  { name: 'worker', plugins: [] },
  { name: 'worker-jspi', plugins: [from('onnxruntime-web/jspi')] },
  { name: 'worker-cpu', plugins: [from('onnxruntime-web/wasm')] },
]) {
  const result = await Bun.build({
    entrypoints: [entry],
    target: 'browser',
    format: 'esm',
    minify: true,
    plugins,
  })
  const [output] = result.outputs
  if (!output) throw new Error('the worker build wrote nothing')
  const code = await output.text()
  const out = new URL(`../wasm/${name}.js.txt`, import.meta.url)
  await Bun.write(out, code)
  console.log(`wrote ${fileURLToPath(out)} (${(code.length / 1024).toFixed(0)} KiB)`)
}
