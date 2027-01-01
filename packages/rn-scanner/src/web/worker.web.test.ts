/// <reference types="bun" />
// The worker's ordering: what a model that is still downloading may hold up. The core, the engine
// and ONNX Runtime are fakes; their own tests run the real ones.
import { afterAll, beforeAll, expect, mock, test } from 'bun:test'
import { NOT_LOADED } from '../resultError'
import type { DetectorModel, FrameResult, Quad } from '../types'
import type { WorkerMessage, WorkerRequest } from './protocol'

const released: string[] = []
/** The sessions being created now, and the most there were at once. */
let creating = 0
let mostCreating = 0
/** How many times the pixels of an image were read. */
let reads = 0
const ortEnv: { wasm: { numThreads?: number } } = { wasm: {} }
mock.module('onnxruntime-web', () => ({
  env: ortEnv,
  Tensor: class {},
  InferenceSession: {
    // A model's bytes are its name (see `fetch` below).
    create: async (bytes: Uint8Array) => {
      const name = new TextDecoder().decode(bytes)
      mostCreating = Math.max(mostCreating, ++creating)
      await null
      creating--
      return { inputMetadata: [], outputMetadata: [], release: async () => released.push(name) }
    },
  },
}))
mock.module('../../wasm/core.js', () => ({ default: () => {} }))
mock.module('./ortWasm', () => ({ compileWasm: async () => ({}), startFromModule() {} }))
mock.module('./core', () => ({ instantiateCore: async () => ({ version: 'test' }) }))
mock.module('./engine', () => ({
  checkModelShapes() {},
  outputNames: () => [],
  failure: (error: string) => ({ found: false, error }),
  createEngine: (_core: unknown, model: DetectorModel) => ({
    detectImage: async () => ({ found: true, detectedBy: model.outputName }),
    // The size it was given, to compare with the one the result tells, and the planes if it had them.
    detectFrame: async ({ width, height, uv }: { width: number; height: number; uv?: object }) => ({
      found: true,
      lookedAt: [width, height],
      planes: uv,
      frame: { width, height, rotation: 0 },
    }),
    yuvMemory: (bytes: number) => new Uint8Array(bytes),
    fitYuv: (image: object, longest: number, videoRange: boolean) => ({
      ...image,
      height: longest,
      uv: { ...Reflect.get(image, 'uv'), videoRange },
    }),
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
      return {
        clearRect() {},
        drawImage() {},
        // Slow enough to show in `copyMs`.
        getImageData() {
          reads++
          Bun.sleepSync(1)
          return { data: [] }
        },
      }
    }
  },
}
const saved = Object.fromEntries(
  [...Object.keys(globals), 'onmessage', 'crossOriginIsolated', 'name'].map((k) => [
    k,
    Reflect.get(globalThis, k),
  ]),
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
const configure = (id: number, name: string, threads = 2, second?: string) =>
  send({
    type: 'configure',
    id,
    model: { outputName: name, threads } as DetectorModel,
    modelUrl: name,
    files: { coreWasm: 'core', ortWasm: 'ort' },
    fallback: second
      ? { model: { outputName: second } as DetectorModel, modelPath: second, afterMisses: 1 }
      : undefined,
  })
/** Asks for a detection that started `agoMs` ago. */
const detect = (id: number, agoMs = 0) =>
  send({
    type: 'detect',
    id,
    keep: undefined,
    startedAt: performance.timeOrigin + performance.now() - agoMs,
    image: { width: 1, height: 1, close() {} } as unknown as ImageBitmap,
    crop: undefined,
  })
/** The answer to request `id`, or undefined when there is none yet. */
async function answer(id: number) {
  await Bun.sleep(5)
  return posted.find((m) => m.type === 'reply' && m.id === id)
}

test('an image to straighten before any model has loaded is closed, not kept', async () => {
  let closed = 0
  const image = { width: 1, height: 1, close: () => closed++ } as unknown as ImageBitmap
  const corner = { x: 0, y: 0 }
  const quad: Quad = [corner, corner, corner, corner]
  send({ type: 'warp', id: 100, image, keep: undefined, quad, filter: 'color' })
  expect(await answer(100)).toMatchObject({ error: NOT_LOADED })
  expect(closed).toBe(1)
})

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

test('a second model is created after the first, and both go when another replaces them', async () => {
  configure(40, 'main', 2, 'second')
  expect(await answer(40)).toMatchObject({ value: { coreVersion: 'test' } })
  expect(mostCreating).toBe(1)
  configure(41, 'next')
  await answer(41)
  expect(released.slice(-2)).toEqual(['main', 'second'])
})

test("a detection's total counts from its start, with the waits and the reading", async () => {
  configure(6, 'c')
  await answer(6)
  detect(7, 100)
  const reply = (await answer(7)) as { value: FrameResult }
  const { copyMs, totalMs } = reply.value.timings
  expect(copyMs).toBeGreaterThan(0.5)
  expect(totalMs).toBeGreaterThanOrEqual(100 + copyMs)
  expect(totalMs).toBeLessThan(1000)
})

test('an image sent with a number is read once, until it is forgotten', async () => {
  configure(20, 'f')
  await answer(20)
  reads = 0
  let closed = 0
  const image = { width: 1, height: 1, close: () => closed++ } as unknown as ImageBitmap
  const request = { type: 'detect', startedAt: 0, crop: undefined, keep: 1 } as const
  send({ ...request, id: 21, image })
  send({ ...request, id: 22, image: null })
  expect(await answer(22)).toMatchObject({ value: { found: true, timings: { copyMs: 0 } } })
  // Sent again after a failed call: closed, not read.
  send({ ...request, id: 23, image })
  expect(await answer(23)).toMatchObject({ value: { found: true } })
  expect([reads, closed]).toEqual([1, 2])
  send({ type: 'forget', keep: 1 })
  send({ ...request, id: 24, image: null })
  expect(await answer(24)).toMatchObject({ value: { found: false, error: expect.any(String) } })
})

/** The result of a camera frame with these members. */
async function lookAt(members: object) {
  posted.length = 0
  let closed = 0
  const frame = { close: () => closed++, ...members } as unknown as VideoFrame
  const visible = { x: 0, y: 0, w: 1, h: 1 }
  send({ type: 'frame', frame, timestampMs: 0, startedAt: 0, visible })
  await Bun.sleep(5)
  // A frame left open keeps its buffer from the camera, which has few.
  expect(closed).toBe(1)
  return posted.find((m) => m.type === 'frame')?.result
}

test('a camera frame is looked at with its long side at 1280, and tells its own size', async () => {
  configure(30, 'g')
  await answer(30)
  const look = (displayWidth: number, displayHeight: number) =>
    lookAt({ displayWidth, displayHeight })
  expect(await look(1440, 1920)).toMatchObject({
    lookedAt: [960, 1280],
    frame: { width: 1440, height: 1920, rotation: 0 },
  })
  expect(await look(1920, 1080)).toMatchObject({ lookedAt: [1280, 720] })
  // Never enlarged.
  expect(await look(640, 480)).toMatchObject({ lookedAt: [640, 480] })
})

test("a camera frame's own planes are read where the core can convert them, else it is drawn", async () => {
  configure(31, 'planes')
  await answer(31)
  const plane = (offset: number, stride: number) => ({ offset, stride })
  const nv12 = {
    format: 'NV12',
    colorSpace: { matrix: 'smpte170m', fullRange: false },
    visibleRect: { width: 1440, height: 1920 },
    displayWidth: 1440,
    displayHeight: 1920,
    allocationSize: () => 8,
    copyTo: async () => [plane(0, 1440), plane(100, 1440)],
  }
  expect(await lookAt(nv12)).toMatchObject({
    planes: { u: 100, v: 101, stride: 1440, step: 2, videoRange: true },
    frame: { width: 1440, height: 1920 },
  })
  const i420 = {
    ...nv12,
    format: 'I420',
    colorSpace: { matrix: 'bt470bg', fullRange: true },
    copyTo: async () => [plane(0, 1440), plane(100, 720), plane(200, 720)],
  }
  expect(await lookAt(i420)).toMatchObject({
    planes: { u: 100, v: 200, stride: 720, step: 1, videoRange: false },
  })
  const drawn = { lookedAt: [960, 1280], planes: undefined }
  for (const other of [
    { format: 'BGRX' },
    // Opaque: a frame only the GPU can read.
    { format: null },
    { colorSpace: { matrix: 'bt709', fullRange: false } },
    { rotation: 90 },
    { flip: true },
    { visibleRect: { width: 1920, height: 1440 } },
    { copyTo: () => Promise.reject(new Error('not readable')) },
  ]) {
    expect(await lookAt({ ...nv12, ...other })).toMatchObject(drawn)
  }
})

test('the model runs on the threads asked for only on a cross-origin isolated page', async () => {
  configure(8, 'd')
  expect(await answer(8)).toMatchObject({ value: {} })
  expect(ortEnv.wasm.numThreads).toBe(1)
  Reflect.set(globalThis, 'crossOriginIsolated', true)
  configure(9, 'e', 3)
  expect(await answer(9)).toMatchObject({ value: {} })
  expect(ortEnv.wasm.numThreads).toBe(3)
})

test("the script loaded as one of ONNX Runtime's threads leaves its onmessage alone", async () => {
  const ofOnnxRuntime = () => {}
  Object.assign(globalThis, { name: 'em-pthread-1', onmessage: ofOnnxRuntime })
  // The query makes it another module: the script runs again, as in a thread's worker.
  const script = './worker?thread'
  await import(script)
  expect(globalThis.onmessage).toBe(ofOnnxRuntime)
})
