// The C++ core compiled to WebAssembly (cpp/core/wasm), behind a typed API.
//
// The wasm module works on its own linear memory, so every call copies its inputs in and its
// results out. The working buffers in that memory are allocated once and only grow, so repeated
// calls with the same sizes do not allocate inside the module (`enhance` does, for its black
// and white filter). Typed views of the memory are taken
// after each call, because the memory may grow during it and growing detaches the old views.

import type {
  Corner,
  Detection,
  InputSpec,
  InputTransform,
  Photometrics,
  Point,
  Quad,
  QuadMetrics,
  Rect,
} from '../types'

/**
 * A camera frame as the camera gives it, upright: 8-bit YCbCr 4:2:0 with BT.601 coefficients, in the
 * memory of a core. `Core.yuvMemory` gives the place and `VideoFrame.copyTo` fills it, so its pixels are
 * never converted to RGBA nor copied again. Offsets count bytes from the start of that memory.
 */
export interface YuvPixels {
  /** Width in pixels. */
  readonly width: number
  /** Height in pixels. */
  readonly height: number
  /** The Y plane: where it starts and the bytes from one row to the next. */
  readonly y: { readonly offset: number; readonly stride: number }
  /** Where the Cb and the Cr plane start, the bytes from row to row, and from one sample to the next. */
  readonly uv: {
    readonly u: number
    readonly v: number
    readonly stride: number
    readonly step: 1 | 2
  }
  /** Luma codes 16..235 (video) rather than 0..255. */
  readonly videoRange: boolean
}

/**
 * The core functions, running in one WebAssembly instance. Calls are synchronous; use an
 * instance from one thread (the main thread or one worker). Images are 8-bit RGBA, rows packed
 * (`width * 4` bytes), in upright orientation. Coordinates are normalized 0..1, quads ordered TL,
 * TR, BR, BL.
 */
export interface Core {
  /** Version of the C++ core in this module, semantic versioning. */
  readonly version: string

  /**
   * Produces the model input tensor from an RGBA image, or the `crop` of it: resize, color order
   * and normalization as described by `spec`.
   *
   * @param crop The region fed to the model, normalized to the image; the whole image by default.
   *   A crop reaching outside the image repeats its edge pixels.
   * @returns A new tensor of `spec.width * spec.height * 3` floats, and the transform from
   *   model-input coordinates back to the whole image (also with a crop).
   * @throws RangeError if a size is not a positive integer or `rgba` is not `width * height * 4`
   *   bytes.
   */
  preprocessRgba(
    rgba: Uint8ClampedArray,
    width: number,
    height: number,
    spec: InputSpec,
    crop?: Rect,
  ): { tensor: Float32Array; transform: InputTransform }

  /**
   * The memory for the next camera frame, `bytes` long, to fill before `preprocessYuv` and
   * `measureLumaYuv` read it. Valid until the next call of this core; the one frame it holds, until the
   * next `yuvMemory`.
   *
   * @throws RangeError when it cannot be allocated.
   */
  yuvMemory(bytes: number): Uint8Array<ArrayBuffer>

  /**
   * The camera frame in `yuvMemory` shrunk so that no side is longer than `longest`, as a canvas would
   * shrink it, or `image` itself when it is no longer. Sizes come out even. The result takes the place of
   * the frame: shrink it once.
   */
  shrinkYuv(image: YuvPixels, longest: number): YuvPixels

  /** `preprocessRgba` of a camera frame in `yuvMemory`. */
  preprocessYuv(
    image: YuvPixels,
    spec: InputSpec,
    crop?: Rect,
  ): { tensor: Float32Array; transform: InputTransform }

  /** `measureLuma` of a camera frame in `yuvMemory`: of its own Y plane. */
  measureLumaYuv(image: YuvPixels, region: Rect): Photometrics

  /**
   * Turns the four corner heatmaps of a model into a quad in the image.
   *
   * @param data Four channels TL, TR, BR, BL of `h * w` values each, row-major, already in 0..1.
   * @param threshold Minimum peak value of every corner.
   * @param toImage The transform {@link Core.preprocessRgba} returned for the image the heatmaps
   *   came from.
   * @returns The detection; its quad is normalized in the upright image.
   * @throws RangeError if `h` or `w` is not a positive integer or `data` is not `4 * h * w` long.
   */
  decodeHeatmaps(
    data: Float32Array,
    h: number,
    w: number,
    threshold: number,
    toImage: InputTransform,
  ): Detection

