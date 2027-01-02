// The document detector on the web: the same members as the native one, backed by a Web Worker
// that holds the WebAssembly core and ONNX Runtime Web (web/worker.ts). Images and frames are
// transferred to the worker as `ImageBitmap`s or `VideoFrame`s, never copied into JS arrays here.

import {
  type DetectorOptions,
  detectorFallback,
  detectorModel,
  type WebFiles,
} from './detectorModel'
import type { LoadedFile } from './diagnostics'
import { messageOf, ScannerError, scannerError } from './errors'
import { type LoadDetails, loadNames, observeLoad } from './loading'
import type { ModelManifest } from './manifest'
import { NOT_LOADED, RELEASED, WORKER_FAILED } from './resultError'
import type {
  DetectorFallback,
  DetectorModel,
  FrameInfo,
  FrameResult,
  PageFilter,
  Quad,
  Rect,
  WarpedImage,
} from './types'
import { connectionLost, download, downloaded } from './web/download'
import { failure } from './web/engine'
import { type OrtBuild, pickOrtBuild } from './web/ortBuild.web'
import { absoluteUrls } from './web/urls'
import type { Configured, RequestImage, WorkerMessage, WorkerRequest } from './web/protocol'

/** A still image the web detector reads: decoded, from an origin whose pixels the page may read. */
export type WebImage = ImageBitmap | HTMLImageElement

/** An image for several calls in a row, from `WebDocumentDetector.hold`. */
export interface HeldImage {
  readonly image: WebImage
  /** Its number in the worker. */
  readonly keep: number
  /** The worker known to have its pixels: null until a call has succeeded, and after `drop`. */
  holder: Worker | null
}

/** The worker's scripts as object URLs, by the address each came from: kept for the whole page. */
const workerUrls = new Map<string, Promise<string>>()

/**
 * Downloads the worker's script from `url` (a prebuilt file, see scripts/build-worker.ts), so the app's bundler
 * never reads ONNX Runtime Web: Metro rejects its dynamic `import()`. It starts from a `blob:` URL, because
 * a server sends a `.txt` with a type no browser runs, and may be on another origin. A page's Content
 * Security Policy must allow `worker-src blob:`.
 *
 * @throws (rejects) when it cannot be had; the next call tries again.
 */
function workerScript(url: string): Promise<string> {
  const kept = workerUrls.get(url)
  if (kept) return kept
  const script = download(url)
    .then((response) =>
      response.text().catch((e) => {
        throw connectionLost(url, e)
      }),
    )
    .then((code) => URL.createObjectURL(new Blob([code], { type: 'text/javascript' })))
    .catch((e) => {
      workerUrls.delete(url)
      throw e
    })
  workerUrls.set(url, script)
  return script
}

/**
 * `DetectorOptions.threads` on the web when the app does not set it. One, not two as on iOS and
 * Android: on a budget phone with two fast cores a photo often took 1.3 s instead of 0.4 s. In such a
 * run Chrome had one fast core and a slow one, and the thread on the slow one held the other back.
 */
export const WEB_DEFAULT_THREADS = 1

const WHOLE: Rect = { x: 0, y: 0, w: 1, h: 1 }
const NO_FRAME: FrameInfo = { width: 0, height: 0, timestampMs: 0, rotation: 0, mirrored: false }

/** A copy of `image` as an `ImageBitmap` to transfer; the caller's image stays usable. */
async function toBitmap(image: WebImage): Promise<ImageBitmap> {
  // createImageBitmap rejects an <img> that has not finished loading.
  if (typeof HTMLImageElement !== 'undefined' && image instanceof HTMLImageElement) {
    await image.decode()
  }
  return createImageBitmap(image)
}

/** What a request to `worker` sends of `image`: a copy, or only its number when `worker` has the pixels. */
async function toSend(image: WebImage | HeldImage, worker: Worker): Promise<RequestImage> {
  if (!('keep' in image)) return { image: await toBitmap(image), keep: undefined }
  const { keep, holder } = image
  return { image: holder === worker ? null : await toBitmap(image.image), keep }
}

const transferOf = ({ image }: RequestImage): Transferable[] => (image ? [image] : [])

/**
 * `result` with the time its detection started. Set here: the worker's `performance.now()` counts
 * from another origin than the page's.
 */
function withStart(result: FrameResult, startMs: number): FrameResult {
  return { ...result, timings: { ...result.timings, startMs } }
}

/**
 * The web document detector. Create it with `useDocumentDetector()` for a camera, or
 * `loadDetector()`. Detections run one at a time in its worker, in the order they were asked
 * for. Use it from the main thread.
 */
