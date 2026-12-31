// Value types shared by every platform. They mirror the C++ core (cpp/core/include/rnscanner).
//
// Coordinates crossing any API are normalized to the upright image (the image as the user sees
// it): x to the right, y down, both 0..1. Quad corners are ordered TL, TR, BR, BL (see `Quad`).

/** A position in the upright image, normalized: x right, y down, both 0..1. */
export interface Point {
  readonly x: number
  readonly y: number
}

/**
 * A quadrilateral in the upright image, normalized 0..1. Corners are ordered TL, TR, BR, BL as
 * the detector labels them. The built-in model, like Apple Vision, labels them by their place in
 * the image (TL is the corner at the image's top left), so the straightened page comes out as it
 * lies in the image: a page turned a quarter turn or upside down stays turned. Whatever the
 * turn, the four corners go clockwise on screen: a counter-clockwise quad would be a mirrored
 * page, which paper cannot show, and is not valid.
 */
export type Quad = readonly [tl: Point, tr: Point, br: Point, bl: Point]

/** A corner of a quad, by its place: `TL` is the corner at the top left (see `Quad`). */
export type Corner = 'TL' | 'TR' | 'BR' | 'BL'

/**
 * A rectangle in the upright image, normalized 0..1: (x, y) is the top-left corner, w and h are
 * the width and height as fractions of the image size.
 */
export interface Rect {
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
}

/**
 * Order of the values in a tensor: `NCHW` is all of channel 0, then 1, then 2; `NHWC` keeps the
 * three channels of a pixel adjacent.
 */
export type TensorLayout = 'NCHW' | 'NHWC'

/** Channel order of a tensor. */
export type ChannelOrder = 'RGB' | 'BGR'

/**
 * How an image is fitted into the model input: `stretch` fills the whole input and changes the
 * aspect ratio; `letterbox` keeps it, centers the image and fills the border with `pad`.
 */
export type ResizeMode = 'stretch' | 'letterbox'

/** What a model expects as input. */
export interface InputSpec {
  /** Input width in pixels. */
  readonly width: number
  /** Input height in pixels. */
  readonly height: number
  /** Order of the values in the tensor. */
  readonly layout: TensorLayout
  /** Channel order of the tensor. */
  readonly channels: ChannelOrder
  /** Multiplies each 0..255 pixel value before `mean` is subtracted (1/255 maps to 0..1). */
  readonly scale: number
  /** Subtracted from the scaled value of each channel, in output channel order. */
  readonly mean: readonly [number, number, number]
  /** The scaled, mean-subtracted value of each channel is divided by this; non-zero. */
  readonly std: readonly [number, number, number]
  /** How the image is fitted into the input. */
  readonly resize: ResizeMode
  /** Source value 0..255 of the letterbox border, normalized like any other pixel. */
  readonly pad: number
}

/**
 * Maps a point of the model input, normalized 0..1 over the whole input including any letterbox
 * border, to the upright source image, normalized 0..1: `(sx * x + tx, sy * y + ty)`.
 */
export interface InputTransform {
  /** Horizontal scale from model-input to upright-image coordinates. */
  readonly sx: number
  /** Vertical scale from model-input to upright-image coordinates. */
  readonly sy: number
  /** Horizontal offset in normalized upright-image coordinates. */
  readonly tx: number
  /** Vertical offset in normalized upright-image coordinates. */
  readonly ty: number
}

/** A document decoded from a model's output (corner heatmaps or coordinates). */
export interface Detection {
  /**
   * True when the model's score reached the threshold and the corners form a valid quad (convex,
   * clockwise on screen). When false, `quad` and `peaks` are still filled but should not be shown.
   */
  readonly found: boolean
  /** Corners, normalized 0..1 in the upright image. */
  readonly quad: Quad
  /**
   * Heatmap models: the weakest corner peak (the minimum of `peaks`), 0..1. Coordinate models:
   * the presence score, or 1 when the model has none.
   */
  readonly confidence: number
  /**
   * Heatmap models: the peak value of the TL, TR, BR and BL heatmap, 0..1. Coordinate models:
   * `confidence` four times.
   */
  readonly peaks: readonly [number, number, number, number]
}

