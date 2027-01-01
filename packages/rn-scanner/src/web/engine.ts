// The web detector's pipeline on RGBA pixels: the same steps, in the same order and with the same
// regions, as the native detector (HybridDocumentDetector.cpp `analyze` and `detect`), on the
// WebAssembly core. No DOM and no ONNX Runtime import: the worker (worker.ts) reads the pixels
// and runs the model, and tests run this in Bun on the fixture photo.

import { createFallbackPolicy } from '../logic/fallback'
import { EDGE_MARGIN } from '../logic/measure'
import { NO_DETECTION } from '../page'
import type {
  Detection,
  DetectionTimings,
  DetectorModel,
  FrameInfo,
  InputTransform,
  FrameResult,
  PageFilter,
  Quad,
  Rect,
  WarpedImage,
} from '../types'
import type { Core, YuvPixels } from './core'

/** An 8-bit RGBA image, rows packed (`width * 4` bytes), upright. */
export interface Pixels {
  readonly data: Uint8ClampedArray
  readonly width: number
  readonly height: number
}

/**
 * Runs the model on one input tensor and resolves to its outputs by name: at least those
 * `outputNames` lists (the heatmaps, four channels TL, TR, BR, BL of `outputHeight * outputWidth`
 * values; or the 8 corner values and the presence). Rejects on a runtime error.
 *
 * @param input The tensor `preprocessRgba` made.
 * @param dims  Its shape: `[1, 3, h, w]` (NCHW) or `[1, h, w, 3]` (NHWC).
 */
export type RunModel = (
  input: Float32Array,
  dims: readonly number[],
) => Promise<Readonly<Record<string, Float32Array>>>

/** Names of the model outputs the pipeline reads: the corners, then the presence if any. */
export function outputNames(model: DetectorModel): string[] {
  return modelShapes(model).outputs.map((o) => o.name)
}

/** The detection pipeline of a model, and of its fallback if any. Calls run one at a time (see `createEngine`). */
export interface Engine {
  /**
   * `detectImage` of the native detector: the model sees `crop` (default the whole image);
   * metrics and photometrics are about the whole image. Never rejects: problems come back as
   * `error`.
   */
  detectImage(image: Pixels, crop?: Rect): Promise<FrameResult>
  /**
   * A camera frame: metrics are measured against `visible` (the part the user sees), which the
   * model also sees alone when the manifest says `crop: 'visible-preview'`. Never rejects.
   */
  detectFrame(image: Pixels | YuvPixels, visible: Rect, timestampMs: number): Promise<FrameResult>
  /** `Core.yuvMemory` and `Core.fitYuv`, for a frame that `detectFrame` takes as `YuvPixels`. */
  yuvMemory(bytes: number): Uint8Array<ArrayBuffer>
  fitYuv(image: YuvPixels, longest: number, videoRange: boolean): YuvPixels
  /**
   * `warpImage` of the native detector: the quad cut out, straightened, made opaque and
   * enhanced with `filter`.
   *
   * @throws when the quad is not valid (not finite, not convex, or counter-clockwise).
   */
  warpImage(image: Pixels, quad: Quad, filter: PageFilter): WarpedImage
}

const WHOLE: Rect = { x: 0, y: 0, w: 1, h: 1 }

const isFiniteRect = (r: Rect) =>
  Number.isFinite(r.x) && Number.isFinite(r.y) && Number.isFinite(r.w) && Number.isFinite(r.h)

/** The part of `a` inside `b`; zero-sized when they do not overlap. */
function intersect(a: Rect, b: Rect): Rect {
  const x0 = Math.max(a.x, b.x)
  const y0 = Math.max(a.y, b.y)
  const x1 = Math.min(a.x + a.w, b.x + b.w)
  const y1 = Math.min(a.y + a.h, b.y + b.h)
  return { x: x0, y: y0, w: Math.max(0, x1 - x0), h: Math.max(0, y1 - y0) }
}

