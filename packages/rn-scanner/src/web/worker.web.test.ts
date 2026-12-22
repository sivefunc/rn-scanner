/// <reference types="bun" />
// The worker's ordering: what a model that is still downloading may hold up. The core, the engine
// and ONNX Runtime are fakes; their own tests run the real ones.
import { afterAll, beforeAll, expect, mock, test } from 'bun:test'
import type { DetectorModel } from '../types'
import type { WorkerMessage, WorkerRequest } from './protocol'

const released: string[] = []
mock.module('onnxruntime-web', () => ({
  env: { wasm: {} },
  Tensor: class {},
  InferenceSession: {
    // A model's bytes are its name (see `fetch` below).
    create: async (bytes: Uint8Array) => {
      const name = new TextDecoder().decode(bytes)
      return { inputMetadata: [], outputMetadata: [], release: async () => released.push(name) }
    },
  },
}))
mock.module('../../wasm/core.js', () => ({ default: () => {} }))
mock.module('./core', () => ({ instantiateCore: async () => ({ version: 'test' }) }))
mock.module('./engine', () => ({
  checkModelShapes() {},
  outputNames: () => [],
  failure: (error: string) => ({ found: false, error }),
  createEngine: (_core: unknown, model: DetectorModel) => ({
    detectImage: async () => ({ found: true, detectedBy: model.outputName }),
  }),
}))

const posted: WorkerMessage[] = []
/** URLs whose download never answers, and those whose download was stopped. */
const stuck = new Set<string>()
const stopped: string[] = []
const globals = {
  self: globalThis,
  postMessage: (m: WorkerMessage) => posted.push(m),
  fetch: (url: string, { signal }: { signal: AbortSignal }) =>
    stuck.has(url)
      ? new Promise((_, reject) => {
          signal.addEventListener('abort', () => {
            stopped.push(url)
            reject(signal.reason)
          })
        })
      : Promise.resolve(new Response(url)),
  OffscreenCanvas: class {
    getContext() {
      return { clearRect() {}, drawImage() {}, getImageData: () => ({ data: [] }) }
    }
  },
}
const saved = Object.fromEntries(
  [...Object.keys(globals), 'onmessage'].map((k) => [k, Reflect.get(globalThis, k)]),
)
beforeAll(async () => {
  Object.assign(globalThis, globals)
  await import('./worker')
})
afterAll(() => {
  Object.assign(globalThis, saved)
})

const send = (request: WorkerRequest) =>
  (globalThis.onmessage as unknown as (e: { data: WorkerRequest }) => void)({ data: request })
const configure = (id: number, name: string) =>
  send({
    type: 'configure',
    id,
    model: { outputName: name } as DetectorModel,
    modelUrl: name,
    files: { coreWasm: 'core', ortWasm: 'ort' },
    fallback: undefined,
  })
const detect = (id: number) =>
  send({
    type: 'detect',
    id,
    image: { width: 1, height: 1, close() {} } as unknown as ImageBitmap,
    crop: undefined,
  })
/** The answer to request `id`, or undefined when there is none yet. */
async function answer(id: number) {
  await Bun.sleep(5)
  return posted.find((m) => m.type === 'reply' && m.id === id)
}

test('a model that never downloads holds up neither detection nor a later model', async () => {
  configure(1, 'a')
  expect(await answer(1)).toMatchObject({ value: { coreVersion: 'test' } })

  stuck.add('slow')
  configure(2, 'slow')
  detect(3)
  expect(await answer(3)).toMatchObject({ value: { detectedBy: 'a' } })
  expect(await answer(2)).toBeUndefined()

  // A newer configure stops the stuck download, whose request is answered, and takes over.
  configure(4, 'b')
  expect(await answer(4)).toMatchObject({ value: { coreVersion: 'test' } })
  expect(stopped).toEqual(['slow'])
  expect(await answer(2)).toMatchObject({ error: expect.stringContaining('superseded') })
  detect(5)
  expect(await answer(5)).toMatchObject({ value: { detectedBy: 'b' } })
  expect(released).toEqual(['a'])
})
