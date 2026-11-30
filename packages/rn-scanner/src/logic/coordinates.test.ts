import { describe, expect, test } from 'bun:test'
import { frameQuadToPhoto, frameToView, viewToFrame, visibleRegion } from './coordinates'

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

describe('visibleRegion', () => {
  // A 3:4 portrait frame in a 9:16 view (taller than the frame).
  const portrait = { width: 3, height: 4 }
  const tall = { width: 9, height: 16 }

  test('cover crops the sides: scale 4, the frame is 12 wide in a 9 wide view', () => {
    const r = visibleRegion(portrait, tall, 'cover', false)
    expect(r.x).toBeCloseTo(0.125, 9)
    expect(r.w).toBeCloseTo(0.75, 9)
    expect(r.y).toBeCloseTo(0, 9)
    expect(r.h).toBeCloseTo(1, 9)
  })

  test('contain shows the whole frame', () => {
    const r = visibleRegion(portrait, tall, 'contain', false)
    expect(r).toEqual({ x: 0, y: 0, w: 1, h: 1 })
  })

  test('cover in a view of the frame aspect shows the whole frame', () => {
    const r = visibleRegion(portrait, { width: 300, height: 400 }, 'cover', false)
    expect(r.x).toBeCloseTo(0, 9)
    expect(r.w).toBeCloseTo(1, 9)
    expect(r.h).toBeCloseTo(1, 9)
  })

  test('cover crops the top and bottom of a frame wider than the view is tall', () => {
    // 4:3 frame in a 4:2 view: scale 1, the frame is 3 tall in a 2 tall view.
    const r = visibleRegion({ width: 4, height: 3 }, { width: 4, height: 2 }, 'cover', false)
    expect(r.y).toBeCloseTo(1 / 6, 9)
    expect(r.h).toBeCloseTo(2 / 3, 9)
    expect(r.w).toBeCloseTo(1, 9)
  })

  test('a mirrored preview crops the same amount', () => {
    const r = visibleRegion(portrait, tall, 'cover', true)
    expect(r.x).toBeCloseTo(0.125, 9)
    expect(r.w).toBeCloseTo(0.75, 9)
  })
})

describe('frameQuadToPhoto', () => {
  const quad = [
    { x: 0.1, y: 0.2 },
    { x: 0.9, y: 0.1 },
    { x: 0.8, y: 0.9 },
    { x: 0.2, y: 0.8 },
  ] as const

  test('the same quad, corner for corner, when frame and photo share the aspect ratio', () => {
    const out = frameQuadToPhoto(quad, { width: 720, height: 1280 }, { width: 2160, height: 3840 })
    out.forEach((p, i) => {
      expect(p.x).toBeCloseTo(quad[i]?.x as number, 9)
      expect(p.y).toBeCloseTo(quad[i]?.y as number, 9)
    })
  })

  test('a 9:16 frame sits in the middle 75 % of a 3:4 photo, full height', () => {
    const out = frameQuadToPhoto(quad, { width: 720, height: 1280 }, { width: 3024, height: 4032 })
    // The frame is 0.5625 / 0.75 = 0.75 of the photo's width, centered: x' = 0.125 + 0.75 x.
    out.forEach((p, i) => {
      expect(p.x).toBeCloseTo(0.125 + 0.75 * (quad[i]?.x as number), 9)
      expect(p.y).toBeCloseTo(quad[i]?.y as number, 9)
    })
  })
})
