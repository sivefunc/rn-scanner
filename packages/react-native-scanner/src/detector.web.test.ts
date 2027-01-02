/// <reference types="bun" />
// The web detector's main-thread side against a fake worker: configure's ordering and what a
// failed configure keeps, as native's HybridDocumentDetector (see its header).
import { afterAll, beforeAll, describe, expect, mock, test } from 'bun:test'
import { parseManifest } from './manifest'
import type { DetectorModel, FrameResult } from './types'
import * as ortBuild from './web/ortBuild.web'
import type { WorkerRequest } from './web/protocol'

/** What the server of the worker's scripts answers; each one is its own address. */
let serve = async (url: string) => new Response(url)
/** The scripts asked for. */
let asked: string[] = []

/** The fake worker of the detector under test: what it was sent, and a way to answer. */
let latestWorker: FakeWorker | null = null
const worker = (): FakeWorker => {
  if (!latestWorker) throw new Error('no worker was started')
  return latestWorker
}

class FakeWorker {
  onmessage: ((event: { data: unknown }) => void) | null = null
  onerror: ((event: unknown) => void) | null = null
  readonly sent: WorkerRequest[] = []
  constructor(readonly url: string) {
    // eslint-disable-next-line @typescript-eslint/no-this-alias -- the tests drive the instance
    latestWorker = this
  }
  /** Makes the next `postMessage` throw, as for a frame that cannot be transferred. */
  refuses = false
  postMessage(message: WorkerRequest) {
    if (this.refuses) throw new DOMException('cannot be cloned', 'DataCloneError')
    this.sent.push(message)
  }
  terminate() {}
  /** Answers request `id` the way worker.ts does. */
  reply(id: number, value: unknown, error?: string) {
    this.onmessage?.({
      data: error === undefined ? { type: 'reply', id, value } : { type: 'reply', id, error },
    })
  }
  configureIds() {
    return this.sent.flatMap((m) => (m.type === 'configure' ? [m.id] : []))
  }
}

const saved = {
  Worker: globalThis.Worker,
  location: globalThis.location,
  createImageBitmap: globalThis.createImageBitmap,
  fetch: globalThis.fetch,
}
beforeAll(() => {
  Object.assign(globalThis, {
    Worker: FakeWorker,
    location: { href: 'https://example.test/' },
    createImageBitmap: async () => {
      throw new Error('broken image')
    },
    fetch: (url: string) => {
      asked.push(url)
      return serve(url)
    },
  })
})
afterAll(() => {
  Object.assign(globalThis, saved)
})

const MODEL = {} as DetectorModel
const FILES = {
  coreWasm: 'core.wasm',
  ortWasm: 'ort.wasm',
  ortWasmJspi: 'jspi.wasm',
  ortWasmCpu: 'cpu.wasm',
  worker: 'worker.txt',
  workerJspi: 'worker-jspi.txt',
  workerCpu: 'worker-cpu.txt',
}
const frame = () => ({ close() {} }) as unknown as ImageBitmap
const settle = () => new Promise((r) => setTimeout(r, 5))

async function detector() {
  const { createDocumentDetector } = await import('./detector.web')
  return createDocumentDetector()
}

describe('WebDocumentDetector.configure', () => {
  test('a worker the browser does not let start is the worker, not the model', async () => {
    const d = await detector()
    Object.assign(globalThis, {
      Worker: class {
        constructor() {
          throw new DOMException('blocked by the policy', 'SecurityError')
        }
      },
    })
    try {
      await expect(d.configure(MODEL, 'a.onnx', FILES)).rejects.toMatchObject({
        code: 'worker-failed',
      })
    } finally {
      Object.assign(globalThis, { Worker: FakeWorker })
    }
  })

  test('a failed configure keeps the model loaded before, which runs meanwhile', async () => {
    const d = await detector()
    const first = d.configure(MODEL, 'a.onnx', FILES)
    await settle()
    const [a = 0] = worker().configureIds()
    worker().reply(a, { coreVersion: '1', backend: 'wasm' })
    await first
    const second = d.configure(MODEL, 'b.onnx', FILES)
    await settle()
    // While the new model loads, frames still go to the worker's current one.
    expect(d.enqueue(frame())).toBe(true)
    worker().onmessage?.({ data: { type: 'frame', result: {} } })
    const [, b = 0] = worker().configureIds()
    worker().reply(b, undefined, 'cannot fetch b.onnx: HTTP 404')
    await expect(second).rejects.toThrow('HTTP 404')
    expect(d.enqueue(frame())).toBe(true)
    expect(d.coreVersion).toBe('1')
    expect(d.backend).toBe('wasm')
  })

  test('overlapping configures: the superseded one rejects and changes nothing', async () => {
    const d = await detector()
    const first = d.configure(MODEL, 'a.onnx', FILES)
    const second = d.configure(MODEL, 'b.onnx', FILES)
    await settle()
    const [a = 0, b = 0] = worker().configureIds()
    // The worker refuses the older one (worker.ts), then loads the newer one.
    worker().reply(a, undefined, 'superseded by a later configure() or release()')
    await expect(first).rejects.toThrow('superseded')
    expect(d.enqueue(frame())).toBe(false)
    expect(d.backend).toBeNull()
    worker().reply(b, { coreVersion: '1', backend: 'webgpu' })
    await second
    expect(d.backend).toBe('webgpu')
    expect(d.enqueue(frame())).toBe(true)
  })

  test('release rejects a configure in flight and nothing is loaded after it', async () => {
    const d = await detector()
    const first = d.configure(MODEL, 'a.onnx', FILES)
    await settle()
    const w = worker()
    d.release()
    await expect(first).rejects.toThrow('released')
    w.reply(w.configureIds()[0] ?? 0, { coreVersion: '1', backend: 'wasm' })
    await settle()
    expect(d.enqueue(frame())).toBe(false)
    expect(d.backend).toBeNull()
  })
})