  /**
   * Turns the four corners a model outputs as numbers into a quad in the image.
   *
   * @param points Eight values, a corner's two values after each other, normalized to the model
   *   input.
   * @param presence The model's score that a page is present, 0..1, or null for a model without
   *   one.
   * @param threshold Lowest `presence` for a page to count as found.
   * @param order The place of each of the model's corners, a permutation of TL, TR, BR, BL.
   * @param yx True when each corner is given as y, x.
   * @param toImage The transform {@link Core.preprocessRgba} returned.
   * @returns The detection; `found` is false when a corner is outside the model input or the
   *   quad is not valid. Its quad is normalized in the upright image.
   * @throws RangeError if `points` does not hold 8 values or `order` does not have 4 corners.
   */
  decodeCoords(
    points: Float32Array,
    presence: number | null,
    threshold: number,
    order: readonly Corner[],
    yx: boolean,
    toImage: InputTransform,
  ): Detection

  /**
   * Measures coverage, squareness and edge contact of a quad against `bounds`, the part of the
   * image the user sees. When the model sees only what the preview shows, pass that crop: a page
   * cut by the edge of the preview has its corners well inside the full image.
   *
   * @param aspect Image width divided by height; angles are measured with x scaled by it.
   * @param edgeMargin Distance from a border of `bounds`, as a fraction of their width or height,
   *   within which a corner touches the edge.
   * @param bounds The visible part of the image, normalized; the whole image by default, and also
   *   when its size is not positive and finite.
   */
  measureQuad(quad: Quad, aspect: number, edgeMargin: number, bounds?: Rect): QuadMetrics

  /**
   * Measures brightness, glare and sharpness of the BT.601 luma of an RGBA image inside `region`
   * (normalized to the image; `{ x: 0, y: 0, w: 1, h: 1 }` for all of it).
   *
   * @throws RangeError if a size is not a positive integer or `rgba` is not `width * height * 4`
   *   bytes.
   */
  measureLuma(rgba: Uint8ClampedArray, width: number, height: number, region: Rect): Photometrics

  /**
   * Cuts `quad` out of an RGBA image and straightens it into an upright rectangle sized by the
   * longer of each pair of opposite edges (bilinear sampling).
   *
   * @returns A new image, or null if the quad is not valid or the result would exceed 2 GiB.
   * @throws RangeError if a size is not a positive integer, `rgba` is not `width * height * 4`
   *   bytes, or the module cannot allocate the result.
   */
  warpPerspective(
    rgba: Uint8ClampedArray,
    width: number,
    height: number,
    quad: Quad,
  ): { data: Uint8ClampedArray; width: number; height: number } | null

  /**
   * Enhances an RGBA image in place; alpha is kept. `color` stretches each channel's 1st to 99th
   * percentile, `gray` is BT.601 luma, `bw` is black ink on white paper (adaptive threshold).
   *
   * @throws RangeError if a size is not a positive integer or `data` is not `width * height * 4`
   *   bytes.
   */
  enhance(
    img: { data: Uint8ClampedArray; width: number; height: number },
    mode: 'color' | 'gray' | 'bw',
  ): void
}

/**
 * The default export of `wasm/core.js` (Emscripten `MODULARIZE`): creates one instance of the
 * module. Takes Emscripten's module options.
 */
export type CoreFactory = (options: object) => Promise<unknown>

/**
 * Creates a core from the module factory of `wasm/core.js` and the bytes of `wasm/core.wasm`.
 * The caller fetches or reads the bytes, so the module never looks for its binary itself: it
 * would resolve it against `import.meta.url`, which bundlers rewrite.
 *
 * @param factory The default export of `wasm/core.js`.
 * @param wasm    The contents of `wasm/core.wasm`.
 * @throws (rejects) when the bytes are not a valid module for this `core.js`.
 */
export async function instantiateCore(factory: CoreFactory, wasm: ArrayBuffer): Promise<Core> {
  let fail: (reason: unknown) => void = () => {}
  const failed = new Promise<never>((_, reject) => {
    fail = reject
  })
  const module = factory({
    // Emscripten calls this instead of fetching the binary; it waits for `receive`, so a
    // compile error is reported through `failed`.
    instantiateWasm(
      imports: Parameters<typeof WebAssembly.instantiate>[1],
      receive: (instance: WebAssembly.Instance) => void,
    ): object {
      WebAssembly.compile(wasm)
        .then((compiled) => WebAssembly.instantiate(compiled, imports))
        .then(receive, fail)
      return {}
    },
  })
  return createCore((await Promise.race([module, failed])) as WasmModule)
}