export class WebDocumentDetector {
  /** Version of the C++ core in `core.wasm`; empty until `configure` has resolved. */
  coreVersion = ''
  /**
   * Web only: the ONNX Runtime execution provider the model runs on, WebGPU when the browser has
   * it and the model runs there, else WebAssembly; null until `configure` has resolved.
   */
  backend: Configured['backend'] | null = null
  /** What the diagnostics tell of the latest `configure`; null until it has resolved. */
  loadDetails: LoadDetails | null = null

  private worker: Worker | null = null
  private configured = false
  private frameInFlight = false
  /** When the frame in flight was handed over: its result's `timings.startMs`. */
  private frameStartMs = 0
  private nextId = 1
  private nextKeep = 1
  /** The images held now. */
  private readonly held = new Set<HeldImage>()
  private readonly pending = new Map<
    number,
    { resolve: (value: unknown) => void; reject: (error: Error) => void }
  >()
  private onResult: ((result: FrameResult) => void) | null = null
  private visible: Rect = WHOLE

  /**
   * True while `enqueue` would drop a camera frame: another one is in the worker, or an image is held (see
   * `hold`).
   */
  get busy(): boolean {
    return this.frameInFlight || this.held.size > 0
  }

  /**
   * Starts the worker if needed, then loads the WebAssembly core and the model in it. Replaces
   * any model loaded before, which keeps working while this one downloads (detections wait only
   * while ONNX Runtime prepares it) and stays when this one fails, as on iOS and Android. Calls are
   * ordered: one superseded by a later `configure` before it finished stops downloading and rejects
   * without replacing anything (a `release` rejects it too).
   *
   * @param model     What the model expects, from its manifest (`loadDetector` builds it).
   * @param modelPath URL of the `.onnx` file; a relative URL is resolved against the page.
   * @param files     URLs of the detector's files (see `WebFiles`), resolved the same way.
   * @param fallback  A second model, loaded too, that runs when `model` finds nothing (see
   *                  `FallbackModel`); its URL is resolved the same way. None when unset.
   * @throws (rejects) when a file cannot be fetched or a model cannot be loaded.
   */
  async configure(
    model: DetectorModel,
    modelPath: string,
    files?: WebFiles,
    fallback?: DetectorFallback,
  ): Promise<void> {
    if (!files) {
      throw new ScannerError(
        'options-invalid',
        'react-native-scanner: on the web, pass the URLs of its files (options.web; in Expo, webFiles of @sivefunc/react-native-scanner/expo)',
      )
    }
    // The worker's `blob:` URL is no base for relative URLs: resolve them against the page here.
    const base = globalThis.location.href
    const { modelUrl, files: all } = absoluteUrls(modelPath, files, base)
    const second = fallback && { ...fallback, modelPath: new URL(fallback.modelPath, base).href }
    const id = this.nextId++
    const reply = new Promise<unknown>((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
    })
    // One answer for the whole page: the calls stay in order, and a worker never gets the other build's
    // file. Raced with the reply, which a `release` rejects: the browser may be slow to answer.
    const build = (await Promise.race([pickOrtBuild(), reply])) as OrtBuild
    const url = all[build.worker]
    const known = workerUrls.has(url)
    const script = await Promise.race([workerScript(url), reply]).catch((e) => {
      this.pending.delete(id)
      throw e
    })
    // Not when released since the script came: `reply` has rejected then.
    if (this.pending.has(id)) {
      this.worker ??= this.startWorker(script as string)
      const files = { coreWasm: all.coreWasm, ortWasm: all[build.wasm] }
      const request = { type: 'configure', id, model, modelUrl, files, fallback: second } as const
      this.worker.postMessage(request satisfies WorkerRequest)
    }
    const value = (await reply.catch((e) => {
      // Its code is written in the text that crossed from the worker.
      throw scannerError(e, 'model-open')
    })) as Configured
    // The worker replaces its model only for the newest configure and rejects the others, so a
    // reply that resolves is the model the worker now runs.
    this.coreVersion = value.coreVersion
    this.backend = value.backend
    const worker: LoadedFile | null = known ? null : downloaded('worker', url)
    this.loadDetails = {
      backend: value.backend,
      version: value.coreVersion,
      build: build.name,
      ...(build.gpu ? { gpu: build.gpu } : {}),
      ...(value.slowerBecause ? { slowerBecause: value.slowerBecause } : {}),
      files: worker ? [worker, ...value.files] : value.files,
    }
    this.configured = true
  }

