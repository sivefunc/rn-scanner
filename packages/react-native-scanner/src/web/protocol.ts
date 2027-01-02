// Messages between the web detector (detector.web.ts, main thread) and its worker (worker.ts).
// Images cross as transferred `ImageBitmap`s or `VideoFrame`s, so the main thread never reads pixels
// into JavaScript; the worker closes them.

import type { WebFiles } from '../detectorModel'
import type { LoadedFile } from '../diagnostics'
import type { DetectorFallback, DetectorModel, FrameResult, PageFilter, Quad, Rect } from '../types'

/**
 * A moment both threads can compare, milliseconds: `performance.timeOrigin + performance.now()`.
 * Each thread's `performance.now()` counts from its own start, and `timeOrigin` is that start on a
 * clock they share (https://www.w3.org/TR/hr-time-3/#sec-time-origin).
 */
export type SharedTime = number

/**
 * The image of a request. With `keep` the worker keeps its pixels under that number until `forget`: the
 * requests after the first name it and send no image.
 */
export interface RequestImage {
  readonly image: ImageBitmap | null
  readonly keep: number | undefined
}

/** What the main thread asks of the worker. Requests with an `id` get one `Reply` each. */
export type WorkerRequest =
  | {
      readonly type: 'configure'
      readonly id: number
      readonly model: DetectorModel
      /** Absolute URL of the `.onnx` file (the worker has no base URL); `files` are absolute too. */
      readonly modelUrl: string
      /** `ortWasm`: the file of the ONNX Runtime build this worker's script has. */
      readonly files: Pick<WebFiles, 'coreWasm' | 'ortWasm'>
      /** The fallback model, its `modelPath` an absolute URL; none when unset. */
      readonly fallback: DetectorFallback | undefined
    }
  | {
      /** A camera frame; answered with a `FrameMessage`, also when it fails. */
      readonly type: 'frame'
      readonly frame: VideoFrame | ImageBitmap
      readonly timestampMs: number
      readonly startedAt: SharedTime
      readonly visible: Rect
    }
  | (RequestImage & {
      readonly type: 'detect'
      readonly id: number
      readonly startedAt: SharedTime
      readonly crop: Rect | undefined
    })
  | (RequestImage & {
      readonly type: 'warp'
      readonly id: number
      readonly quad: Quad
      readonly filter: PageFilter
    })
  | { readonly type: 'forget'; readonly keep: number }

/** What `configure` resolves to. */
export interface Configured {
  /** Version of the C++ core in `core.wasm`. */
  readonly coreVersion: string
  /** The ONNX Runtime execution provider the model runs on (the main model, with a fallback). */
  readonly backend: 'webgpu' | 'wasm'
  /** Why it does not run with WebGPU although the browser has it. */
  readonly slowerBecause?: string
  readonly files: readonly LoadedFile[]
}

/** The answer to a request with an `id`: its value, or why it failed. */
export interface Reply {
  readonly type: 'reply'
  readonly id: number
  readonly value?: unknown
  /** Of a `configure`, with its code (`withCode` in errors.ts). */
  readonly error?: string
}

/** The result of a camera frame. */
export interface FrameMessage {
  readonly type: 'frame'
  readonly result: FrameResult
}

/** What the worker posts back. */
export type WorkerMessage = Reply | FrameMessage