/** The functions exported by cpp/core/wasm/exports.cpp; pointers are byte offsets. */
interface WasmModule {
  HEAPU8: Uint8Array
  HEAPF32: Float32Array
  _rns_malloc(size: number): number
  _rns_free(ptr: number): void
  _rns_core_version(): number
  _rns_preprocess_rgba(
    rgba: number,
    width: number,
    height: number,
    ...cropSpecAndOut: number[]
  ): void
  _rns_preprocess_yuv(
    y: number,
    yStride: number,
    u: number,
    v: number,
    uvStride: number,
    uvStep: number,
    width: number,
    height: number,
    ...cropSpecAndOut: number[]
  ): void
  _rns_shrink_yuv(
    y: number,
    yStride: number,
    u: number,
    v: number,
    uvStride: number,
    uvStep: number,
    width: number,
    height: number,
    row: number,
    dst: number,
    dstWidth: number,
    dstHeight: number,
  ): void
  _rns_measure_luma_yuv(
    y: number,
    yStride: number,
    width: number,
    height: number,
    videoRange: number,
    rx: number,
    ry: number,
    rw: number,
    rh: number,
    out: number,
  ): void
  _rns_decode_heatmaps(
    data: number,
    h: number,
    w: number,
    threshold: number,
    sx: number,
    sy: number,
    tx: number,
    ty: number,
    out: number,
  ): number
  _rns_decode_coords(
    points: number,
    hasPresence: number,
    presence: number,
    threshold: number,
    order0: number,
    order1: number,
    order2: number,
    order3: number,
    yx: number,
    sx: number,
    sy: number,
    tx: number,
    ty: number,
    out: number,
  ): number
  _rns_measure_quad(
    quad: number,
    aspect: number,
    edgeMargin: number,
    bx: number,
    by: number,
    bw: number,
    bh: number,
    out: number,
  ): number
  _rns_measure_luma(
    rgba: number,
    width: number,
    height: number,
    rx: number,
    ry: number,
    rw: number,
    rh: number,
    luma: number,
    out: number,
  ): void
  _rns_warp_size(quad: number, srcWidth: number, srcHeight: number, out: number): void
  _rns_warp_perspective(
    rgba: number,
    width: number,
    height: number,
    quad: number,
    dst: number,
    dstWidth: number,
    dstHeight: number,
  ): number
  _rns_enhance(rgba: number, width: number, height: number, mode: number): void
}

const ENHANCE_MODES = { color: 0, gray: 1, bw: 2 } as const
/** Declaration index of each corner in the core's `Corner`. */
const CORNER_INDEX = { TL: 0, TR: 1, BR: 2, BL: 3 } as const
const WHOLE: Rect = { x: 0, y: 0, w: 1, h: 1 }
/** Codes of full range (0..255) for each code of video range (16..235). */
const VIDEO_GAIN = 255 / 219
/** Largest block the wrapper asks the module for, in bytes. */
const MAX_BYTES = 2 ** 31 - 1