describe('the ONNX Runtime build', () => {
  // A copy: the mock changes the module itself.
  const own = { ...ortBuild }
  afterAll(() => {
    mock.module('./web/ortBuild.web', () => own)
  })
  const AT = 'https://example.test/'
  type Module = typeof import('./detector.web')
  type Detector = ReturnType<Module['createDocumentDetector']>
  /** Runs `f` with a detector of another page, `page`, where `navigator.gpu` is `gpu`. */
  const onPage = async <T>(page: string, gpu: unknown, f: (d: Detector) => Promise<T>) => {
    Object.defineProperty(navigator, 'gpu', { value: gpu, configurable: true })
    try {
      // Other instances of the two modules that remember something for a whole page.
      const fresh = await import(`./web/ortBuild.web?${page}`)
      mock.module('./web/ortBuild.web', () => fresh)
      const module = (await import(`./detector.web?${page}`)) as Module
      return await f(module.createDocumentDetector())
    } finally {
      Reflect.deleteProperty(navigator, 'gpu')
    }
  }
  /** The scripts a page asks for, and the file of ONNX Runtime its worker gets. */
  const build = (page: string, gpu: unknown) =>
    onPage(page, gpu, async (d) => {
      asked = []
      const configured = d.configure(MODEL, 'a.onnx', FILES)
      await settle()
      const request = worker().sent[0]
      if (request?.type !== 'configure') throw new Error('no configure was sent')
      // The worker runs what the server sent.
      expect(await (await saved.fetch(worker().url)).text()).toBe(asked[0] ?? '')
      d.release()
      await expect(configured).rejects.toThrow('released')
      return [asked.join(), request.files.ortWasm]
    })

  test('with WebGPU only where the browser gives an adapter', async () => {
    const without = [`${AT}worker-cpu.txt`, `${AT}cpu.wasm`]
    expect(await build('none', undefined)).toEqual(without)
    expect(await build('left-out', { requestAdapter: async () => null })).toEqual(without)
    expect(await build('broken', { requestAdapter: () => Promise.reject(new Error()) })).toEqual(
      without,
    )
  })

  test('the smaller one with WebGPU where WebAssembly can wait for the GPU', async () => {
    const gpu = { requestAdapter: async () => ({}) }
    const own = Object.getOwnPropertyDescriptor(WebAssembly, 'Suspending')
    Reflect.deleteProperty(WebAssembly, 'Suspending')
    try {
      expect(await build('no-jspi', gpu)).toEqual([`${AT}worker.txt`, `${AT}ort.wasm`])
      Object.defineProperty(WebAssembly, 'Suspending', { value: class {}, configurable: true })
      expect(await build('jspi', gpu)).toEqual([`${AT}worker-jspi.txt`, `${AT}jspi.wasm`])
      // It is of no use without a GPU.
      const [script] = await build('jspi-only', undefined)
      expect(script).toBe(`${AT}worker-cpu.txt`)
    } finally {
      Reflect.deleteProperty(WebAssembly, 'Suspending')
      if (own) Object.defineProperty(WebAssembly, 'Suspending', own)
    }
  })

  test('a script that cannot be had fails the configure, and the next one asks again', async () => {
    await onPage('no-script', undefined, async (d) => {
      latestWorker = null
      asked = []
      const answer = serve
      serve = async () => new Response('', { status: 404 })
      try {
        await expect(d.configure(MODEL, 'a.onnx', FILES)).rejects.toThrow(
          'worker-cpu.txt: HTTP 404',
        )
        expect(latestWorker).toBeNull()
      } finally {
        serve = answer
      }
      const configured = d.configure(MODEL, 'a.onnx', FILES)
      await settle()
      worker().reply(worker().configureIds()[0] ?? 0, { coreVersion: '1', backend: 'wasm' })
      await configured
      expect(asked).toHaveLength(2)
      d.release()
    })
  })

  test('a release before the browser answers rejects at once, and no worker starts', async () => {
    latestWorker = null
    // Of a browser that never answers, and of one that answers as the detector is released.
    for (const [page, adapter] of [
      ['silent', new Promise(() => {})],
      ['late', Promise.resolve(null)],
    ] as const) {
      await onPage(page, { requestAdapter: () => adapter }, async (d) => {
        const configured = d.configure(MODEL, 'a.onnx', FILES)
        d.release()
        await expect(configured).rejects.toThrow('released')
        await settle()
        expect(latestWorker).toBeNull()
      })
    }
  })
})

