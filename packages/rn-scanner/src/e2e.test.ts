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
import type { Point, Quad } from './types'
import { loadCore } from './web/core'

const modelDir = new URL('../../models/docaligner-fastvit-t8/', import.meta.url)
const manifest = parseManifest(await Bun.file(new URL('manifest.json', modelDir)).json())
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

interface Annotation {
  width: number
  height: number
  quad: Quad | null
}

describe.skipIf(missing.length > 0)(`end to end with ${manifest.id}`, async () => {
  const ready = missing.length === 0
  const core = ready ? await loadCore() : (undefined as never)
  // Single-threaded wasm: the same backend on every machine, no worker threads in the test.
  ort.env.wasm.numThreads = 1
  const session = ready
    ? await ort.InferenceSession.create(modelPath, { executionProviders: ['wasm'] })
    : (undefined as never)
  const annotations = (await Bun.file(new URL('annotations.json', fixtures)).json()) as Record<
    string,
    Annotation
  >

  /** Runs the whole pipeline on a fixture; corners are normalized to the photo. */
  const detect = async (name: string) => {
    const img = jpeg.decode(await Bun.file(new URL(name, fixtures)).bytes(), {
      useTArray: true,
      formatAsRGBA: true,
    })
    const rgba = new Uint8ClampedArray(img.data.buffer, img.data.byteOffset, img.data.length)
    const { input, output } = manifest
    const { tensor, transform } = core.preprocessRgba(rgba, img.width, img.height, input)
    const dims =
      input.layout === 'NCHW'
        ? [1, 3, input.height, input.width]
        : [1, input.height, input.width, 3]
    const result = await session.run({ [input.name]: new ort.Tensor('float32', tensor, dims) })
    const heatmaps = result[output.name]?.data
    if (!(heatmaps instanceof Float32Array)) throw new Error(`no float output '${output.name}'`)
    const [, h, w] = output.shape
    const d = core.decodeHeatmaps(heatmaps, h, w, manifest.decoder.threshold)
    const toSource = (p: Point): Point => ({
      x: transform.sx * p.x + transform.tx,
      y: transform.sy * p.y + transform.ty,
    })
    return { ...d, corners: d.quad.map(toSource), width: img.width, height: img.height }
  }

  test('finds the document within 3% of the image diagonal of each annotated corner', async () => {
    const name = 'notebook-on-desk.jpg'
    const expected = annotations[name]?.quad
    if (!expected) throw new Error(`${name} has no annotated quad`)
    const d = await detect(name)
    expect(d.found).toBe(true)
    const diagonal = Math.hypot(d.width, d.height)
    d.corners.forEach((p, i) => {
      const e = expected[i] as Point
      const error = Math.hypot((p.x - e.x) * d.width, (p.y - e.y) * d.height) / diagonal
      expect(error).toBeLessThan(0.03)
    })
  })

  test('finds nothing confident on a photo without a document', async () => {
    const d = await detect('table-no-document.jpg')
    expect(!d.found || d.confidence < manifest.decoder.threshold).toBe(true)
  })
})