function boundingBox(quad: Quad): Rect {
  const xs = quad.map((p) => p.x)
  const ys = quad.map((p) => p.y)
  const x0 = Math.min(...xs)
  const y0 = Math.min(...ys)
  return { x: x0, y: y0, w: Math.max(...xs) - x0, h: Math.max(...ys) - y0 }
}

/** The frame description of an upright image. */
const frameOf = ({ width, height }: Pixels | YuvPixels, timestampMs: number): FrameInfo => ({
  width,
  height,
  timestampMs,
  rotation: 0,
  mirrored: false,
})

/** An error result, as the native detector's `failure`. */
export function failure(error: string, frame: FrameInfo, timings = NO_DETECTION): FrameResult {
  return {
    found: false,
    quad: null,
    confidence: 0,
    peaks: [],
    error,
    timings,
    photo: { brightness: 0, glare: 0, sharpness: 0 },
    metrics: null,
    frame,
    fallback: false,
  }
}

/** What `checkModelShapes` reads of ONNX Runtime's `inputMetadata` and `outputMetadata`. */
export interface TensorMetadata {
  readonly name: string
  /** Fixed sizes as numbers; a dynamic dimension is a string (symbolic) or -1. */
  readonly shape?: ReadonlyArray<number | string> | undefined
}

/** An output the pipeline reads and the shapes it accepts for it. */
export interface OutputShapes {
  readonly name: string
  /** The shapes the output may have; the first is the usual one. */
  readonly shapes: readonly (readonly number[])[]
}

/**
 * The tensor shapes `model` is fed and read with: the input, then each output of `outputNames`
 * with the shapes it may have (heatmaps `[1, 4, h, w]`; corner values `[1, 8]` or `[1, 4, 2]`;
 * presence `[1, 1]` or `[1]`). The native detector accepts the same (HybridDocumentDetector.cpp).
 */
export function modelShapes(model: DetectorModel): {
  input: number[]
  outputs: OutputShapes[]
} {
  const { input } = model
  const outputs: OutputShapes[] =
    model.outputKind === 'heatmap'
      ? [{ name: model.outputName, shapes: [[1, 4, model.outputHeight, model.outputWidth]] }]
      : [
          {
            name: model.outputName,
            shapes: [
              [1, 8],
              [1, 4, 2],
            ],
          },
          ...(model.presenceName === undefined
            ? []
            : [{ name: model.presenceName, shapes: [[1, 1], [1]] }]),
        ]
  return {
    input:
      input.layout === 'NCHW'
        ? [1, 3, input.height, input.width]
        : [1, input.height, input.width, 3],
    outputs,
  }
}

/**
 * Checks that the loaded model has the input and outputs `model` names, with a shape it gives
 * them (`modelShapes`); a dimension the model leaves dynamic matches any size, and so does an
 * input whose shape the model does not state. An output whose shape the model does not state is
 * refused: the native detector binds each output to one shape before running the model, and ONNX
 * Runtime fails a run whose output has another. The native detector checks the same when it loads
 * the model (OrtSession.cpp).
 *
 * @throws when a tensor is missing, an output does not state its shape, or a fixed dimension
 *   differs.
 */
export function checkModelShapes(
  model: DetectorModel,
  inputs: readonly TensorMetadata[],
  outputs: readonly TensorMetadata[],
): void {
  const expected = modelShapes(model)
  const check = (
    kind: string,
    all: readonly TensorMetadata[],
    name: string,
    wanted: readonly (readonly number[])[],
  ) => {
    const found = all.find((t) => t.name === name)
    if (!found) throw new Error(`the model has no ${kind} named '${name}'`)
    const shape = found.shape ?? []
    if (shape.length === 0) {
      if (kind === 'input') return
      throw new Error(
        `the model's output '${name}' does not state its shape; the manifest gives [${wanted[0]?.join(', ')}]`,
      )
    }
    const matches = (want: readonly number[]) =>
      shape.length === want.length &&
      shape.every((d, i) => typeof d !== 'number' || d < 0 || d === want[i])
    if (!wanted.some(matches)) {
      const text = wanted.map((w) => `[${w.join(', ')}]`).join(' or ')
      throw new Error(
        `the model's ${kind} '${name}' has shape [${shape.join(', ')}], the manifest gives ${text}`,
      )
    }
  }
  check('input', inputs, model.inputName, [expected.input])
  for (const o of expected.outputs) check('output', outputs, o.name, o.shapes)
}

