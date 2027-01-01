// The web detector's worker: the WebAssembly core and ONNX Runtime Web, off the main thread. It
// reads the pixels of the frames and images it is sent and runs the pipeline of engine.ts on
// them. `bun run web:build` bundles it into one ES module per build of ONNX
// Runtime (scripts/build-worker.ts); detector.web.ts starts one of them as a module worker.
//
// Requests run one at a time, in the order they arrive: ONNX Runtime runs one session call at a
// time, and the core's buffers are shared. Only the downloads of a `configure` run beside them, so
// the model loaded before keeps detecting however long they take.

import * as ort from 'onnxruntime-web'
import factory from '../../wasm/core.js'
import type { LoadedFile } from '../diagnostics'
import { coded, messageOf, scannerError, withCode } from '../errors'
import { NOT_LOADED } from '../resultError'
import type { DetectorModel, FrameResult } from '../types'
import { instantiateCore, type YuvPixels } from './core'
import { download, downloaded } from './download'
import {
  checkModelShapes,
  createEngine,
  type Engine,
  failure,
  outputNames,
  type Pixels,
  type RunModel,
} from './engine'
import { compileWasm, startFromModule } from './ortWasm'
import type { Configured, RequestImage, SharedTime, WorkerMessage, WorkerRequest } from './protocol'

let engine: Engine | null = null
// The ONNX Runtime sessions behind `engine`: the model's, and the fallback's if any. Their
// WebAssembly memory and WebGPU buffers are not garbage-collected: sessions that newer models
// replace are released explicitly.
let current: { release(): Promise<void> }[] = []
// ONNX Runtime's compiled WebAssembly once it has started: it starts once per worker, so later models
// need neither the file nor another compilation.
let ortModule: WebAssembly.Module | null = null
let queue: Promise<unknown> = Promise.resolve()
// The id of the newest configure request that has arrived, set as it arrives: a configure that a
// newer one has superseded neither loads nor replaces `engine`, as native's LoadGate
// (HybridDocumentDetector.cpp). Ids grow with each request of the detector.
let newestConfigure = 0
// Stops the downloads of the newest configure when another one supersedes it.
let downloads = new AbortController()
const SUPERSEDED = 'superseded by a later configure() or release()'

// One canvas for every image, resized when the size changes. Drawing into a 2D canvas and reading
// it back is the way to get RGBA pixels from a VideoFrame or an ImageBitmap that every browser
// supports (VideoFrame.copyTo converts to RGBA only in some). `getImageData` returns a new array
// each time: the one allocation per frame the browser does not let us avoid.
let canvas: OffscreenCanvas | null = null
let context: OffscreenCanvasRenderingContext2D | null = null

/**
 * The longest side at which camera frames are looked at, pixels: the size iOS and Android give their
 * detector. A larger video, whose frames a capture keeps, costs a detection no more pixels to read, and
 * the sharpness limits of `quality`, which depend on the scale, keep their meaning.
 */
const LIVE_LONG_SIDE = 1280

const sizeOf = (source: VideoFrame | ImageBitmap) =>
  'displayWidth' in source
    ? { width: source.displayWidth, height: source.displayHeight }
    : { width: source.width, height: source.height }

/**
 * The RGBA pixels of `source`, upright as displayed, shrunk so that no side is longer than `longest`.
 * Closes `source`.
 */
function readPixels(source: VideoFrame | ImageBitmap, longest: number): Pixels {
  try {
    const whole = sizeOf(source)
    const scale = Math.min(1, longest / Math.max(whole.width, whole.height))
    const width = Math.round(whole.width * scale)
    const height = Math.round(whole.height * scale)
    if (!canvas) {
      canvas = new OffscreenCanvas(width, height)
      // Not `willReadFrequently`, which keeps the canvas off the GPU: on a budget phone, drawing and
      // reading a 1440x1920 camera frame shrunk to 960x1280 then took 116 ms instead of 37, and a
      // 1920x2560 photo 160 ms instead of 71. Said outright: left out, Chrome turns to it by itself.
      context = canvas.getContext('2d', { willReadFrequently: false })
    } else if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width
      canvas.height = height
    }
    if (!context) throw new Error('this browser gives no 2D canvas in a worker')
    // A resize clears the canvas, but an image of the same size would be drawn over the previous
    // one, which shows through its transparent pixels.
    context.clearRect(0, 0, width, height)
    context.drawImage(source, 0, 0, width, height)
    return { data: context.getImageData(0, 0, width, height).data, width, height }
  } finally {
    source.close()
  }
}