test('a frame the worker cannot be given does not count as in flight', async () => {
  const d = await detector()
  const first = d.configure(MODEL, 'a.onnx', FILES)
  await settle()
  worker().reply(worker().configureIds()[0] ?? 0, { coreVersion: '1', backend: 'wasm' })
  await first
  worker().refuses = true
  expect(() => d.enqueue(frame())).toThrow('cannot be cloned')
  worker().refuses = false
  expect(d.busy).toBe(false)
  expect(d.enqueue(frame())).toBe(true)
})

test('a worker that fails while the camera runs reports it as a result', async () => {
  const d = await detector()
  const results: FrameResult[] = []
  d.setOnResult((r) => results.push(r))
  const first = d.configure(MODEL, 'a.onnx', FILES)
  await settle()
  worker().reply(worker().configureIds()[0] ?? 0, { coreVersion: '1', backend: 'wasm' })
  await first
  d.enqueue(frame())
  const failed = performance.now()
  worker().onerror?.({ preventDefault() {}, message: 'out of memory' })
  expect(results.map((r) => r.error)).toEqual([
    "react-native-scanner: the detector's worker failed: out of memory",
  ])
  // A time before the last frame's would read as a new camera session and re-arm auto-capture.
  expect(results[0]?.frame.timestampMs).toBeGreaterThanOrEqual(failed)
  expect(d.enqueue(frame())).toBe(false)
})

test('an image that cannot be read keeps when it started; one never tried has no start', async () => {
  const d = await detector()
  const before = await d.detectImage(frame())
  expect(before.timings.startMs).toBe(0)
  const first = d.configure(MODEL, 'a.onnx', FILES)
  await settle()
  worker().reply(worker().configureIds()[0] ?? 0, { coreVersion: '1', backend: 'wasm' })
  await first
  const asked = performance.now()
  const { error, timings } = await d.detectImage(frame())
  expect(error).toBe('broken image')
  expect(timings.startMs).toBeGreaterThanOrEqual(asked)
  expect(timings.startMs + timings.totalMs).toBeLessThanOrEqual(performance.now())
})

test('the web runs the models on one thread unless the app asks for more', async () => {
  const { loadDetector } = await import('./detector.web')
  const file = new URL('../../models/docaligner-fastvit-t8/manifest.json', import.meta.url)
  const manifest = parseManifest(await Bun.file(file).json())
  const threadsSent = async (options: { threads?: number }) => {
    const fallback = { manifest, modelPath: 'b.onnx' }
    const loading = loadDetector(manifest, 'a.onnx', {
      ...options,
      web: FILES,
      fallback,
    })
    await settle()
    const request = worker().sent[0]
    if (request?.type !== 'configure') throw new Error('no configure was sent')
    worker().reply(request.id, { coreVersion: '1', backend: 'wasm' })
    await loading
    return [request.model.threads, request.fallback?.model.threads]
  }
  expect(await threadsSent({})).toEqual([1, 1])
  expect(await threadsSent({ threads: 2 })).toEqual([2, 2])
})

test('a held image is sent once, and again only when the call that carried it failed', async () => {
  const d = await detector()
  const first = d.configure(MODEL, 'a.onnx', FILES)
  await settle()
  worker().reply(worker().configureIds()[0] ?? 0, { coreVersion: '1', backend: 'wasm' })
  await first
  const saved = globalThis.createImageBitmap
  Object.assign(globalThis, { createImageBitmap: async () => frame() })
  try {
    const held = d.hold(frame())
    /** Calls `detectImage` on it, answers with `error`, and gives what was sent. */
    const sent = async (error: string | undefined) => {
      const result = d.detectImage(held)
      await settle()
      const request = worker().sent.at(-1)
      if (request?.type !== 'detect') throw new Error('no detection was asked for')
      worker().reply(request.id, { found: false, error, timings: {} })
      await result
      return [request.image !== null, request.keep]
    }
    expect(await sent('broken')).toEqual([true, held.keep])
    expect(await sent(undefined)).toEqual([true, held.keep])
    expect(await sent(undefined)).toEqual([false, held.keep])
    // Camera frames wait until it is dropped.
    expect(d.busy).toBe(true)
    expect(d.enqueue(frame())).toBe(false)
    d.drop(held)
    expect(worker().sent.at(-1)).toEqual({ type: 'forget', keep: held.keep })
    expect(d.enqueue(frame())).toBe(true)
  } finally {
    Object.assign(globalThis, { createImageBitmap: saved })
  }
})
