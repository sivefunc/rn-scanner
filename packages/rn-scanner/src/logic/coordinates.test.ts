import { describe, expect, test } from 'bun:test'
import { frameToView, viewToFrame } from './coordinates'

const frame = { width: 4, height: 3 }
const view = { width: 900, height: 1600 }

describe('coordinates', () => {
  test('cover on a 4:3 frame in a 9:16 view crops the sides', () => {
    // Scale is 1600/3, so the frame is 2133.33 x 1600 px, centered: 616.67 px cropped per side.
    const left = (900 - (4 * 1600) / 3) / 2
    const tl = frameToView({ x: 0, y: 0 }, frame, view, 'cover', false)
    expect(tl.x).toBeCloseTo(left, 6)
    expect(tl.y).toBeCloseTo(0, 6)
    const c = frameToView({ x: 0.5, y: 0.5 }, frame, view, 'cover', false)
    expect(c.x).toBeCloseTo(450, 6)
    expect(c.y).toBeCloseTo(800, 6)
    const br = frameToView({ x: 1, y: 1 }, frame, view, 'cover', false)
    expect(br.x).toBeCloseTo(900 - left, 6)
    expect(br.y).toBeCloseTo(1600, 6)
  })

  test('contain letterboxes top and bottom', () => {
    // Scale is 900/4, so the frame is 900 x 675 px, centered: 462.5 px of bar above and below.
    const tl = frameToView({ x: 0, y: 0 }, frame, view, 'contain', false)
    expect(tl.x).toBeCloseTo(0, 6)
    expect(tl.y).toBeCloseTo(462.5, 6)
    const br = frameToView({ x: 1, y: 1 }, frame, view, 'contain', false)
    expect(br.x).toBeCloseTo(900, 6)
    expect(br.y).toBeCloseTo(1137.5, 6)
  })

  test('mirroring flips x only', () => {
    const p = { x: 0.2, y: 0.7 }
    const a = frameToView(p, frame, view, 'cover', false)
    const b = frameToView(p, frame, view, 'cover', true)
    expect(b.x).toBeCloseTo(900 - a.x, 6)
    expect(b.y).toBeCloseTo(a.y, 6)
  })

  test('viewToFrame inverts frameToView for every mode and mirroring', () => {
    const points = [
      { x: 0, y: 0 },
      { x: 1, y: 1 },
      { x: 0.2, y: 0.7 },
      { x: 0.5, y: 0.5 },
      { x: -0.1, y: 1.2 },
    ]
    const views = [view, { width: 1600, height: 900 }, { width: 500, height: 500 }]
    for (const mode of ['cover', 'contain'] as const)
      for (const mirrored of [false, true])
        for (const v of views)
          for (const p of points) {
            const back = viewToFrame(
              frameToView(p, frame, v, mode, mirrored),
              frame,
              v,
              mode,
              mirrored,
            )
            expect(Math.abs(back.x - p.x)).toBeLessThan(1e-6)
            expect(Math.abs(back.y - p.y)).toBeLessThan(1e-6)
          }
  })
})