/** The pixels of `source` (`readPixels`) and how long reading them took, milliseconds. */
function timedPixels(
  source: VideoFrame | ImageBitmap,
  longest = Number.POSITIVE_INFINITY,
): { pixels: Pixels; copyMs: number } {
  const start = performance.now()
  const pixels = readPixels(source, longest)
  return { pixels, copyMs: performance.now() - start }
}

/**
 * The pixels of a camera frame as the camera gives them, in the core's memory, or null when this frame has
 * to be drawn and read as RGBA (`readPixels`): a browser that shows no planes (Safari gives other formats,
 * an `ImageBitmap` has none), a turned or stretched frame, or colors the core does not convert.
 *
 * It saves the conversion to RGBA and two copies. Does not close `frame`.
 */
async function readYuv(frame: VideoFrame | ImageBitmap, to: Engine): Promise<YuvPixels | null> {
  if (!('copyTo' in frame)) return null
  const { format, colorSpace, visibleRect, displayWidth: width, displayHeight: height } = frame
  // `rotation` and `flip` are of 2025: a browser without them gives no frame that needs them.
  const { rotation = 0, flip = false } = frame as { rotation?: number; flip?: boolean }
  const upright = rotation === 0 && !flip
  const unscaled = visibleRect?.width === width && visibleRect.height === height
  const bt601 = colorSpace.matrix === 'smpte170m' || colorSpace.matrix === 'bt470bg'
  if (!upright || !unscaled || !bt601 || (format !== 'I420' && format !== 'NV12')) return null
  const [y, u, v] = await frame.copyTo(to.yuvMemory(frame.allocationSize()))
  if (!y || !u) return null
  // NV12: one plane with a Cb and a Cr sample in turns.
  const uv = v
    ? ({ u: u.offset, v: v.offset, stride: u.stride, step: 1 } as const)
    : ({ u: u.offset, v: u.offset + 1, stride: u.stride, step: 2 } as const)
  return to.fitYuv({ width, height, y, uv }, LIVE_LONG_SIDE, colorSpace.fullRange !== true)
}

/** A camera frame's pixels, its own where they can be read, and how long that took. Closes `frame`. */
async function framePixels(
  frame: VideoFrame | ImageBitmap,
): Promise<{ pixels: Pixels | YuvPixels; copyMs: number }> {
  const start = performance.now()
  // A frame that says it has planes may still not give them: it is drawn then.
  const yuv = engine ? await readYuv(frame, engine).catch(() => null) : null
  if (!yuv) return timedPixels(frame, LIVE_LONG_SIDE)
  frame.close()
  return { pixels: yuv, copyMs: performance.now() - start }
}

// The pixels of the images sent with `keep`: reading a 5 megapixel photo took a budget phone 160 ms, and
// a capture both searches it and straightens it.
const kept = new Map<number, Pixels>()

/** The pixels of a request's image, as `timedPixels`; those kept from an earlier request take no time. */
function requestPixels({ image, keep }: RequestImage): { pixels: Pixels; copyMs: number } {
  const known = keep === undefined ? undefined : kept.get(keep)
  if (known) {
    // Sent again after a call that failed once the pixels were read.
    image?.close()
    return { pixels: known, copyMs: 0 }
  }
  if (!image) throw new Error('the image is not kept any more')
  const read = timedPixels(image)
  if (keep !== undefined) kept.set(keep, read.pixels)
  return read
}

/** Runs `f` after the requests before it; the ones after it wait until it settles. */
function inTurn<T>(f: () => Promise<T>): Promise<T> {
  const run = queue.then(f)
  queue = run.catch(() => {})
  return run
}

async function fetchBytes(url: string, signal: AbortSignal): Promise<ArrayBuffer> {
  return (await download(url, { signal })).arrayBuffer()
}

/**
 * Threads for ONNX Runtime's WebAssembly: the `wanted` ones where the browser allows them, else one.
 * They share memory, which needs a cross-origin isolated page (two response headers, see the README),
 * and this worker has to start them: Safari isolates pages since 15.2 but lets a worker start others
 * only since 16.4 (MDN).
 */
function wasmThreads(wanted: number): number {
  return self.crossOriginIsolated && typeof Worker !== 'undefined' ? wanted : 1
}

/**
 * An ONNX Runtime session for the model: WebGPU when the browser has it and the model runs on
 * it, else WebAssembly (SIMD). The build without WebGPU, for browsers without it, refuses the first.
 */
