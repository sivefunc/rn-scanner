// The web detector's pipeline on RGBA pixels: the same steps, in the same order and with the same
// regions, as the native detector (HybridDocumentDetector.cpp `analyze` and `detect`), on the
// WebAssembly core. No DOM and no ONNX Runtime import: the worker (worker.ts) reads the pixels
// and runs the model, and tests run this in Bun on the fixture photo.

import { EDGE_MARGIN } from '../logic/measure'
import type {
  DetectorModel,
  FrameInfo,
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
 * Runs the model on one input tensor and resolves to its heatmap output (four channels TL, TR,
 * BR, BL of `outputHeight * outputWidth` values). Rejects on a runtime error.
 *
 * @param input The tensor `preprocessRgba` made.
 * @param dims  Its shape: `[1, 3, h, w]` (NCHW) or `[1, h, w, 3]` (NHWC).
 */
export type RunModel = (input: Float32Array, dims: readonly number[]) => Promise<Float32Array>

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

/** The tensor shapes `model` is fed and read with: the input, then the four heatmaps. */
export function modelShapes(model: DetectorModel): { input: number[]; output: number[] } {
  const { input } = model
  return {
    input:
      input.layout === 'NCHW'
        ? [1, 3, input.height, input.width]
        : [1, input.height, input.width, 3],
    output: [1, 4, model.outputHeight, model.outputWidth],
  }
}

/**
 * Checks that the loaded model has the input and output `model` names, with the shapes it gives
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
  const check = (kind: string, all: readonly TensorMetadata[], name: string, want: number[]) => {
    const found = all.find((t) => t.name === name)
    if (!found) throw new Error(`the model has no ${kind} named '${name}'`)
    const shape = found.shape ?? []
    if (shape.length === 0) return
    const same =
      shape.length === want.length &&
      shape.every((d, i) => typeof d !== 'number' || d < 0 || d === want[i])
    if (!same) {
      throw new Error(
        `the model's ${kind} '${name}' has shape [${shape.join(', ')}], the manifest gives [${want.join(', ')}]`,
      )
    }
  }
  check('input', inputs, model.inputName, expected.input)
  check('output', outputs, model.outputName, expected.output)
}

/**
 * The pipeline of `model` on `core`, with `run` as the model. Use one engine from one thread;
 * the caller runs one detection at a time (the core's buffers are shared between calls).
 */
export function createEngine(core: Core, model: DetectorModel, run: RunModel): Engine {
  const { input } = model
  const dims = modelShapes(model).input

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
    let heatmaps: Float32Array
    try {
      heatmaps = await run(tensor, dims)
    } catch (e) {
      const inferMs = performance.now() - start
      const message = e instanceof Error ? e.message : String(e)
      return failure(`ONNX Runtime: ${message}`, frame, { preprocessMs, inferMs, decodeMs: 0 })
    }
    const inferMs = performance.now() - start

    start = performance.now()
    const d = core.decodeHeatmaps(
      heatmaps,
      model.outputHeight,
      model.outputWidth,
      model.threshold,
      transform,
    )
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