  /**
   * Finds the document in a still image, in the worker. The image's pixels are taken as upright.
   * With a fallback model, the fallback runs on the same image when the main model finds nothing
   * (`fallback` of the result says which one answered). Never rejects: problems come back as `error`, also until `configure` has resolved and after
   * a `configure` that failed.
   *
   * @param image A decoded image (an `<img>` is awaited until it has loaded), or a held one.
   * @param crop  The part of the image fed to the model, normalized 0..1 (clamped to the image);
   *              default the whole image. The quad is still normalized in the whole image, and
   *              metrics are measured against the whole image.
   */
  async detectImage(image: WebImage | HeldImage, crop?: Rect): Promise<FrameResult> {
    // `configured` too: a worker that never loaded a model has no engine.
    const worker = this.worker
    if (!worker || !this.configured) {
      return failure(NOT_LOADED, NO_FRAME)
    }
    const startMs = performance.now()
    /** The error result of a detection that ended here, not in the worker. */
    const failed = (error: string) => {
      const result = failure(error, NO_FRAME)
      const totalMs = performance.now() - startMs
      return { ...result, timings: { ...result.timings, startMs, totalMs } }
    }
    try {
      const sent = await toSend(image, worker)
      // Released (or replaced) while the image was read: a request now would start a new worker.
      if (this.worker !== worker) {
        sent.image?.close()
        return failed(RELEASED)
      }
      const startedAt = performance.timeOrigin + startMs
      const request = { type: 'detect', id: 0, ...sent, startedAt, crop } as const
      const result = (await this.request(request, transferOf(sent))) as FrameResult
      if ('keep' in image && !result.error) image.holder = worker
      return withStart(result, startMs)
    } catch (e) {
      return failed(e instanceof Error ? e.message : String(e))
    }
  }

  /**
   * Cuts the quad out of a still image, straightens it and applies `filter`, in the worker. The
   * output is as large as the quad's longer opposite edges, in the image's pixels. Needs
   * `configure` to have run (the worker loads the core then).
   *
   * @param image  A decoded, upright image.
   * @param quad   Corners TL, TR, BR, BL of the page, normalized 0..1 in `image`, clockwise.
   * @param filter The look of the page.
   * @throws (rejects) when the image cannot be read or the quad is not valid.
   */
  async warpImage(
    image: WebImage | HeldImage,
    quad: Quad,
    filter: PageFilter,
  ): Promise<WarpedImage> {
    const worker = this.worker
    if (!worker) throw new Error(`react-native-scanner: ${NOT_LOADED}`)
    const sent = await toSend(image, worker)
    if (this.worker !== worker) {
      sent.image?.close()
      throw new Error(RELEASED)
    }
    const request = { type: 'warp', id: 0, ...sent, quad, filter } as const
    const warped = (await this.request(request, transferOf(sent))) as WarpedImage
    if ('keep' in image) image.holder = worker
    return warped
  }

  /**
   * `image` for several calls in a row, such as a capture's search and straightening: the worker reads
   * its pixels at the first call, which on a photo is much of what a call costs, and keeps them until
   * `drop`. The image must not change meanwhile. Until `drop` no camera frame is taken: the worker does one
   * thing at a time, and each call on the image would wait for the detection of a frame.
   */
  hold(image: WebImage): HeldImage {
    const held = { image, keep: this.nextKeep++, holder: null }
    this.held.add(held)
    return held
  }

  /** Frees the pixels the worker keeps of `held`, also when a call on it failed. */
  drop(held: HeldImage): void {
    const message: WorkerRequest = { type: 'forget', keep: held.keep }
    this.worker?.postMessage(message)
    held.holder = null
    this.held.delete(held)
  }

  /**
   * Hands a camera frame to the worker (transferred, so `frame` is unusable afterwards). The
   * frame is closed and dropped, and false returned, while the previous frame is still being
   * processed, before `configure` has finished, or after `release`. The result arrives through
   * `setOnResult`, stamped with the time of this call (`performance.now()`, milliseconds).
   */
  enqueue(frame: VideoFrame | ImageBitmap): boolean {
    const worker = this.worker
    if (!worker || !this.configured || this.busy) {
      frame.close()
      return false
    }
    this.frameStartMs = performance.now()
    const request: WorkerRequest = {
      type: 'frame',
      frame,
      timestampMs: this.frameStartMs,
      startedAt: performance.timeOrigin + this.frameStartMs,
      visible: this.visible,
    }
    worker.postMessage(request, [frame])
    // After the call: when it throws, no answer will come to clear this.
    this.frameInFlight = true
    return true
  }

