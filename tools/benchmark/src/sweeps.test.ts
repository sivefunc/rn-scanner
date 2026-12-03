import { expect, test } from 'bun:test'
import { aggregateGroups, polygonArea } from './metrics'
import { cutFrames, SIZES, sizesFrames, visibleShare } from './sweeps'
import { drawScene, HEIGHT, WIDTH } from './synthetic'

const bbox = (q: readonly { x: number; y: number }[]) => {
  const xs = q.map((p) => p.x)
  const ys = q.map((p) => p.y)
  return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) }
}

test('sizes: each page covers its size of the frame, centered, inside it, at its pose', () => {
  const frames = sizesFrames()
  expect(frames.length).toBe(375)
  for (const f of frames) {
    const size = Number(f.group.split(' ')[1])
    expect(SIZES).toContain(size as (typeof SIZES)[number])
    expect(f.params.coverage).toBe(size)
    expect(Math.abs(polygonArea(f.quad) / (WIDTH * HEIGHT) - size)).toBeLessThan(1e-9)
    const b = bbox(f.quad)
    expect(b.x0).toBeGreaterThanOrEqual(0)
    expect(b.y0).toBeGreaterThanOrEqual(0)
    expect(b.x1).toBeLessThanOrEqual(WIDTH)
    expect(b.y1).toBeLessThanOrEqual(HEIGHT)
    expect(Math.abs((b.x0 + b.x1) / 2 - WIDTH / 2)).toBeLessThan(1e-6)
    expect(Math.abs((b.y0 + b.y1) / 2 - HEIGHT / 2)).toBeLessThan(1e-6)
    const tilted = f.group.startsWith('tilted')
    expect(f.params.tiltDeg).toBe(tilted ? 20 : 5)
    expect(f.params.rotationDeg).toBe(!tilted && f.seed >= 30 ? 183 : 3)
  }
})

test('sizes: a seed keeps its scene at every size, and only pages that fit are kept', () => {
  const frames = sizesFrames().filter((f) => f.seed === 4)
  const free = drawScene(4, 'page')
  for (const f of frames) {
    expect(f.params.background).toBe(free.params.background)
    expect(f.params.gain).toBe(free.params.gain)
    expect(f.params.aspect).toBe(free.params.aspect)
  }
  // A 3:1 receipt does not fit a 3:4 frame at half its area.
  const receipts = sizesFrames().filter((f) => f.params.aspect === 3)
  expect(receipts.length).toBeGreaterThan(0)
  expect(receipts.every((f) => f.params.coverage < 0.5)).toBe(true)
})

test('cut: the cut share of the page lies beyond one side, and part of the page stays in view', () => {
  const frames = cutFrames()
  expect(frames.length).toBe(114)
  for (const f of frames) {
    const share = Number(f.group.split(' ')[0])
    const cut = f.placement.cut
    if (!cut) throw new Error(`${f.id} has no cut`)
    expect(cut.share).toBe(share)
    expect(Math.abs(polygonArea(f.quad) / (WIDTH * HEIGHT) - f.params.coverage)).toBeLessThan(1e-9)
    const b = bbox(f.quad)
    const beyond = {
      left: -b.x0 / (b.x1 - b.x0),
      right: (b.x1 - WIDTH) / (b.x1 - b.x0),
      top: -b.y0 / (b.y1 - b.y0),
      bottom: (b.y1 - HEIGHT) / (b.y1 - b.y0),
    }
    expect(Math.abs(beyond[cut.side] - share)).toBeLessThan(1e-9)
    for (const side of ['left', 'right', 'top', 'bottom'] as const) {
      if (side !== cut.side) expect(beyond[side]).toBeLessThanOrEqual(0)
    }
    const visible = visibleShare(f.quad)
    expect(visible).toBeGreaterThan(0.5)
    expect(visible).toBeLessThan(1)
  }
})

test('visibleShare: half a square outside the frame is 0.5, a page in view is 1', () => {
  const sq = (x: number, y: number, s: number) =>
    [
      { x, y },
      { x: x + s, y },
      { x: x + s, y: y + s },
      { x, y: y + s },
    ] as const
  expect(visibleShare(sq(-50, 100, 100))).toBeCloseTo(0.5, 12)
  expect(visibleShare(sq(WIDTH - 25, HEIGHT - 25, 100))).toBeCloseTo(0.0625, 12)
  expect(visibleShare(sq(10, 10, 100))).toBe(1)
})

test('aggregateGroups: a missed page counts with JI 0, scenes with no page are left out', () => {
  const row = (group: string, found: boolean, ji: number | null, hasDocument = true) => ({
    group,
    background: 'noise',
    hasDocument,
    found,
    ji,
    cornerErrPct: null,
  })
  expect(
    aggregateGroups([
      row('upright 0.2', true, 0.9),
      row('upright 0.2', false, 0),
      row('upright 0.8', true, 0.5),
      row('upright 0.8', true, null, false),
    ]),
  ).toEqual({
    'upright 0.2': { frames: 2, found: 1, meanJI: 0.45 },
    'upright 0.8': { frames: 1, found: 1, meanJI: 0.5 },
  })
})
