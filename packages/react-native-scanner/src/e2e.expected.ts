// Writes the reference of the example app's native self-test, from the web pipeline of the
// end-to-end test (src/e2e.test.ts: jpeg-js, core preprocess in wasm, onnxruntime-web, core decode)
// on fixtures/notebook-on-desk.jpg:
//  - fixtures/notebook-on-desk-decoded.png: the photo as jpeg-js decodes it, stored losslessly. JPEG
//    decoders differ (jpeg-js and Android's libjpeg-turbo differ by up to 69 levels on this photo,
//    which moves a corner by 7e-3), so the native test reads these exact pixels instead.
//  - fixtures/expected-notebook.json: the corners and peaks the web pipeline finds on them.
//
// Regenerate (needs `bun run wasm:build` and `bun run fetch` in the model package), only when the
// pipeline, the model or the photo changes on purpose:
//   bun packages/react-native-scanner/src/e2e.expected.ts

import { fileURLToPath } from 'node:url'
import { deflateSync } from 'node:zlib'
import jpeg from 'jpeg-js'
import * as ort from 'onnxruntime-web'
import { parseManifest } from './manifest'
import { loadCore } from './web/loadCore'

const name = 'notebook-on-desk.jpg'
const modelDir = new URL('../../models/docaligner-fastvit-t8/', import.meta.url)
const fixtures = new URL('../fixtures/', import.meta.url)
const manifest = parseManifest(await Bun.file(new URL('manifest.json', modelDir)).json())
const { input, output, decoder } = manifest
if (output.kind !== 'heatmap' || !decoder) throw new Error(`${manifest.id} is not a heatmap model`)

const core = await loadCore()
// Single-threaded wasm, as in the end-to-end test.
ort.env.wasm.numThreads = 1
const session = await ort.InferenceSession.create(fileURLToPath(new URL(manifest.file, modelDir)), {
  executionProviders: ['wasm'],
})

const img = jpeg.decode(await Bun.file(new URL(name, fixtures)).bytes(), {
  useTArray: true,
  formatAsRGBA: true,
})
const rgba = new Uint8ClampedArray(img.data.buffer, img.data.byteOffset, img.data.length)
const { tensor, transform } = core.preprocessRgba(rgba, img.width, img.height, input)
const dims =
  input.layout === 'NCHW' ? [1, 3, input.height, input.width] : [1, input.height, input.width, 3]
const heatmaps = (await session.run({ [input.name]: new ort.Tensor('float32', tensor, dims) }))[
  output.name
]?.data
if (!(heatmaps instanceof Float32Array)) throw new Error(`no float output '${output.name}'`)
const [, h, w] = output.shape
const d = core.decodeHeatmaps(heatmaps, h, w, decoder.threshold, transform)
if (!d.found) throw new Error(`the web pipeline finds no document in ${name}`)

const expected = {
  image: name,
  model: `${manifest.id}@${manifest.version}`,
  pipeline: 'jpeg-js 0.4.4, core wasm, onnxruntime-web 1.31.1 (wasm, 1 thread)',
  quad: d.quad.map((p) => ({ x: p.x, y: p.y })),
  peaks: [...d.peaks],
}
const json = new URL('expected-notebook.json', fixtures)
await Bun.write(json, `${JSON.stringify(expected, null, 2)}\n`)
const png = new URL('notebook-on-desk-decoded.png', fixtures)
await Bun.write(png, encodePng(rgba, img.width, img.height))
console.log(`wrote ${fileURLToPath(json)} and ${fileURLToPath(png)}`)

/**
 * 8-bit RGB PNG of RGBA pixels (alpha dropped), every row with the Sub filter. No color or gamma
 * chunk, so decoders return the stored values unchanged. https://www.w3.org/TR/png-3/
 */
function encodePng(rgba: Uint8ClampedArray, width: number, height: number): Uint8Array {
  const rowBytes = width * 3
  const raw = new Uint8Array((rowBytes + 1) * height)
  for (let y = 0; y < height; y++) {
    const row = y * (rowBytes + 1)
    raw[row] = 1 // Sub: each byte minus the same channel of the pixel to its left
    for (let x = 0; x < width; x++) {
      for (let c = 0; c < 3; c++) {
        const v = rgba[(y * width + x) * 4 + c] ?? 0
        const left = x > 0 ? (rgba[(y * width + x - 1) * 4 + c] ?? 0) : 0
        raw[row + 1 + x * 3 + c] = (v - left) & 0xff
      }
    }
  }
  const header = new Uint8Array(13)
  const view = new DataView(header.buffer)
  view.setUint32(0, width)
  view.setUint32(4, height)
  header.set([8, 2, 0, 0, 0], 8) // 8 bits, truecolor RGB, deflate, adaptive filtering, no interlace
  const chunk = (type: string, data: Uint8Array) => {
    const out = new Uint8Array(12 + data.length)
    const v = new DataView(out.buffer)
    v.setUint32(0, data.length)
    out.set(new TextEncoder().encode(type), 4)
    out.set(data, 8)
    v.setUint32(8 + data.length, Bun.hash.crc32(out.subarray(4, 8 + data.length)))
    return out
  }
  const signature = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])
  const parts = [
    signature,
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', new Uint8Array()),
  ]
  const png = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let offset = 0
  for (const p of parts) {
    png.set(p, offset)
    offset += p.length
  }
  return png
}