async function createSession(modelBytes: Uint8Array) {
  const backends = 'gpu' in navigator ? (['webgpu', 'wasm'] as const) : (['wasm'] as const)
  let slowerBecause: string | undefined
  let lastError: unknown
  for (const backend of backends) {
    try {
      const session = await ort.InferenceSession.create(modelBytes, {
        executionProviders: [backend],
        graphOptimizationLevel: 'all',
      })
      return { session, backend, slowerBecause }
    } catch (e) {
      slowerBecause = messageOf(e)
      lastError = e
    }
  }
  throw scannerError(lastError, 'model-open')
}

/** `RunModel` of the engine for `session`: feeds the input, reads the outputs `model` names. */
function runOf(session: ort.InferenceSession, model: DetectorModel): RunModel {
  const { inputName } = model
  const names = outputNames(model)
  return async (input, dims) => {
    const outputs = await session.run({ [inputName]: new ort.Tensor('float32', input, dims) })
    const result: Record<string, Float32Array> = {}
    for (const name of names) {
      const data = outputs[name]?.data
      if (!(data instanceof Float32Array)) throw new Error(`no float output '${name}'`)
      result[name] = data
    }
    return result
  }
}

type ConfigureRequest = Extract<WorkerRequest, { type: 'configure' }>
type Downloads = Awaited<ReturnType<typeof downloadAll>>

/** The files of a `configure`; rejects when `signal` aborts. */
function downloadAll({ modelUrl, files, fallback }: ConfigureRequest, signal: AbortSignal) {
  // ONNX Runtime's build imported above inlines its JavaScript glue; its .wasm is fetched and compiled
  // here and handed over, so it never resolves a path of its own (against `import.meta.url`, a `blob:`
  // URL here), and a download that fails can be tried again with another `configure`.
  return Promise.all([
    ortModule ?? compileWasm(files.ortWasm, signal),
    fetchBytes(files.coreWasm, signal),
    fetchBytes(modelUrl, signal),
    // The second model is fetched and loaded only when a fallback is set: it costs its memory.
    fallback ? fetchBytes(fallback.modelPath, signal) : null,
  ])
}

/** Makes the sessions and the engine of a `configure` and replaces the previous ones. In turn. */
async function load(
  { id, model, fallback }: ConfigureRequest,
  [ortCompiled, coreWasm, modelBytes, fallbackBytes]: Downloads,
  files: readonly LoadedFile[],
): Promise<Configured> {
  if (id !== newestConfigure) throw new Error(SUPERSEDED)
  // Read once, when the first model starts ONNX Runtime: a later model in this worker keeps it.
  ort.env.wasm.numThreads = wasmThreads(model.threads)
  if (!ortModule) {
    ortModule = ortCompiled
    startFromModule(ort.env.wasm, ortModule)
  }
  const core = await coded('wasm-failed', () => instantiateCore(factory, coreWasm))
  const sessions: ort.InferenceSession[] = []
  let next: Engine
  let ran: Pick<Configured, 'backend' | 'slowerBecause'>
  try {
    // One after the other: the build for JavaScript Promise Integration never finishes two at once
    // (1.31.1, https://github.com/sivefunc/rn-scanner/pull/58).
    const main = await createSession(new Uint8Array(modelBytes))
    sessions.push(main.session)
    const second = fallbackBytes ? await createSession(new Uint8Array(fallbackBytes)) : null
    if (second) sessions.push(second.session)
    await coded('model-unusable', () => {
      checkModelShapes(model, main.session.inputMetadata, main.session.outputMetadata)
      if (fallback && second) {
        const { inputMetadata, outputMetadata } = second.session
        checkModelShapes(fallback.model, inputMetadata, outputMetadata)
      }
    })
    if (id !== newestConfigure) throw new Error(SUPERSEDED)
    // Built before anything is replaced: when it throws, the new sessions are released and the
    // previous engine keeps running.
    next = createEngine(
      core,
      model,
      runOf(main.session, model),
      fallback && second
        ? {
            model: fallback.model,
            run: runOf(second.session, fallback.model),
            afterMisses: fallback.afterMisses,
          }
        : undefined,
    )
    const { backend, slowerBecause } = main
    ran = { backend, ...(slowerBecause === undefined ? {} : { slowerBecause }) }
  } catch (e) {
    await Promise.all(sessions.map((s) => s.release().catch(() => {})))
    throw e
  }
  const previous = current
  current = sessions
  engine = next
  // Requests run one at a time, so no detection is using the previous sessions now.
  await Promise.all(previous.map((s) => s.release().catch(() => {})))
  return { coreVersion: core.version, ...ran, files }
}