/** Quality measurements of a quad. */
export interface QuadMetrics {
  /**
   * Area of the quad as a fraction of the area it was measured against (the visible part of the
   * image); above 1 if it extends past it.
   */
  readonly coverage: number
  /**
   * Largest deviation, in degrees, of an interior angle from 90, measured with x scaled by the
   * image aspect ratio. 0 for a rectangle.
   */
  readonly maxAngleDevDeg: number
  /** True when a corner lies within the edge margin of a border of the visible part, or outside. */
  readonly touchesEdge: boolean
}

/** Exposure and focus measurements of the luma inside a region. */
export interface Photometrics {
  /** Mean luma divided by 255: 0 for black, 1 for white. */
  readonly brightness: number
  /** Fraction (0..1) of the sampled pixels with a luma of 250 or more. */
  readonly glare: number
  /**
   * Variance of the 4-neighbour Laplacian of the luma. 0 for a flat region; a sharp page of text
   * is in the hundreds or thousands, a blurred one is near 0.
   */
  readonly sharpness: number
}

/**
 * How long each step of one detection took, in milliseconds (steady clock). What `totalMs` has over
 * the sum of the steps is waiting: for the detector's thread, or for another detection.
 */
export interface DetectionTimings {
  /**
   * When it started, on the clock of `performance.now()`: the camera handed the frame over, or
   * `detectImage` was called. `performance.now() - (startMs + totalMs)` in the result's listener is
   * how long the result took to reach JavaScript. 0 for a result that never started.
   */
  readonly startMs: number
  /**
   * Getting the pixels: a camera frame's planes copied out of the camera's buffers (on the camera's
   * thread, so the camera waits for it), or a still image's bitmap read into memory.
   */
  readonly copyMs: number
  /** Image to model input tensor (`preprocess` of the core). */
  readonly preprocessMs: number
  /** The ONNX Runtime run. */
  readonly inferMs: number
  /** The model's output to corners (`decodeHeatmaps` or `decodeCoords` of the core). */
  readonly decodeMs: number
  /** Coverage, angles, brightness, glare and sharpness; for a still image also its luma. */
  readonly measureMs: number
  /** From `startMs` to the finished result, waits included. */
  readonly totalMs: number
}

/** The result of one detection. */
export interface DetectionResult {
  /**
   * True when the model's score reached the manifest's threshold (every corner peak of a heatmap
   * model, the presence of a coordinate model) and the corners form a valid quad (convex,
   * clockwise on screen).
   */
  readonly found: boolean
  /**
   * Corners TL, TR, BR, BL, normalized 0..1 in the upright image; null unless `found` (the
   * corners of a score below the threshold or of an invalid quad are not reported).
   */
  readonly quad: Quad | null
  /**
   * Heatmap models: the weakest corner peak (the minimum of `peaks`), 0..1. Coordinate models: the
   * presence score, or 1 when the model has none. 0 on `error`.
   */
  readonly confidence: number
  /**
   * Heatmap models: the peak value of the TL, TR, BR and BL heatmap, 0..1. Coordinate models:
   * `confidence` four times. Empty on `error`.
   */
  readonly peaks: number[]
  /** Why the detection could not run (unsupported pixel format, ONNX Runtime error, ...). */
  readonly error?: string
  /** Time spent in each step; 0 for the steps that did not run. */
  readonly timings: DetectionTimings
}

/** The image a result was computed on. */
export interface FrameInfo {
  /** Width in pixels of the upright image (the stored frame turned by `rotation`). */
  readonly width: number
  /** Height in pixels of the upright image. */
  readonly height: number
  /**
   * Capture time of a camera frame in milliseconds, from the camera's clock: only differences
   * between frames are meaningful. 0 for `detectImage`.
   */
  readonly timestampMs: number
  /**
   * Clockwise rotation in degrees (0, 90, 180 or 270) that turned the stored frame upright.
   * 0 for `detectImage`.
   */
  readonly rotation: number
  /**
   * True when the camera output shows this frame mirrored (front camera). The quad is not
   * mirrored: flip x to draw it over such a preview (`frameToView` does with `mirrored`).
   */
  readonly mirrored: boolean
}

