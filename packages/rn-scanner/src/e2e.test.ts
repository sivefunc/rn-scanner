// End to end on real photos: JPEG -> core preprocess (as the manifest says) -> ONNX model in
// onnxruntime-web -> core heatmap decode -> corners in the photo, compared with annotations.
//
// Needs `bun run wasm:build` and the model file (`bun run fetch` in
// packages/models/docaligner-fastvit-t8). Without either the suite is skipped, unless
// REQUIRE_MODEL is set (as in CI), which turns the missing file into a failure.

import { describe, expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import jpeg from 'jpeg-js'
import * as ort from 'onnxruntime-web'
import { parseManifest } from './manifest'
import type { InputSpec, Point, Quad } from './types'
import { loadCore } from './web/loadCore'
import { compileWasm, startFromModule } from './web/ortWasm'

const modelDir = new URL('../../models/docaligner-fastvit-t8/', import.meta.url)
const manifest = parseManifest(await Bun.file(new URL('manifest.json', modelDir)).json())
const { output, decoder } = manifest
if (output.kind !== 'heatmap' || !decoder) throw new Error(`${manifest.id} is not a heatmap model`)
const modelPath = fileURLToPath(new URL(manifest.file, modelDir))
const wasmPath = fileURLToPath(new URL('../wasm/core.wasm', import.meta.url))

const missing = [
  existsSync(wasmPath) ? null : 'core.wasm (run `bun run wasm:build`)',
  existsSync(modelPath)
    ? null
    : `${manifest.file} (run \`bun run fetch\` in packages/models/docaligner-fastvit-t8)`,
].filter((m) => m !== null)
if (missing.length > 0) {
  const message = `End-to-end test needs ${missing.join(' and ')}`
  if (process.env.REQUIRE_MODEL) throw new Error(message)
  console.warn(`Skipping the end-to-end test. ${message}.`)
}

const fixtures = new URL('../fixtures/', import.meta.url)

interface Image {
  data: Uint8ClampedArray
  width: number
  height: number
}

interface Annotation {
  width: number
  height: number
  quad: Quad | null
}

/** The WebAssembly of the build of ONNX Runtime that runs here, compiled from a URL. */
async function compileOrt() {
  const path = Bun.resolveSync('onnxruntime-web/ort-wasm-simd-threaded.wasm', import.meta.dir)
  const file = Bun.file(path)
  using server = Bun.serve({ port: 0, fetch: () => new Response(file) })
  // Awaited: `using` closes the server when this function ends.
  return await compileWasm(server.url.href, new AbortController().signal)
}

describe.skipIf(missing.length > 0)(`end to end with ${manifest.id}`, async () => {
  const ready = missing.length === 0
  const core = ready ? await loadCore() : (undefined as never)
  // Single-threaded wasm: the same backend on every machine, no worker threads in the test.
  ort.env.wasm.numThreads = 1
  // Started as the web worker starts it, from a compiled module: a new version of ONNX Runtime that no
  // longer takes it so fails here.
  if (ready) startFromModule(ort.env.wasm, await compileOrt())
  const session = ready
    ? await ort.InferenceSession.create(modelPath, { executionProviders: ['wasm'] })
    : (undefined as never)
  const annotations = (await Bun.file(new URL('annotations.json', fixtures)).json()) as Record<
    string,
    Annotation
  >

  const load = async (name: string): Promise<Image> => {
    const img = jpeg.decode(await Bun.file(new URL(name, fixtures)).bytes(), {
      useTArray: true,
      formatAsRGBA: true,
    })
    const data = new Uint8ClampedArray(img.data.buffer, img.data.byteOffset, img.data.length)
    return { data, width: img.width, height: img.height }
  }

  /** Runs the whole pipeline on an image; corners are normalized to it. */
  const detect = async (img: Image, input: InputSpec = manifest.input) => {
    const { tensor, transform } = core.preprocessRgba(img.data, img.width, img.height, input)
    const dims =
      input.layout === 'NCHW'
        ? [1, 3, input.height, input.width]
        : [1, input.height, input.width, 3]
    const feeds = { [manifest.input.name]: new ort.Tensor('float32', tensor, dims) }
    const heatmaps = (await session.run(feeds))[output.name]?.data
    if (!(heatmaps instanceof Float32Array)) throw new Error(`no float output '${output.name}'`)
    const [, h, w] = output.shape
    return core.decodeHeatmaps(heatmaps, h, w, decoder.threshold, transform)
  }

  test('finds the document within 3% of the image diagonal of each annotated corner', async () => {
    const name = 'notebook-on-desk.jpg'
    const expected = annotations[name]?.quad
    if (!expected) throw new Error(`${name} has no annotated quad`)
    const img = await load(name)
    const d = await detect(img)
    expect(d.found).toBe(true)
    const diagonal = Math.hypot(img.width, img.height)
    d.quad.forEach((p, i) => {
      const e = expected[i] as Point
      const error = Math.hypot((p.x - e.x) * img.width, (p.y - e.y) * img.height) / diagonal
      expect(error).toBeLessThan(0.03)
    })
  })

  // The reference of the native self-test (example app) must stay what this pipeline finds.
  // Regenerate it with src/e2e.expected.ts when the pipeline changes on purpose.
  test('finds the corners stored in fixtures/expected-notebook.json', async () => {
    const reference = (await Bun.file(new URL('expected-notebook.json', fixtures)).json()) as {
      quad: Point[]
    }
    const d = await detect(await load('notebook-on-desk.jpg'))
    d.quad.forEach((p, i) => {
      const e = reference.quad[i] as Point
      expect(Math.abs(p.x - e.x)).toBeLessThan(1e-4)
      expect(Math.abs(p.y - e.y)).toBeLessThan(1e-4)
    })
  })

  test('finds nothing confident on a photo without a document', async () => {
    const d = await detect(await load('table-no-document.jpg'))
    expect(!d.found || d.confidence < decoder.threshold).toBe(true)
  })

  // On the 1280 px photo the other channel order finds the page too, so this runs on a 640 px
  // copy, where it does not: a wrong order in the manifest or in preprocess fails here.
  test("the manifest's channel order finds the page at 640 px, the other order does not", async () => {
    const small = boxDownscale(await load('notebook-on-desk.jpg'), 640)
    const other = manifest.input.channels === 'BGR' ? 'RGB' : 'BGR'
    expect((await detect(small)).found).toBe(true)
    expect((await detect(small, { ...manifest.input, channels: other })).found).toBe(false)
  })
})

/** Area-average downscale to `width` (height keeps the ratio). Deterministic, no dependency. */
function boxDownscale(src: Image, width: number): Image {
  const height = Math.round((src.height * width) / src.width)
  const data = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y++) {
    const y0 = Math.floor((y * src.height) / height)
    const y1 = Math.max(y0 + 1, Math.floor(((y + 1) * src.height) / height))
    for (let x = 0; x < width; x++) {
      const x0 = Math.floor((x * src.width) / width)
      const x1 = Math.max(x0 + 1, Math.floor(((x + 1) * src.width) / width))
      for (let c = 0; c < 4; c++) {
        let sum = 0
        for (let yy = y0; yy < y1; yy++) {
          for (let xx = x0; xx < x1; xx++) sum += src.data[(yy * src.width + xx) * 4 + c] ?? 0
        }
        data[(y * width + x) * 4 + c] = sum / ((y1 - y0) * (x1 - x0))
      }
    }
  }
  return { data, width, height }
}