const post = (message: WorkerMessage, transfer: Transferable[] = []) =>
  self.postMessage(message, { transfer })

/** Downloads beside the other requests, then loads in turn. Answers the request. */
async function configure(request: ConfigureRequest): Promise<void> {
  const { id } = request
  newestConfigure = id
  downloads.abort()
  downloads = new AbortController()
  try {
    const first = ortModule === null
    const { modelUrl, files: urls, fallback } = request
    const contents = await downloadAll(request, downloads.signal)
    const files = [
      downloaded('model', modelUrl),
      downloaded('core', urls.coreWasm),
      first ? downloaded('onnxruntime', urls.ortWasm) : null,
      fallback ? downloaded('fallback', fallback.modelPath) : null,
    ].filter((file) => file !== null)
    post({ type: 'reply', id, value: await inTurn(() => load(request, contents, files)) })
  } catch (e) {
    post({
      type: 'reply',
      id,
      error: id === newestConfigure ? withCode(e, 'model-open') : SUPERSEDED,
    })
  }
}

/**
 * Gets the pixels to look at with `read` and runs `detect` on them. Never rejects: problems come back as an
 * error result. `copyMs` and `totalMs` are set here, because the engine sees neither the reading nor
 * what came before it: making the bitmap, and waiting for this thread and for its turn.
 */
async function detection<T extends { width: number; height: number }>(
  read: () => Promise<{ pixels: T; copyMs: number }>,
  timestampMs: number,
  startedAt: SharedTime,
  detect: (engine: Engine, pixels: T) => Promise<FrameResult>,
): Promise<FrameResult> {
  let copyMs = 0
  let result: FrameResult
  try {
    const source = await read()
    copyMs = source.copyMs
    result = engine
      ? await detect(engine, source.pixels)
      : failure(NOT_LOADED, info(source.pixels, timestampMs))
  } catch (e) {
    result = failure(messageOf(e), info(null, timestampMs))
  }
  const totalMs = performance.timeOrigin + performance.now() - startedAt
  return { ...result, timings: { ...result.timings, copyMs, totalMs } }
}

async function handle(request: Exclude<WorkerRequest, ConfigureRequest>): Promise<void> {
  switch (request.type) {
    case 'frame': {
      const { frame, visible, timestampMs, startedAt } = request
      // Before the frame is read, which closes it: the result tells the size of the frame, not ours.
      const size = sizeOf(frame)
      const result = await detection(
        () => framePixels(frame),
        timestampMs,
        startedAt,
        (e, pixels) => e.detectFrame(pixels, visible, timestampMs),
      )
      post({ type: 'frame', result: { ...result, frame: { ...result.frame, ...size } } })
      return
    }
    case 'detect': {
      const { id, crop, startedAt } = request
      const value = await detection(
        async () => requestPixels(request),
        0,
        startedAt,
        (e, pixels) => e.detectImage(pixels, crop),
      )
      post({ type: 'reply', id, value })
      return
    }
    case 'forget':
      kept.delete(request.keep)
      return
    case 'warp': {
      const { id, quad, filter } = request
      try {
        if (!engine) {
          request.image?.close()
          throw new Error(NOT_LOADED)
        }
        const { pixels, copyMs } = requestPixels(request)
        const warped = engine.warpImage(pixels, quad, filter)
        const value = { ...warped, timings: { ...warped.timings, copyMs } }
        post({ type: 'reply', id, value }, [value.buffer])
      } catch (e) {
        post({ type: 'reply', id, error: messageOf(e) })
      }
      return
    }
  }
}

/** The frame description of an image that could not be read or detected. */
function info(pixels: { width: number; height: number } | null, timestampMs: number) {
  return {
    width: pixels?.width ?? 0,
    height: pixels?.height ?? 0,
    timestampMs,
    rotation: 0,
    mirrored: false,
  }
}

// ONNX Runtime starts each extra thread as a worker named `em-pthread` from its own script's URL.
// Bundled here, that is this whole script: in a thread, `onmessage` is ONNX Runtime's, set by the
// import above, and replacing it would leave the first model waiting for the thread forever.
if (!self.name?.startsWith('em-pthread')) {
  self.onmessage = (event: MessageEvent<WorkerRequest>) => {
    const request = event.data
    if (request.type === 'configure') void configure(request)
    else void inTurn(() => handle(request))
  }
}