function createCore(m: WasmModule): Core {
  /** A block of wasm memory that is reallocated only when a larger size is asked for. */
  const buffer = () => {
    let ptr = 0
    let size = 0
    return (bytes: number): number => {
      if (bytes > MAX_BYTES) throw new RangeError(`rn-scanner: cannot allocate ${bytes} bytes`)
      if (bytes > size) {
        if (ptr !== 0) m._rns_free(ptr)
        ptr = m._rns_malloc(bytes)
        size = ptr === 0 ? 0 : bytes
        if (ptr === 0) throw new RangeError(`rn-scanner: cannot allocate ${bytes} bytes`)
      }
      return ptr
    }
  }
  const imageBuf = buffer()
  const floatBuf = buffer()
  const warpBuf = buffer()
  const lumaBuf = buffer()
  const yuvBuf = buffer()
  const shrunkBuf = buffer()
  const rowBuf = buffer()
  /** Where the camera frame is: the start of `yuvMemory`, or of what `shrinkYuv` made of it. */
  let yuv = 0
  // Small arguments and results: a quad (8 floats) at offset 0, up to 16 output values after it.
  const small = buffer()(96)
  const quadPtr = small
  const outPtr = small + 32

  const f32 = (ptr: number, count: number) => m.HEAPF32.subarray(ptr >> 2, (ptr >> 2) + count)

  /** The 13 values the decoders write to `outPtr`, as a detection. */
  const readDetection = (found: boolean): Detection => {
    const o = Array.from(f32(outPtr, 13))
    const pt = (i: number): Point => ({ x: o[2 * i] ?? 0, y: o[2 * i + 1] ?? 0 })
    return {
      found,
      quad: [pt(0), pt(1), pt(2), pt(3)],
      confidence: o[8] ?? 0,
      peaks: [o[9] ?? 0, o[10] ?? 0, o[11] ?? 0, o[12] ?? 0],
    }
  }

  const copyImage = (rgba: Uint8ClampedArray, width: number, height: number): number => {
    checkSize(width, 'width')
    checkSize(height, 'height')
    if (rgba.length !== width * height * 4) {
      throw new RangeError(
        `rn-scanner: expected ${width * height * 4} RGBA bytes, got ${rgba.length}`,
      )
    }
    const ptr = imageBuf(rgba.length)
    m.HEAPU8.set(rgba, ptr)
    return ptr
  }

  const writeQuad = (quad: Quad) => {
    const q = f32(quadPtr, 8)
    quad.forEach((p: Point, i) => {
      q[2 * i] = p.x
      q[2 * i + 1] = p.y
    })
  }

  /** Runs `call`, one of the core's `preprocess` functions, with the arguments both take last. */
  const preprocessed = (spec: InputSpec, crop: Rect, call: (...rest: number[]) => void) => {
    checkSize(spec.width, 'spec.width')
    checkSize(spec.height, 'spec.height')
    const count = spec.width * spec.height * 3
    const out = floatBuf(count * 4)
    call(
      crop.x,
      crop.y,
      crop.w,
      crop.h,
      spec.width,
      spec.height,
      spec.layout === 'NCHW' ? 0 : 1,
      spec.channels === 'RGB' ? 0 : 1,
      spec.scale,
      ...spec.mean,
      ...spec.std,
      spec.resize === 'stretch' ? 0 : 1,
      spec.pad,
      out,
      outPtr,
    )
    const [sx = 1, sy = 1, tx = 0, ty = 0] = f32(outPtr, 4)
    return { tensor: f32(out, count).slice(), transform: { sx, sy, tx, ty } }
  }

  /** The 3 values the measurements write to `outPtr`. */
  const readPhotometrics = (): Photometrics => {
    const [brightness = 0, glare = 0, sharpness = 0] = f32(outPtr, 3)
    return { brightness, glare, sharpness }
  }

  // A NUL-terminated ASCII string in the module's static memory.
  const versionPtr = m._rns_core_version()
  const versionEnd = m.HEAPU8.indexOf(0, versionPtr)
  const version = String.fromCharCode(...m.HEAPU8.subarray(versionPtr, versionEnd))

  return {
    version,

    preprocessRgba(rgba, width, height, spec, crop = WHOLE) {
      const src = copyImage(rgba, width, height)
      return preprocessed(spec, crop, (...rest) =>
        m._rns_preprocess_rgba(src, width, height, ...rest),
      )
    },

    yuvMemory(bytes) {
      yuv = yuvBuf(bytes)
      return new Uint8Array(m.HEAPU8.buffer as ArrayBuffer, yuv, bytes)
    },

    shrinkYuv(image, longest) {
      const { width, height, y, uv, videoRange } = image
      const scale = longest / Math.max(width, height)
      if (scale >= 1) return image
      const w = 2 * Math.round((width * scale) / 2)
      const h = 2 * Math.round((height * scale) / 2)
      const luma = w * h
      const dst = shrunkBuf((luma * 3) / 2)
      const row = rowBuf(2 * (width + 1))
      const planes = [yuv + y.offset, y.stride, yuv + uv.u, yuv + uv.v, uv.stride, uv.step] as const
      m._rns_shrink_yuv(...planes, width, height, row, dst, w, h)
      yuv = dst
      return {
        width: w,
        height: h,
        y: { offset: 0, stride: w },
        uv: { u: luma, v: (luma * 5) / 4, stride: w / 2, step: 1 },
        videoRange,
      }
    },

    preprocessYuv({ width, height, y, uv, videoRange }, spec, crop = WHOLE) {
      // The core converts full-range YCbCr. Video range gives it each color c as 16 + c / VIDEO_GAIN (but
      // for the chroma, which has 224 codes, not 219: 2 % too strong), so the normalization takes it back.
      const [r, g, b] = spec.mean
      const black = 16 * VIDEO_GAIN * spec.scale
      const expanded: InputSpec = videoRange
        ? {
            ...spec,
            scale: spec.scale * VIDEO_GAIN,
            mean: [r + black, g + black, b + black],
            pad: Math.round(spec.pad / VIDEO_GAIN + 16),
          }
        : spec
      return preprocessed(expanded, crop, (...rest) =>
        m._rns_preprocess_yuv(
          yuv + y.offset,
          y.stride,
          yuv + uv.u,
          yuv + uv.v,
          uv.stride,
          uv.step,
          width,
          height,
          ...rest,
        ),
      )
    },

    measureLumaYuv({ width, height, y, videoRange }, region) {
      const { x, y: top, w, h } = region
      const range = videoRange ? 1 : 0
      const plane = yuv + y.offset
      m._rns_measure_luma_yuv(plane, y.stride, width, height, range, x, top, w, h, outPtr)
      return readPhotometrics()
    },

    decodeHeatmaps(data, h, w, threshold, toImage) {
      checkSize(h, 'h')
      checkSize(w, 'w')
      if (data.length !== 4 * h * w) {
        throw new RangeError(`rn-scanner: expected ${4 * h * w} heatmap values, got ${data.length}`)
      }
      const ptr = floatBuf(data.length * 4)
      m.HEAPF32.set(data, ptr >> 2)
      const { sx, sy, tx, ty } = toImage
      return readDetection(
        m._rns_decode_heatmaps(ptr, h, w, threshold, sx, sy, tx, ty, outPtr) === 1,
      )
    },

    decodeCoords(points, presence, threshold, order, yx, toImage) {
      if (points.length !== 8) {
        throw new RangeError(`rn-scanner: expected 8 corner values, got ${points.length}`)
      }
      if (order.length !== 4) {
        throw new RangeError(`rn-scanner: expected 4 corners in the order, got ${order.length}`)
      }
      f32(quadPtr, 8).set(points)
      const [o0, o1, o2, o3] = order.map((c) => CORNER_INDEX[c] ?? 4)
      const { sx, sy, tx, ty } = toImage
      const found =
        m._rns_decode_coords(
          quadPtr,
          presence === null ? 0 : 1,
          presence ?? 0,
          threshold,
          o0 ?? 4,
          o1 ?? 4,
          o2 ?? 4,
          o3 ?? 4,
          yx ? 1 : 0,
          sx,
          sy,
          tx,
          ty,
          outPtr,
        ) === 1
      return readDetection(found)
    },

    measureQuad(quad, aspect, edgeMargin, bounds = WHOLE) {
      writeQuad(quad)
      const { x, y, w, h } = bounds
      const touchesEdge = m._rns_measure_quad(quadPtr, aspect, edgeMargin, x, y, w, h, outPtr) === 1
      const [coverage = 0, maxAngleDevDeg = 0] = f32(outPtr, 2)
      return { coverage, maxAngleDevDeg, touchesEdge }
    },

    measureLuma(rgba, width, height, region) {
      const src = copyImage(rgba, width, height)
      const luma = lumaBuf(width * height)
      const { x, y, w, h } = region
      m._rns_measure_luma(src, width, height, x, y, w, h, luma, outPtr)
      return readPhotometrics()
    },

    warpPerspective(rgba, width, height, quad) {
      const src = copyImage(rgba, width, height)
      writeQuad(quad)
      m._rns_warp_size(quadPtr, width, height, outPtr)
      const size = new Int32Array(m.HEAPU8.buffer, outPtr, 2)
      const dstWidth = size[0] ?? 0
      const dstHeight = size[1] ?? 0
      if (dstWidth <= 0 || dstHeight <= 0) return null
      const bytes = dstWidth * dstHeight * 4
      // The allocator takes a 32-bit size: a larger count would wrap around to a small block.
      if (bytes > MAX_BYTES) return null
      const dst = warpBuf(bytes)
      if (m._rns_warp_perspective(src, width, height, quadPtr, dst, dstWidth, dstHeight) !== 1) {
        return null
      }
      const data = new Uint8ClampedArray(m.HEAPU8.buffer, dst, bytes).slice()
      return { data, width: dstWidth, height: dstHeight }
    },

    enhance(img, mode) {
      const ptr = copyImage(img.data, img.width, img.height)
      // enhance allocates inside the module, which may grow the memory: read the view after.
      m._rns_enhance(ptr, img.width, img.height, ENHANCE_MODES[mode])
      img.data.set(m.HEAPU8.subarray(ptr, ptr + img.data.length))
    },
  }
}

function checkSize(value: number, name: string) {
  if (!Number.isInteger(value) || value <= 0) {
    throw new RangeError(`rn-scanner: ${name} must be a positive integer, got ${value}`)
  }
}
