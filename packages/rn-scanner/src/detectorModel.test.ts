import { expect, test } from 'bun:test'
import { detectorFallback, detectorModel } from './detectorModel'
import { parseManifest } from './manifest'

const manifest = parseManifest(
  await Bun.file(
    new URL('../../models/docaligner-fastvit-t8/manifest.json', import.meta.url),
  ).json(),
)

test('CoreML is off unless asked for', () => {
  expect(detectorModel(manifest).coreML).toBe(false)
  expect(detectorModel(manifest, { coreML: true }).coreML).toBe(true)
})

// The native detector refuses these; ONNX Runtime Web would read 0 as "as many as it likes".
test('threads must be a whole number of at least 1', () => {
  for (const threads of [0, -1, 1.5, Number.NaN]) {
    expect(() => detectorModel(manifest, { threads })).toThrow(RangeError)
  }
})

// Nothing on screen would show it: the other models are slower with CoreML, or refused by it.
test('the fallback model keeps the threads and never uses CoreML', () => {
  const fallback = detectorFallback(
    { manifest, modelPath: '/m.onnx' },
    { threads: 3, coreML: true },
  )
  expect(fallback?.model.threads).toBe(3)
  expect(fallback?.model.coreML).toBe(false)
})
