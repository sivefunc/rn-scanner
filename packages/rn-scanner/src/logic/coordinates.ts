// Mapping between the camera frame (normalized, upright) and the view that shows it (pixels).

import type { Point, Quad, Rect } from '../types'

/** A size, in pixels or in any unit shared with its counterpart (only the ratio matters). */
export interface Size {
  readonly width: number
  readonly height: number
}

/** How the frame fills the view: `cover` fills it and crops the overflow; `contain` fits inside. */
export type FitMode = 'cover' | 'contain'

/** A rectangle in view pixels: its size and the offset of its top-left corner. */
interface Placed {
  readonly width: number
  readonly height: number
  readonly left: number
  readonly top: number
}

/** `content` scaled into `area` (a placed rectangle) by `mode`, keeping its ratio, centered. */
function fit(content: Size, area: Placed, mode: FitMode): Placed {
  const sx = area.width / content.width
  const sy = area.height / content.height
  const scale = mode === 'cover' ? Math.max(sx, sy) : Math.min(sx, sy)
  const width = content.width * scale
  const height = content.height * scale
  return {
    width,
    height,
    left: area.left + (area.width - width) / 2,
    top: area.top + (area.height - height) / 2,
  }
}

/**
 * Where a stream shows the camera's field, given where another stream of the same camera is
 * placed. Phone cameras crop every stream from the sensor at the stream's aspect ratio, centered
 * (Camera2 `SCALER_CROP_REGION`), and the sensors are 4:3: a 4:3 or 16:9 stream keeps the
 * sensor's long side. So two such streams share their long side and are centered on each other.
 * `stream` and `placed` are upright and in the same orientation.
 */
function shareLongSide(stream: Size, placed: Placed): Placed {
  const scale =
    stream.height >= stream.width ? placed.height / stream.height : placed.width / stream.width
  const width = stream.width * scale
  const height = stream.height * scale
  return {
    width,
    height,
    left: placed.left + (placed.width - width) / 2,
    top: placed.top + (placed.height - height) / 2,
  }
}

/** `size` turned, if needed, to the orientation (portrait or landscape) of `like`. */
function orientedLike(size: Size, like: Size): Size {
  return size.width > size.height === like.width > like.height
    ? size
    : { width: size.height, height: size.width }
}

/**
 * The frame as drawn in the view. Without `preview` the view shows the frame itself. With it,
 * the view shows the preview stream by `mode`, and the frame sits in the preview where the camera
 * crops it (`shareLongSide`): the preview often has another aspect ratio than the frame (Android
 * picks 4:3 for the preview and 16:9 for frames, for instance).
 */
function placement(frame: Size, view: Size, mode: FitMode, preview?: Size): Placed {
  const area = { width: view.width, height: view.height, left: 0, top: 0 }
  if (!preview) return fit(frame, area, mode)
  return shareLongSide(frame, fit(orientedLike(preview, frame), area, mode))
}

/**
 * Maps a point of the upright frame, normalized 0..1, to view pixels (x right, y down, origin at
 * the view's top-left; the result may fall outside the view when `mode` is `cover`). The frame
 * is centered in the view and keeps its aspect ratio. `mirrored` flips x after the fit, as a
 * front-camera preview is shown. `frame` and `view` need a positive width and height; only the
 * frame's ratio matters.
 *
 * `preview` is the size of the preview stream the view shows, when it may differ from the frame
 * (any orientation; only its ratio matters). The view then fits the preview by `mode`, and the
 * frame lies inside the preview's field: both streams keep the camera sensor's long side,
 * centered, as phone cameras crop them (4:3 sensor, 4:3 or 16:9 streams). Without it the view is
 * taken to show the frame itself.
 */
export function frameToView(
  p: Point,
  frame: Size,
  view: Size,
  mode: FitMode,
  mirrored: boolean,
  preview?: Size,
): Point {
  const f = placement(frame, view, mode, preview)
  const x = f.left + p.x * f.width
  return { x: mirrored ? view.width - x : x, y: f.top + p.y * f.height }
}

/**
 * The inverse of {@link frameToView}: maps a point in view pixels to the upright frame, normalized
 * 0..1 (below 0 or above 1 when the point lies outside the frame as drawn). Same arguments,
 * `preview` included.
 */
export function viewToFrame(
  p: Point,
  frame: Size,
  view: Size,
  mode: FitMode,
  mirrored: boolean,
  preview?: Size,
): Point {
  const f = placement(frame, view, mode, preview)
  const x = mirrored ? view.width - p.x : p.x
  return { x: (x - f.left) / f.width, y: (p.y - f.top) / f.height }
}

/**
 * The part of the upright frame that the view shows, normalized 0..1 (what
 * `DocumentDetector.setVisibleRegion` takes). `cover` crops the frame's overflow, so the region
 * is smaller than the frame in one direction; `contain` shows all of it. Same arguments as
 * {@link viewToFrame}, `preview` included; `mirrored` makes no difference to the size, only to
 * which side is cut.
 */
export function visibleRegion(
  frame: Size,
  view: Size,
  mode: FitMode,
  mirrored: boolean,
  preview?: Size,
): Rect {
  const a = viewToFrame({ x: 0, y: 0 }, frame, view, mode, mirrored, preview)
  const b = viewToFrame({ x: view.width, y: view.height }, frame, view, mode, mirrored, preview)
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
 * normalized 0..1 in the upright photo. Both streams keep the sensor's long side, centered (see
 * `frameToView`'s `preview`). The same quad when the aspect ratios match; for a 9:16 frame in a
 * 3:4 photo, x is squeezed to the photo's middle 75 %.
 */
export function frameQuadToPhoto(quad: Quad, frame: Size, photo: Size): Quad {
  const f = shareLongSide(frame, { width: photo.width, height: photo.height, left: 0, top: 0 })
  const to = (p: Point): Point => ({
    x: (f.left + p.x * f.width) / photo.width,
    y: (f.top + p.y * f.height) / photo.height,
  })
  return [to(quad[0]), to(quad[1]), to(quad[2]), to(quad[3])]
}
