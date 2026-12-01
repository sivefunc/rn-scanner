import { expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { polygonArea } from './metrics'
import { ASPECTS, drawScene, HEIGHT, PAGE_SEEDS, renderScene, WIDTH } from './synthetic'

const hash = (data: Uint8ClampedArray) => createHash('sha256').update(data).digest('hex')

test('the same seed gives the same pixels', () => {
  expect(hash(renderScene(3, 'page').pixels.data)).toBe(hash(renderScene(3, 'page').pixels.data))
  expect(hash(renderScene(1003, 'empty').pixels.data)).toBe(
    hash(renderScene(1003, 'empty').pixels.data),
  )
})

test('a scene with no document has no quad', () => {
  const s = renderScene(1000, 'empty')
  expect(s.quad).toBeNull()
  expect([s.pixels.width, s.pixels.height]).toEqual([WIDTH, HEIGHT])
})

test("seed 7: the quad's share of the frame is the coverage drawn", () => {
  const { quad, params } = renderScene(7, 'page')
  if (!quad) throw new Error('seed 7 has no quad')
  expect(Math.abs(polygonArea(quad) / (WIDTH * HEIGHT) - params.coverage)).toBeLessThan(0.01)
})

test('parameters stay in their ranges and quads in the frame over seeds 0..999', () => {
  for (let seed = PAGE_SEEDS.first; seed < PAGE_SEEDS.first + PAGE_SEEDS.count; seed++) {
    const { quad, params: p } = drawScene(seed, 'page')
    expect(ASPECTS).toContain(p.aspect as (typeof ASPECTS)[number])
    expect(p.coverage).toBeGreaterThanOrEqual(0.08)
    expect(p.coverage).toBeLessThanOrEqual(0.92)
    expect(p.rotationDeg).toBeGreaterThanOrEqual(0)
    expect(p.rotationDeg).toBeLessThan(360)
    expect(p.tiltDeg).toBeGreaterThanOrEqual(0)
    expect(p.tiltDeg).toBeLessThanOrEqual(35)
    expect(p.gain).toBeGreaterThanOrEqual(0.3)
    expect(p.gain).toBeLessThanOrEqual(1.2)
    expect(p.blurSigma).toBeGreaterThanOrEqual(0)
    expect(p.blurSigma).toBeLessThanOrEqual(3)
    for (const c of quad ?? []) {
      expect(c.x).toBeGreaterThanOrEqual(0)
      expect(c.x).toBeLessThanOrEqual(WIDTH)
      expect(c.y).toBeGreaterThanOrEqual(0)
      expect(c.y).toBeLessThanOrEqual(HEIGHT)
    }
  }
})
