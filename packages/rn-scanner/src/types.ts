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
 * A quadrilateral in the upright image, normalized 0..1. Corners are ordered top-left,
 * top-right, bottom-right, bottom-left of the document itself, as the detector reports them, so
 * that the straightened page comes out upright; for a page turned upside down in the image, TL is
 * near the image's bottom right. Whatever the turn, the four corners go clockwise on screen: a
 * counter-clockwise quad would be a mirrored page, which paper cannot show, and is not valid.
 */
export type Quad = readonly [tl: Point, tr: Point, br: Point, bl: Point]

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

/** A document found in the corner heatmaps of a model. */
export interface Detection {
  /**
   * True when every corner peak reached the threshold and the corners form a valid quad (convex,
   * clockwise on screen). When false, `quad` and `peaks` are still filled but should not be shown.
   */
  readonly found: boolean
  /** Corners, normalized 0..1 in the upright image. */
  readonly quad: Quad
  /** The weakest corner peak (the minimum of `peaks`), 0..1. */
  readonly confidence: number
  /** Peak value of the TL, TR, BR and BL heatmap, 0..1. */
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
