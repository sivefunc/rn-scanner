import { describe, expect, test } from 'bun:test'
import type { Point, Quad } from './catalog'
import { around, cover, invert, quadToCanvas, squareTo } from './geometry'

const QUAD: Quad = [
  [0.34, 0.31],
  [0.75, 0.35],
  [0.87, 0.87],
  [0.22, 0.86],
]
/** A point through a perspective. */
function apply(m: readonly number[], [x, y]: Point): Point {
  const w = m[6]! * x + m[7]! * y + m[8]!
  return [(m[0]! * x + m[1]! * y + m[2]!) / w, (m[3]! * x + m[4]! * y + m[5]!) / w]
}

describe('squareTo', () => {
  test('takes the corners of the square to those of the page, in the order of the library', () => {
    const m = squareTo(QUAD)
    const square: Quad = [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ]
    for (const [i, corner] of square.entries()) {
      const [x, y] = apply(m, corner)
      expect(x).toBeCloseTo(QUAD[i]![0], 10)
      expect(y).toBeCloseTo(QUAD[i]![1], 10)
    }
  })
  test('and its inverse brings them back', () => {
    const back = invert(squareTo(QUAD))
    const [x, y] = apply(back, QUAD[2])
    expect(x).toBeCloseTo(1, 9)
    expect(y).toBeCloseTo(1, 9)
  })
})

describe('crops', () => {
  const photo = { width: 960, height: 640 }
  test('cover shows no more than the photo, wherever it is centered', () => {
    for (const at of [
      [0, 0],
      [1, 1],
      [0.5, 0.2],
    ] as const) {
      const { x, y, width, height } = cover(photo, { width: 1600, height: 300 }, at, 1.2)
      expect(Math.min(x, y)).toBeGreaterThanOrEqual(0)
      expect(x + width).toBeLessThanOrEqual(1 + 1e-9)
      expect(y + height).toBeLessThanOrEqual(1 + 1e-9)
    }
  })
  test('around keeps the whole page across the canvas, also in a tall one', () => {
    for (const canvas of [
      { width: 1100, height: 640 },
      { width: 350, height: 600 },
    ]) {
      const page = quadToCanvas(QUAD, around(photo, canvas, QUAD, [0.07, 0.07, 0.93, 0.7]), canvas)
      for (const [x] of page) {
        expect(x).toBeGreaterThanOrEqual(0)
        expect(x).toBeLessThanOrEqual(canvas.width)
      }
    }
  })
})