  /** Sets the function that receives the result of every processed camera frame. */
  setOnResult(onResult: (result: FrameResult) => void): void {
    this.onResult = onResult
  }

  /**
   * Sets the part of the camera frame the user sees, normalized 0..1. Metrics are measured
   * against it, and models whose manifest says `crop: 'visible-preview'` see only this region.
   * Default: the whole frame.
   *
   * @throws when a value is not finite or the width or height is not positive.
   */
  setVisibleRegion(region: Rect): void {
    const { x, y, w, h } = region
    if (![x, y, w, h].every(Number.isFinite) || !(w > 0) || !(h > 0)) {
      throw new Error('the visible region needs finite values and a positive size')
    }
    this.visible = { x, y, w, h }
  }

  /**
   * Stops the worker and frees the model. Pending detections reject (`detectImage` resolves to
   * an error). `configure` may be called again afterwards.
   */
  release(): void {
    this.worker?.terminate()
    this.worker = null
    this.configured = false
    this.frameInFlight = false
    this.failAll(new Error(RELEASED))
  }

  private startWorker(script: string): Worker {
    let worker: Worker
    try {
      worker = new Worker(script, { type: 'module' })
    } catch (e) {
      throw new ScannerError('worker-failed', `${WORKER_FAILED}: ${messageOf(e)}`, e)
    }
    worker.onmessage = (event: MessageEvent<WorkerMessage>) => this.receive(event.data)
    // The worker catches the errors of its requests, so this is a failure of the worker itself
    // (its script did not load or start), after which it cannot run anything: it is dropped, and
    // the next `configure` starts a new one.
    worker.onerror = (event) => {
      event.preventDefault()
      if (this.worker !== worker) return
      worker.terminate()
      const running = this.configured
      this.worker = null
      this.configured = false
      this.frameInFlight = false
      const message = `${WORKER_FAILED}: ${event.message}`
      this.failAll(new ScannerError('worker-failed', message))
      // No call waits for a camera frame: without this result the camera would just stop finding pages.
      // Stamped as `enqueue` stamps frames: a time before the last one would reset the scanner.
      if (running)
        this.onResult?.(failure(message, { ...NO_FRAME, timestampMs: performance.now() }))
    }
    return worker
  }

  private request(message: WorkerRequest & { id: number }, transfer: Transferable[]) {
    const id = this.nextId++
    return new Promise<unknown>((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      this.worker?.postMessage({ ...message, id }, transfer)
    })
  }

  private receive(message: WorkerMessage): void {
    if (message.type === 'frame') {
      this.frameInFlight = false
      this.onResult?.(withStart(message.result, this.frameStartMs))
      return
    }
    const call = this.pending.get(message.id)
    if (!call) return
    this.pending.delete(message.id)
    if (message.error !== undefined) call.reject(new Error(message.error))
    else call.resolve(message.value)
  }

  private failAll(error: Error): void {
    for (const call of this.pending.values()) call.reject(error)
    this.pending.clear()
  }
}

/** Creates a web document detector with no model. Each call returns a new instance. */
export function createDocumentDetector(): WebDocumentDetector {
  return new WebDocumentDetector()
}

/** Loads a model into `detector` and reports it (`addDiagnosticsListener`). See `loadDetector`. */
export function loadInto(
  detector: WebDocumentDetector,
  manifest: ModelManifest,
  modelPath: string,
  options: DetectorOptions,
): Promise<void> {
  return observeLoad(loadNames(manifest, options.fallback), async () => {
    const all = { ...options, threads: options.threads ?? WEB_DEFAULT_THREADS }
    const model = detectorModel(manifest, all)
    await detector.configure(model, modelPath, options.web, detectorFallback(options.fallback, all))
    return detector.loadDetails as LoadDetails
  })
}

/**
 * Creates a web detector and loads a model into it, in a worker. Call `release()` on it when
 * done.
 *
 * @param manifest  The model's manifest; validated again with `parseManifest`.
 * @param modelPath URL of the model file.
 * @param options   `web` (required): the URLs of the WebAssembly files; threads and an optional
 *                  fallback model (see `DetectorOptions`).
 * @throws (rejects) ManifestError for an invalid manifest, ScannerError for what else fails.
 */
export async function loadDetector(
  manifest: ModelManifest,
  modelPath: string,
  options: DetectorOptions = {},
): Promise<WebDocumentDetector> {
  const detector = createDocumentDetector()
  try {
    await loadInto(detector, manifest, modelPath, options)
  } catch (e) {
    detector.release()
    throw e
  }
  return detector
}