/** The result of one detection, with what the quality checks need. */
export interface FrameResult extends DetectionResult {
  /**
   * Exposure and focus of the luma inside the quad's bounding box when `found`, else of the
   * visible region (the whole image for `detectImage`). Zeros on `error`.
   */
  readonly photo: Photometrics
  /** Quality of the quad against the visible region; null unless `found`. */
  readonly metrics: QuadMetrics | null
  /** The image the result belongs to. */
  readonly frame: FrameInfo
  /**
   * True when the fallback model produced this result (`DetectorOptions.fallback`); its time is
   * then added to the main model's in `timings` when both ran on the image. Always false without
   * a fallback, and on `error`.
   */
  readonly fallback: boolean
}

/**
 * Look of a straightened page: `color` stretches each channel's contrast (whitens the paper,
 * removes a color cast), `gray` is BT.601 luma, `bw` black ink on white from an adaptive
 * threshold that tolerates shadows.
 */
export type PageFilter = 'color' | 'gray' | 'bw'

/** How long each step of `warpImage` took, in milliseconds (steady clock). */
export interface WarpTimings {
  /** The image's bitmap read into memory. */
  readonly copyMs: number
  /** The page cut out and straightened. */
  readonly warpMs: number
  /** The `PageFilter`. */
  readonly filterMs: number
}

/** A straightened page: 8-bit RGBA pixels, rows of `width * 4` bytes, no padding. */
export interface WarpedImage {
  /** `width * height * 4` bytes, R, G, B, A in memory order; alpha is 255. */
  readonly buffer: ArrayBuffer
  /** Width in pixels. */
  readonly width: number
  /** Height in pixels. */
  readonly height: number
  /** Time spent in each step. */
  readonly timings: WarpTimings
}

/**
 * How a model gives the corners: `heatmap`, one map per corner whose peak is the corner;
 * `coords`, the four corners as numbers.
 */
export type OutputKind = 'heatmap' | 'coords'

/**
 * The parts of a validated model manifest the native detector needs (`ModelManifest`, flattened).
 * Built by `loadDetector`; not meant to be written by hand.
 */
export interface DetectorModel {
  /** Preprocessing of the model input. */
  readonly input: InputSpec
  /** Name of the model's input tensor. */
  readonly inputName: string
  /** How the model gives the corners (`output.kind`). */
  readonly outputKind: OutputKind
  /** Name of the output tensor with the corners: the heatmaps, or the coordinates. */
  readonly outputName: string
  /** Heatmap height in pixels (`output.shape[1]`); 0 for `coords`. */
  readonly outputHeight: number
  /** Heatmap width in pixels (`output.shape[2]`); 0 for `coords`. */
  readonly outputWidth: number
  /**
   * `heatmap`: lowest peak, 0..1, for a corner to count as found (`decoder.threshold`). `coords`:
   * lowest presence score, 0..1, for a page to count as found (`output.presence.threshold`; unused
   * without `presenceName`).
   */
  readonly threshold: number
  /** `coords` only: name of the presence output (one value, 0..1); unset when there is none. */
  readonly presenceName?: string
  /**
   * `coords`: the place of each corner the model gives, in its order (`output.order`). `heatmap`:
   * always TL, TR, BR, BL.
   */
  readonly cornerOrder: Corner[]
  /** `coords`: true when each corner is given as y, x (`output.layout` `yx`). False otherwise. */
  readonly yx: boolean
  /** ONNX Runtime intra-op threads, at least 1. */
  readonly threads: number
  /** iOS: run the model with CoreML (`DetectorOptions.coreML`). Ignored on Android and the web. */
  readonly coreML: boolean
  /**
   * True when the manifest's `input.crop` is `visible-preview`: camera frames feed the model only
   * the region set with `setVisibleRegion`. `detectImage` ignores it: it feeds its `crop`, or the
   * whole image.
   */
  readonly cropToVisibleRegion: boolean
}

/**
 * A second model for the native detector (`FallbackModel`, validated). Built by `loadDetector`;
 * not meant to be written by hand.
 */
export interface DetectorFallback {
  /** What the fallback model expects, from its manifest. */
  readonly model: DetectorModel
  /** Absolute path of its `.onnx` file on the device (no `file://` prefix); on the web, its URL. */
  readonly modelPath: string
  /** Camera frames in a row on which the main model finds nothing before the fallback runs, at least 1. */
  readonly afterMisses: number
}
