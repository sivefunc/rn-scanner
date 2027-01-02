// The little geometry the pictures need: where a photo goes in a canvas, and the perspective of a page.
import type { Point, Quad } from './catalog'

export const clamp = (value: number, low = 0, high = 1) => Math.min(high, Math.max(low, value))
export const mix = (from: number, to: number, t: number) => from + (to - from) * t
export const ease = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2)

/** The part of a photo that fills a canvas, in the photo from 0 to 1. Past its edges the photo is mirrored. */
export interface Crop {
  x: number
  y: number
  width: number
  height: number
}
export interface Size {
  width: number
  height: number
}

/** The photo covers the canvas. `at` is the point of the photo that stays in the middle, if it can. */
export function cover(photo: Size, canvas: Size, at: Point = [0.5, 0.5], zoom = 1): Crop {
  const scale = Math.max(canvas.width / photo.width, canvas.height / photo.height) * zoom
  const width = canvas.width / (photo.width * scale)
  const height = canvas.height / (photo.height * scale)
  return {
    x: clamp(at[0] - width / 2, 0, 1 - width),
    y: clamp(at[1] - height / 2, 0, 1 - height),
    width,
    height,
  }
}

/** The crop that puts a page of the photo inside a box of the canvas (`[left, top, right, bottom]`, from 0 to 1). */
export function around(
  photo: Size,
  canvas: Size,
  page: Quad,
  [left, top, right, bottom]: readonly [number, number, number, number],
): Crop {
  const xs = page.map(([x]) => x)
  const ys = page.map(([, y]) => y)
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
  const pageWidth = (x1 - x0) * photo.width
  const inBox = Math.min(
    ((right - left) * canvas.width) / pageWidth,
    ((bottom - top) * canvas.height) / ((y1 - y0) * photo.height),
  )
  // Larger if that leaves nothing of the photo outside, as long as the page still fits across.
  const filled = Math.min(canvas.height / photo.height, (canvas.width * 0.96) / pageWidth)
  const scale = Math.max(inBox, filled)
  const width = canvas.width / (photo.width * scale)
  const height = canvas.height / (photo.height * scale)
  const y =
    height <= 1.001
      ? clamp((y0 + y1) / 2 - height / 2, 0, Math.max(0, 1 - height))
      : (y0 + y1) / 2 - ((top + bottom) / 2) * height
  return { x: (x0 + x1) / 2 - ((left + right) / 2) * width, y, width, height }
}

/** From the photo to the canvas's pixels. */
export const toCanvas =
  (crop: Crop, canvas: Size) =>
  ([x, y]: Point): Point => [
    ((x - crop.x) / crop.width) * canvas.width,
    ((y - crop.y) / crop.height) * canvas.height,
  ]
export const quadToCanvas = (quad: Quad, crop: Crop, canvas: Size) =>
  quad.map(toCanvas(crop, canvas)) as unknown as Quad
export const moveQuad = (from: Quad, to: Quad, t: number) =>
  from.map(([x, y], i) => [mix(x, to[i]![0], t), mix(y, to[i]![1], t)]) as unknown as Quad
export const rectangle = (x: number, y: number, width: number, height: number): Quad => [
  [x, y],
  [x + width, y],
  [x + width, y + height],
  [x, y + height],
]

/** The perspective that takes the unit square to a quad, row by row. */
export function squareTo([a, b, c, d]: Quad): number[] {
  const sumX = a[0] - b[0] + c[0] - d[0]
  const sumY = a[1] - b[1] + c[1] - d[1]
  const [bx, by, dx, dy] = [b[0] - c[0], b[1] - c[1], d[0] - c[0], d[1] - c[1]]
  const det = bx * dy - dx * by
  const g = (sumX * dy - dx * sumY) / det
  const h = (bx * sumY - sumX * by) / det
  return [
    ...[b[0] - a[0] + g * b[0], d[0] - a[0] + h * d[0], a[0]],
    ...[b[1] - a[1] + g * b[1], d[1] - a[1] + h * d[1], a[1]],
    ...[g, h, 1],
  ]
}
export function invert(m: readonly number[]): number[] {
  const [a, b, c, d, e, f, g, h, i] = m as [
    ...[number, number, number],
    ...[number, number, number],
    ...[number, number, number],
  ]
  const [A, B, C] = [e * i - f * h, f * g - d * i, d * h - e * g]
  const det = a * A + b * B + c * C
  return [
    ...[A, c * h - b * i, b * f - c * e],
    ...[B, a * i - c * g, c * d - a * f],
    ...[C, b * g - a * h, a * e - b * d],
  ].map((value) => value / det)
}
