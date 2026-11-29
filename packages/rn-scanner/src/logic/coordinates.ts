// Mapping between the camera frame (normalized, upright) and the view that shows it (pixels).

import type { Point } from '../types'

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
