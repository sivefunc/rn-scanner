// The web detector's worker: the WebAssembly core and ONNX Runtime Web, off the main thread. It
// reads the pixels of the frames and images it is sent and runs the pipeline of engine.ts on
// them. `bun run web:build` bundles it into one ES module (scripts/build-worker.ts), which
// detector.web.ts starts as a module worker.
//
// Requests run one at a time, in the order they arrive: ONNX Runtime runs one session call at a
// time, and the core's buffers are shared.

import * as ort from 'onnxruntime-web'
import factory from '../../wasm/core.js'
import type { DetectorModel, FrameResult } from '../types'
import { instantiateCore } from './core'
import {
  checkModelShapes,
  createEngine,
  type Engine,
  failure,
  outputNames,
  type Pixels,
} from './engine'
import type { Configured, WorkerMessage, WorkerRequest } from './protocol'

let engine: Engine | null = null
// The ONNX Runtime session behind `engine`. Its WebAssembly memory and WebGPU buffers are not
// garbage-collected: a session that a newer model replaces is released explicitly.
let current: { release(): Promise<void> } | null = null
let queue: Promise<void> = Promise.resolve()
// The id of the newest configure request that has arrived, set as it arrives (before the queue
// reaches it): a configure that a newer one has superseded neither loads nor replaces `engine`,
// as native's LoadGate (HybridDocumentDetector.cpp). Ids grow with each request of the detector.
let newestConfigure = 0
const SUPERSEDED = 'superseded by a later configure() or release()'

// One canvas for every image, resized when the size changes. Drawing into a 2D canvas and reading
// it back is the way to get RGBA pixels from a VideoFrame or an ImageBitmap that every browser
// supports (VideoFrame.copyTo converts to RGBA only in some). `getImageData` returns a new array
// each time: the one allocation per frame the browser does not let us avoid.
let canvas: OffscreenCanvas | null = null
let context: OffscreenCanvasRenderingContext2D | null = null

/** The RGBA pixels of `source`, upright as displayed. Closes `source`. */
function readPixels(source: VideoFrame | ImageBitmap): Pixels {
  try {
    const width = 'displayWidth' in source ? source.displayWidth : source.width
    const height = 'displayHeight' in source ? source.displayHeight : source.height
    if (!canvas) {
      canvas = new OffscreenCanvas(width, height)
      context = canvas.getContext('2d', { willReadFrequently: true })
    } else if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width
      canvas.height = height
    }
    if (!context) throw new Error('this browser gives no 2D canvas in a worker')
    // A resize clears the canvas, but an image of the same size would be drawn over the previous
    // one, which shows through its transparent pixels.
    context.clearRect(0, 0, width, height)
    context.drawImage(source, 0, 0)
    return { data: context.getImageData(0, 0, width, height).data, width, height }
  } finally {
    source.close()
  }
}

async function fetchBytes(url: string): Promise<ArrayBuffer> {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`cannot fetch ${url}: HTTP ${response.status}`)
  return response.arrayBuffer()
}

/**
 * An ONNX Runtime session for the model: WebGPU when the browser has it and the model runs on
 * it, else WebAssembly (SIMD). Both come from the same build of onnxruntime-web.
 */
async function createSession(modelBytes: Uint8Array) {
  const backends = 'gpu' in navigator ? (['webgpu', 'wasm'] as const) : (['wasm'] as const)
  let lastError: unknown
  for (const backend of backends) {
    try {
      const session = await ort.InferenceSession.create(modelBytes, {
        executionProviders: [backend],
        graphOptimizationLevel: 'all',
      })
      return { session, backend }
    } catch (e) {
      lastError = e
    }
  }
  throw lastError
}

