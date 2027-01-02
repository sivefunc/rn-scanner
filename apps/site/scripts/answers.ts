// What the library answers for the site's photos: the corners, the advice and the heatmaps that the figures show.
// Run after a change of the default model, of the quality limits or of a photo: bun apps/site/scripts/answers.ts
// Needs `bun run wasm:build` and the default model (`bun run model:fetch packages/models/docaligner-fastvit-t8`).
//
// It is the web detector's own code (the C++ core in WebAssembly, ONNX Runtime on the CPU), run here by Bun, so a
// figure never shows a made-up answer. Writes `src/photos/answers.json`, the heatmap and the three looks of a page.

import { guide } from '@sivefunc/react-native-scanner/src/logic/guidance'
import { QUALITY_PRESETS } from '@sivefunc/react-native-scanner/src/logic/quality'
import { detectorModel } from '@sivefunc/react-native-scanner/src/detectorModel'
import { parseManifest } from '@sivefunc/react-native-scanner/src/manifest'
import { createEngine } from '@sivefunc/react-native-scanner/src/web/engine'
import { loadCore } from '@sivefunc/react-native-scanner/src/web/loadCore'
import jpeg from 'jpeg-js'
import * as ort from 'onnxruntime-web'
import { fileURLToPath } from 'node:url'

const site = fileURLToPath(new URL('..', import.meta.url))
const photos = `${site}public/photos`
const package_ = `${site}../../packages/models/docaligner-fastvit-t8`

const manifest = parseManifest(await Bun.file(`${package_}/manifest.json`).json())
const model = detectorModel(manifest)
ort.env.wasm.numThreads = 1
const session = await ort.InferenceSession.create(`${package_}/${manifest.file}`, {
  executionProviders: ['wasm'],
})
let heatmaps = new Float32Array()
const engine = createEngine(await loadCore(), model, async (input, dims) => {
  const outputs = await session.run({
    [model.inputName]: new ort.Tensor('float32', input, dims as number[]),
  })
  heatmaps = outputs[model.outputName]!.data as Float32Array<ArrayBuffer>
  return { [model.outputName]: heatmaps }
})

async function read(name: string) {
  const { data, width, height } = jpeg.decode(await Bun.file(`${photos}/${name}.jpg`).bytes(), {
    useTArray: true,
    formatAsRGBA: true,
  })
  return { data: new Uint8ClampedArray(data.buffer, data.byteOffset, data.length), width, height }
}
const write = (name: string, rgba: Uint8Array, width: number, height: number, quality: number) =>
  Bun.write(`${photos}/${name}.jpg`, jpeg.encode({ data: rgba, width, height }, quality).data)

/** Photos with a page, or with none on purpose. The others are only looked at. */
const ASKED = [
  'letter',
  'punch-card',
  'cafe',
  'card-angle',
  'card-dark',
  'card-glare',
  'card-blurred',
]
const round = (value: number, digits = 4) => Number(value.toFixed(digits))
const answers: Record<string, unknown> = {}
for (const name of ASKED) {
  const image = await read(name)
  const { error, quad, metrics, photo } = await engine.detectImage(image)
  if (error) throw new Error(`${name}: ${error}`)
  // A page that is not moving: what is left to say is about the photo.
  const { primary } = guide({ metrics, photo, stability: 1, thresholds: QUALITY_PRESETS.balanced })
  answers[name] = {
    says: primary,
    quad: quad?.map(({ x, y }) => [round(x), round(y)]) ?? null,
    brightness: round(photo.brightness, 2),
    glare: round(photo.glare, 3),
    sharpness: Math.round(photo.sharpness),
    angle: metrics ? Math.round(metrics.maxAngleDevDeg) : null,
  }
  console.log(name.padEnd(13), JSON.stringify(answers[name]))

  if (name === 'letter') {
    // The four heatmaps in one picture: the highest of them at each point.
    const side = Math.sqrt(heatmaps.length / 4)
    const rgba = new Uint8Array(side * side * 4).fill(255)
    for (let i = 0; i < side * side; i++) {
      const top = Math.max(...[0, 1, 2, 3].map((corner) => heatmaps[corner * side * side + i]!))
      rgba.fill(Math.round(255 * Math.min(1, Math.max(0, top))), i * 4, i * 4 + 3)
    }
    await write('letter-heat', rgba, side, side, 92)
  }
  if (name === 'punch-card' && quad) {
    for (const look of ['color', 'gray', 'bw'] as const) {
      const page = engine.warpImage(image, quad, look)
      await write(`page-${look}`, new Uint8Array(page.buffer), page.width, page.height, 82)
    }
  }
}
await Bun.write(`${site}src/photos/answers.json`, `${JSON.stringify(answers, null, 2)}\n`)