/** A second model for `createEngine` (see `FallbackModel`). */
export interface EngineFallback {
  /** What the fallback model expects. */
  readonly model: DetectorModel
  /** Runs it. */
  readonly run: RunModel
  /** Camera frames in a row on which the main model finds nothing before the fallback runs. */
  readonly afterMisses: number
}

/**
 * Time spent in each step, summed over the models that ran on one image. The engine is handed
 * pixels, so `startMs` and `copyMs` stay 0: the worker and the detector that started it know them.
 */
type Timings = { -readonly [K in keyof DetectionTimings]: DetectionTimings[K] }

/** A model of an engine: what it expects, how to run it, and its input tensor's shape. */
interface Pipe {
  readonly model: DetectorModel
  readonly run: RunModel
  readonly dims: number[]
}

/**
 * The pipeline of `model` on `core`, with `run` as the model, and `fallback` as a second model
 * when given: camera frames pick the model by the same `FallbackPolicy` as the native detector
 * (HybridDocumentDetector.cpp `analyze`), still images try the fallback when the main model finds
 * nothing. Use one engine from one thread; the caller runs one detection at a time (the core's
 * buffers are shared between calls).
 */
export function createEngine(
  core: Core,
  model: DetectorModel,
  run: RunModel,
  fallback?: EngineFallback,
): Engine {
  const pipe = (m: DetectorModel, r: RunModel): Pipe => ({
    model: m,
    run: r,
    dims: modelShapes(m).input,
  })
  const main = pipe(model, run)
  const second = fallback ? pipe(fallback.model, fallback.run) : null
  const policy = fallback ? createFallbackPolicy(fallback.afterMisses) : null

  /** The model's outputs to a detection, by output kind. Throws when an output is missing. */
  const decode = (
    m: DetectorModel,
    outputs: Readonly<Record<string, Float32Array>>,
    transform: InputTransform,
  ): Detection => {
    const tensor = (name: string) => {
      const data = outputs[name]
      if (!data) throw new Error(`the model returned no output '${name}'`)
      return data
    }
    const corners = tensor(m.outputName)
    if (m.outputKind === 'heatmap') {
      return core.decodeHeatmaps(corners, m.outputHeight, m.outputWidth, m.threshold, transform)
    }
    const presence = m.presenceName === undefined ? null : (tensor(m.presenceName)[0] ?? 0)
    return core.decodeCoords(corners, presence, m.threshold, m.cornerOrder, m.yx, transform)
  }

  /**
   * One model on `image` (`run` of the native detector): adds the time of each step to `timings`
   * and resolves to the detection, or to the error message.
   */
  const detectWith = async (
    pipe: Pipe,
    image: Pixels | YuvPixels,
    bounds: Rect,
    crop: Rect | undefined,
    timings: Timings,
  ): Promise<Detection | string> => {
    let start = performance.now()
    const fed = crop ?? (pipe.model.cropToVisibleRegion ? bounds : WHOLE)
    const { input } = pipe.model
    const { tensor, transform } =
      'data' in image
        ? core.preprocessRgba(image.data, image.width, image.height, input, fed)
        : core.preprocessYuv(image, input, fed)
    timings.preprocessMs += performance.now() - start

    start = performance.now()
    let outputs: Readonly<Record<string, Float32Array>>
    try {
      outputs = await pipe.run(tensor, pipe.dims)
    } catch (e) {
      timings.inferMs += performance.now() - start
      return `ONNX Runtime: ${e instanceof Error ? e.message : String(e)}`
    }
    timings.inferMs += performance.now() - start

    start = performance.now()
    try {
      return decode(pipe.model, outputs, transform)
    } catch (e) {
      return e instanceof Error ? e.message : String(e)
    } finally {
      timings.decodeMs += performance.now() - start
    }
  }

  /** `analyze` of the native detector: `bounds` is what the user sees, `crop` what the model sees. */
  const analyze = async (
    image: Pixels | YuvPixels,
    bounds: Rect,
    crop: Rect | undefined,
    frame: FrameInfo,
    cameraFrame: boolean,
  ): Promise<FrameResult> => {
    const { width, height } = image
    const timings: Timings = { ...NO_DETECTION }
    const started = performance.now()
    /** An error result with the time spent until now. */
    const failed = (error: string) => {
      timings.totalMs = performance.now() - started
      return failure(error, frame, timings)
    }
    // Camera frames go where the policy says; a still image starts with the main model. A failed
    // run of the main model leaves the policy as it was; a failed run of the fallback counts as a
    // miss, so the next frame goes back to the main model instead of to a fallback that may fail
    // on every frame. The native detector does the same (HybridDocumentDetector.cpp `analyze`).
    let byFallback = second !== null && policy !== null && cameraFrame && policy.onFallback
    let d = await detectWith(byFallback && second ? second : main, image, bounds, crop, timings)
    if (typeof d === 'string') {
      if (byFallback) policy?.fallback(false)
      return failed(d)
    }
    if (byFallback) {
      policy?.fallback(d.found)
    } else if (second && policy && (cameraFrame ? policy.main(d.found) : !d.found)) {
      // The fallback on the same image; its detection is the result.
      const other = await detectWith(second, image, bounds, crop, timings)
      if (cameraFrame) policy.fallback(typeof other !== 'string' && other.found)
      if (typeof other === 'string') return failed(other)
      d = other
      byFallback = true
    }

    // The pixels the quality checks are about: the page when one was found, else what the user
    // sees.
    const region = d.found ? intersect(boundingBox(d.quad), bounds) : bounds
    const measuring = performance.now()
    const metrics = d.found ? core.measureQuad(d.quad, width / height, EDGE_MARGIN, bounds) : null
    const photo =
      'data' in image
        ? core.measureLuma(image.data, width, height, region)
        : core.measureLumaYuv(image, region)
    timings.measureMs = performance.now() - measuring
    timings.totalMs = performance.now() - started
    return {
      found: d.found,
      // Only a found quad is reported, as on native.
      quad: d.found ? d.quad : null,
      confidence: d.confidence,
      peaks: [...d.peaks],
      timings,
      metrics,
      photo,
      frame,
      fallback: byFallback,
    }
  }

  return {
    detectImage(image, crop) {
      const frame = frameOf(image, 0)
      let fed = WHOLE
      if (crop) {
        if (!isFiniteRect(crop))
          return Promise.resolve(failure('the crop needs finite values', frame))
        fed = intersect(crop, WHOLE)
        if (!(fed.w > 0 && fed.h > 0)) {
          return Promise.resolve(failure('the crop does not overlap the image', frame))
        }
      }
      return analyze(image, WHOLE, fed, frame, false)
    },

    detectFrame(image, visible, timestampMs) {
      return analyze(image, visible, undefined, frameOf(image, timestampMs), true)
    },

    yuvMemory: (bytes) => core.yuvMemory(bytes),
    fitYuv: (image, longest, videoRange) => core.fitYuv(image, longest, videoRange),

    warpImage(image, quad, filter) {
      const started = performance.now()
      const out = core.warpPerspective(image.data, image.width, image.height, quad)
      if (!out) throw new Error('the quad is not valid: it must be finite, convex and clockwise')
      // Opaque output, as on native: a saved JPEG has no alpha.
      for (let i = 3; i < out.data.length; i += 4) out.data[i] = 255
      const warped = performance.now()
      core.enhance(out, filter)
      const buffer = out.data.buffer as ArrayBuffer
      const timings = {
        copyMs: 0,
        warpMs: warped - started,
        filterMs: performance.now() - warped,
      }
      return { buffer, width: out.width, height: out.height, timings }
    },
  }
}
