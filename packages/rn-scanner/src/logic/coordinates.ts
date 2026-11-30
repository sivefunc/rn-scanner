// Mapping between the camera frame (normalized, upright) and the view that shows it (pixels).

import type { Point, Quad, Rect } from '../types'

/** A size, in pixels or in any unit shared with its counterpart (only the ratio matters). */
export interface Size {
  readonly width: number
  readonly height: number
}

/** How the frame fills the view: `cover` fills it and crops the overflow; `contain` fits inside. */
export type FitMode = 'cover' | 'contain'

/** The frame as drawn in the view: its scale and the offset of its top-left corner, in pixels. */
function placement(frame: Size, view: Size, mode: FitMode) {
  const sx = view.width / frame.width
  const sy = view.height / frame.height
  const scale = mode === 'cover' ? Math.max(sx, sy) : Math.min(sx, sy)
  const width = frame.width * scale
  const height = frame.height * scale
  return { width, height, left: (view.width - width) / 2, top: (view.height - height) / 2 }
}

/**
 * Maps a point of the upright frame, normalized 0..1, to view pixels (x right, y down, origin at
 * the view's top-left; the result may fall outside the view when `mode` is `cover`). The frame
 * is centered in the view and keeps its aspect ratio. `mirrored` flips x after the fit, as a
 * front-camera preview is shown. `frame` and `view` need a positive width and height; only the
 * frame's ratio matters.
 */
export function frameToView(
  p: Point,
  frame: Size,
  view: Size,
  mode: FitMode,
  mirrored: boolean,
): Point {
  const f = placement(frame, view, mode)
  const x = f.left + p.x * f.width
  return { x: mirrored ? view.width - x : x, y: f.top + p.y * f.height }
}

/**
 * The inverse of {@link frameToView}: maps a point in view pixels to the upright frame, normalized
 * 0..1 (below 0 or above 1 when the point lies outside the frame as drawn). Same arguments.
 */
export function viewToFrame(
  p: Point,
  frame: Size,
  view: Size,
  mode: FitMode,
  mirrored: boolean,
): Point {
  const f = placement(frame, view, mode)
  const x = mirrored ? view.width - p.x : p.x
  return { x: (x - f.left) / f.width, y: (p.y - f.top) / f.height }
}

/**
 * The part of the upright frame that the view shows, normalized 0..1 (what
 * `DocumentDetector.setVisibleRegion` takes). `cover` crops the frame's overflow, so the region
 * is smaller than the frame in one direction; `contain` shows all of it. Same arguments as
 * {@link viewToFrame}; `mirrored` makes no difference to the size, only to which side is cut.
 */
export function visibleRegion(frame: Size, view: Size, mode: FitMode, mirrored: boolean): Rect {
  const a = viewToFrame({ x: 0, y: 0 }, frame, view, mode, mirrored)
  const b = viewToFrame({ x: view.width, y: view.height }, frame, view, mode, mirrored)
  const clamp = (v: number) => Math.min(1, Math.max(0, v))
  const x0 = clamp(Math.min(a.x, b.x))
  const y0 = clamp(Math.min(a.y, b.y))
  return {
    x: x0,
    y: y0,
    w: clamp(Math.max(a.x, b.x)) - x0,
    h: clamp(Math.max(a.y, b.y)) - y0,
  }
}

/**
 * Maps a quad of the upright camera frame, normalized 0..1, to a still photo of the same camera,
 * normalized 0..1 in the upright photo. Assumes both are centered crops of the sensor and the
 * photo shows at least the frame's field of view: the frame sits inside the photo as `contain`
 * places it. The same quad when the aspect ratios match; for a 9:16 frame in a 3:4 photo, x is
 * squeezed to the photo's middle 75 %.
 */
export function frameQuadToPhoto(quad: Quad, frame: Size, photo: Size): Quad {
  const to = (p: Point): Point => {
    const v = frameToView(p, frame, photo, 'contain', false)
    return { x: v.x / photo.width, y: v.y / photo.height }
  }
  return [to(quad[0]), to(quad[1]), to(quad[2]), to(quad[3])]
}