async function configure(
  id: number,
  model: DetectorModel,
  modelUrl: string,
  files: { coreWasm: string; ortWasm: string },
): Promise<Configured> {
  if (id !== newestConfigure) throw new Error(SUPERSEDED)
  // One thread: more need SharedArrayBuffer (a cross-origin isolated page) and start workers
  // from ONNX Runtime's own script URL, which this worker (a `blob:` URL) does not have.
  ort.env.wasm.numThreads = 1
  // The build imported above inlines its JavaScript glue; its .wasm is fetched here and handed
  // over, so ONNX Runtime never resolves a path of its own (against `import.meta.url`, a `blob:`
  // URL here) and a server's MIME type for .wasm does not matter.
  const [ortWasm, coreWasm, modelBytes] = await Promise.all([
    fetchBytes(files.ortWasm),
    fetchBytes(files.coreWasm),
    fetchBytes(modelUrl),
  ])
  ort.env.wasm.wasmBinary = ortWasm
  // Unused while `wasmBinary` is set; explicit so a path is never derived from this worker's own
  // `blob:` location.
  ort.env.wasm.wasmPaths = { wasm: files.ortWasm }
  const [core, model$] = await Promise.all([
    instantiateCore(factory, coreWasm),
    createSession(new Uint8Array(modelBytes)),
  ])
  const { session, backend } = model$
  try {
    checkModelShapes(model, session.inputMetadata, session.outputMetadata)
    if (id !== newestConfigure) throw new Error(SUPERSEDED)
  } catch (e) {
    await session.release()
    throw e
  }
  const { inputName } = model
  const names = outputNames(model)
  const previous = current
  current = session
  engine = createEngine(core, model, async (input, dims) => {
    const outputs = await session.run({ [inputName]: new ort.Tensor('float32', input, dims) })
    const result: Record<string, Float32Array> = {}
    for (const name of names) {
      const data = outputs[name]?.data
      if (!(data instanceof Float32Array)) throw new Error(`no float output '${name}'`)
      result[name] = data
    }
    return result
  })
  // Requests run one at a time, so no detection is using the previous session now.
  await previous?.release().catch(() => {})
  return { coreVersion: core.version, backend }
}

const post = (message: WorkerMessage, transfer: Transferable[] = []) =>
  self.postMessage(message, { transfer })

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e))

async function handle(request: WorkerRequest): Promise<void> {
  switch (request.type) {
    case 'frame': {
      const { frame, visible, timestampMs } = request
      let result: FrameResult
      try {
        const pixels = readPixels(frame)
        result = engine
          ? await engine.detectFrame(pixels, visible, timestampMs)
          : failure('no model is loaded: call configure() first', info(pixels, timestampMs))
      } catch (e) {
        result = failure(messageOf(e), info(null, timestampMs))
      }
      post({ type: 'frame', result })
      return
    }
    case 'configure': {
      const { id, model, modelUrl, files } = request
      try {
        post({ type: 'reply', id, value: await configure(id, model, modelUrl, files) })
      } catch (e) {
        post({ type: 'reply', id, error: messageOf(e) })
      }
      return
    }
    case 'detect': {
      const { id, image, crop } = request
      try {
        const pixels = readPixels(image)
        const value = engine
          ? await engine.detectImage(pixels, crop)
          : failure('no model is loaded: call configure() first', info(pixels, 0))
        post({ type: 'reply', id, value })
      } catch (e) {
        post({ type: 'reply', id, value: failure(messageOf(e), info(null, 0)) })
      }
      return
    }
    case 'warp': {
      const { id, image, quad, filter } = request
      try {
        if (!engine) throw new Error('no model is loaded: call configure() first')
        const value = engine.warpImage(readPixels(image), quad, filter)
        post({ type: 'reply', id, value }, [value.buffer])
      } catch (e) {
        post({ type: 'reply', id, error: messageOf(e) })
      }
      return
    }
  }
}

/** The frame description of an image that could not be read or detected. */
function info(pixels: Pixels | null, timestampMs: number) {
  return {
    width: pixels?.width ?? 0,
    height: pixels?.height ?? 0,
    timestampMs,
    rotation: 0,
    mirrored: false,
  }
}

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const request = event.data
  if (request.type === 'configure') newestConfigure = request.id
  queue = queue.then(() => handle(request))
}
