import { expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { polygonArea } from './metrics'
import { ASPECTS, drawScene, HEIGHT, PAGE_SEEDS, renderScene, WIDTH } from './synthetic'

const hash = (data: Uint8ClampedArray) => createHash('sha256').update(data).digest('hex')

// Four full-size scenes: about 4.5 s on a laptop, more on a CI runner, so past bun's 5 s default.
test('the same seed gives the same pixels', () => {
  expect(hash(renderScene(3, 'page').pixels.data)).toBe(hash(renderScene(3, 'page').pixels.data))
  expect(hash(renderScene(1003, 'empty').pixels.data)).toBe(
    hash(renderScene(1003, 'empty').pixels.data),
  )
}, 30_000)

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
  let shadows = 0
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
    expect(p.lightFalloff).toBeGreaterThanOrEqual(0)
    expect(p.lightFalloff).toBeLessThanOrEqual(0.4)
    expect(p.vignette).toBeGreaterThanOrEqual(0)
    expect(p.vignette).toBeLessThanOrEqual(0.35)
    if (p.castShadow !== 0) {
      expect(p.castShadow).toBeGreaterThanOrEqual(0.2)
      expect(p.castShadow).toBeLessThanOrEqual(0.55)
    }
    expect(p.pageShadow).toBeGreaterThanOrEqual(0.15)
    expect(p.pageShadow).toBeLessThanOrEqual(0.45)
    expect(p.noiseSigma).toBeGreaterThanOrEqual(1)
    expect(p.noiseSigma).toBeLessThanOrEqual(5)
    expect(Number.isInteger(p.jpegQuality)).toBe(true)
    expect(p.jpegQuality).toBeGreaterThanOrEqual(70)
    expect(p.jpegQuality).toBeLessThanOrEqual(90)
    for (const c of quad ?? []) {
      expect(c.x).toBeGreaterThanOrEqual(0)
      expect(c.x).toBeLessThanOrEqual(WIDTH)
      expect(c.y).toBeGreaterThanOrEqual(0)
      expect(c.y).toBeLessThanOrEqual(HEIGHT)
    }
    if (p.castShadow > 0) shadows++
  }
  // About one scene in three has a cast shadow.
  expect(shadows).toBeGreaterThan(250)
  expect(shadows).toBeLessThan(450)
})
