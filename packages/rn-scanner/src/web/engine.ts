// The web detector's pipeline on RGBA pixels: the same steps, in the same order and with the same
// regions, as the native detector (HybridDocumentDetector.cpp `analyze` and `detect`), on the
// WebAssembly core. No DOM and no ONNX Runtime import: the worker (worker.ts) reads the pixels
// and runs the model, and tests run this in Bun on the fixture photo.

import { EDGE_MARGIN } from '../logic/measure'
import type {
  Detection,
  DetectorModel,
  FrameInfo,
  InputTransform,
  FrameResult,
  PageFilter,
  Quad,
  Rect,
  WarpedImage,
} from '../types'
import type { Core } from './core'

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
  return model.presenceName === undefined
    ? [model.outputName]
    : [model.outputName, model.presenceName]
}

/** The detection pipeline for one model. Calls run one at a time (see `createEngine`). */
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
  detectFrame(image: Pixels, visible: Rect, timestampMs: number): Promise<FrameResult>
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

const NO_TIMINGS = { preprocessMs: 0, inferMs: 0, decodeMs: 0 }

/** An error result, as the native detector's `failure`. */
export function failure(error: string, frame: FrameInfo, timings = NO_TIMINGS): FrameResult {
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
 * them (`modelShapes`); a dimension the model leaves dynamic, or a shape it does not state,
 * matches any size. The native detector checks the same when it loads the model (OrtSession.cpp).
 *
 * @throws when a tensor is missing or a fixed dimension differs.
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
    if (shape.length === 0) return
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

/**
 * The pipeline of `model` on `core`, with `run` as the model. Use one engine from one thread;
 * the caller runs one detection at a time (the core's buffers are shared between calls).
 */
export function createEngine(core: Core, model: DetectorModel, run: RunModel): Engine {
  const { input } = model
  const dims = modelShapes(model).input

  /** The model's outputs to a detection, by output kind. Throws when an output is missing. */
  const decode = (
    outputs: Readonly<Record<string, Float32Array>>,
    transform: InputTransform,
  ): Detection => {
    const tensor = (name: string) => {
      const data = outputs[name]
      if (!data) throw new Error(`the model returned no output '${name}'`)
      return data
    }
    const corners = tensor(model.outputName)
    if (model.outputKind === 'heatmap') {
      return core.decodeHeatmaps(
        corners,
        model.outputHeight,
        model.outputWidth,
        model.threshold,
        transform,
      )
    }
    const presence = model.presenceName === undefined ? null : (tensor(model.presenceName)[0] ?? 0)
    return core.decodeCoords(
      corners,
      presence,
      model.threshold,
      model.cornerOrder,
      model.yx,
      transform,
    )
  }

  /** `analyze` of the native detector: `bounds` is what the user sees, `crop` what the model sees. */
  const analyze = async (
    image: Pixels,
    bounds: Rect,
    crop: Rect | undefined,
    frame: FrameInfo,
  ): Promise<FrameResult> => {
    const { data, width, height } = image
    let start = performance.now()
    const fed = crop ?? (model.cropToVisibleRegion ? bounds : WHOLE)
    const { tensor, transform } = core.preprocessRgba(data, width, height, input, fed)
    const preprocessMs = performance.now() - start

    start = performance.now()
    let outputs: Readonly<Record<string, Float32Array>>
    try {
      outputs = await run(tensor, dims)
    } catch (e) {
      const inferMs = performance.now() - start
      const message = e instanceof Error ? e.message : String(e)
      return failure(`ONNX Runtime: ${message}`, frame, { preprocessMs, inferMs, decodeMs: 0 })
    }
    const inferMs = performance.now() - start

    start = performance.now()
    let d: Detection
    try {
      d = decode(outputs, transform)
    } catch (e) {
      const decodeMs = performance.now() - start
      const message = e instanceof Error ? e.message : String(e)
      return failure(message, frame, { preprocessMs, inferMs, decodeMs })
    }
    const decodeMs = performance.now() - start

    // The pixels the quality checks are about: the page when one was found, else what the user
    // sees.
    const region = d.found ? intersect(boundingBox(d.quad), bounds) : bounds
    return {
      found: d.found,
      // Only a found quad is reported, as on native.
      quad: d.found ? d.quad : null,
      confidence: d.confidence,
      peaks: [...d.peaks],
      timings: { preprocessMs, inferMs, decodeMs },
      metrics: d.found ? core.measureQuad(d.quad, width / height, EDGE_MARGIN, bounds) : null,
      photo: core.measureLuma(data, width, height, region),
      frame,
    }
  }

  return {
    detectImage(image, crop) {
      const frame: FrameInfo = {
        width: image.width,
        height: image.height,
        timestampMs: 0,
        rotation: 0,
        mirrored: false,
      }
      let fed = WHOLE
      if (crop) {
        if (!isFiniteRect(crop))
          return Promise.resolve(failure('the crop needs finite values', frame))
        fed = intersect(crop, WHOLE)
        if (!(fed.w > 0 && fed.h > 0)) {
          return Promise.resolve(failure('the crop does not overlap the image', frame))
        }
      }
      return analyze(image, WHOLE, fed, frame)
    },

    detectFrame(image, visible, timestampMs) {
      const frame: FrameInfo = {
        width: image.width,
        height: image.height,
        timestampMs,
        rotation: 0,
        mirrored: false,
      }
      return analyze(image, visible, undefined, frame)
    },

    warpImage(image, quad, filter) {
      const out = core.warpPerspective(image.data, image.width, image.height, quad)
      if (!out) throw new Error('the quad is not valid: it must be finite, convex and clockwise')
      // Opaque output, as on native: a saved JPEG has no alpha.
      for (let i = 3; i < out.data.length; i += 4) out.data[i] = 255
      core.enhance(out, filter)
      const buffer = out.data.buffer as ArrayBuffer
      return { buffer, width: out.width, height: out.height }
    },
  }
}
