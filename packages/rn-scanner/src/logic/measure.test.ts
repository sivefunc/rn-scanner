import { describe, expect, test } from 'bun:test'
import { createScanner, type ScannerInput } from '../scanner'
import type { Quad } from '../types'
import { visibleRegion } from './coordinates'
import { measureQuadIn } from './measure'
import type { QualityThresholds } from './quality'

// Fixed limits for the logic under test, apart from the calibrated presets, so a new calibration
// does not change what these tests check.
const THRESHOLDS: QualityThresholds = {
  minCoverage: 0.25,
  maxCoverage: 0.9,
  maxAngleDevDeg: 25,
  minBrightness: 0.25,
  maxGlare: 0.02,
  minSharpness: 80,
}

/** The quad of the example's `page-rotated` frame, normalized in its 768x1024 image. */
const FRAME_2: Quad = [
  { x: 250 / 768, y: 120 / 1024 },
  { x: 690 / 768, y: 215 / 1024 },
  { x: 560 / 768, y: 845 / 1024 },
  { x: 120 / 768, y: 750 / 1024 },
]
/** The quad of `page-straight`, fully in view. */
const FRAME_1: Quad = [
  { x: 150 / 768, y: 170 / 1024 },
  { x: 618 / 768, y: 170 / 1024 },
  { x: 618 / 768, y: 830 / 1024 },
  { x: 150 / 768, y: 830 / 1024 },
]
const IMAGE = { width: 768, height: 1024 }
const VIEW = { width: 392.73, height: 755.27 }
/** What a phone-shaped view shows of the 768x1024 image: its middle 69 % in width (cover). */
const REGION = visibleRegion(IMAGE, VIEW, 'cover', false, IMAGE)

describe('measureQuadIn', () => {
  test('equals the native detector on the notebook photo (self-test: 0.192, 8.4 degrees)', () => {
    const q: Quad = [
      { x: 0.285286, y: 0.410492 },
      { x: 0.675617, y: 0.339869 },
      { x: 0.75357, y: 0.769131 },
      { x: 0.30092, y: 0.871296 },
    ]
    const m = measureQuadIn(q, 1280 / 853, { x: 0, y: 0, w: 1, h: 1 })
    expect(m.coverage).toBeCloseTo(0.192, 3)
    expect(m.maxAngleDevDeg).toBeCloseTo(8.4, 1)
    expect(m.touchesEdge).toBe(false)
  })

  test('the whole image: a centered rectangle, coverage and angles as expected', () => {
    const whole = { x: 0, y: 0, w: 1, h: 1 }
    const m = measureQuadIn(FRAME_1, 768 / 1024, whole)
    expect(m.coverage).toBeCloseTo((468 * 660) / (768 * 1024), 5)
    expect(m.maxAngleDevDeg).toBeCloseTo(0, 3)
    expect(m.touchesEdge).toBe(false)
  })

  test('a page cut by the view edge touches it; one inside does not', () => {
    expect(REGION.x).toBeGreaterThan(0.1)
    expect(measureQuadIn(FRAME_2, 768 / 1024, REGION).touchesEdge).toBe(true)
    expect(measureQuadIn(FRAME_2, 768 / 1024, { x: 0, y: 0, w: 1, h: 1 }).touchesEdge).toBe(false)
    expect(measureQuadIn(FRAME_1, 768 / 1024, REGION).touchesEdge).toBe(false)
  })

  test('coverage is against the region: the same page covers more of a smaller region', () => {
    const whole = measureQuadIn(FRAME_1, 768 / 1024, { x: 0, y: 0, w: 1, h: 1 }).coverage
    const part = measureQuadIn(FRAME_1, 768 / 1024, REGION).coverage
    expect(part / whole).toBeCloseTo(1 / REGION.w, 5)
  })
})

describe('a replay result cut by the view edge', () => {
  /** `detectImage`'s result for FRAME_2: measured against the whole image, so nothing touches. */
  const input = (t: number, quad: Quad, region: typeof REGION): ScannerInput => ({
    found: true,
    quad,
    confidence: 0.9,
    peaks: [0.9, 0.9, 0.9, 0.9],
    photo: { brightness: 0.6, glare: 0, sharpness: 500 },
    metrics: measureQuadIn(quad, 768 / 1024, region),
    frame: { ...IMAGE, timestampMs: t, mirrored: false },
  })

  test('against the visible region it is partial and never fires; against the whole image it does', () => {
    const whole = { x: 0, y: 0, w: 1, h: 1 }
    for (const [region, expectFire] of [
      [REGION, false],
      [whole, true],
    ] as const) {
      const scanner = createScanner()
      let fired = false
      let guidance = ''
      for (let t = 0; t <= 4000; t += 200) {
        const u = scanner.push(input(t, FRAME_2, region), {
          view: { ...VIEW, mode: 'cover' },
          quality: THRESHOLDS,
        })
        fired = fired || u.fire
        guidance = u.state.guidance
      }
      expect(fired).toBe(expectFire)
      expect(guidance).toBe(expectFire ? 'ready' : 'partial')
    }
  })

  test('a page fully in view still captures against the region', () => {
    const scanner = createScanner()
    let fired = false
    for (let t = 0; t <= 4000; t += 200) {
      fired =
        scanner.push(input(t, FRAME_1, REGION), {
          view: { ...VIEW, mode: 'cover' },
          quality: THRESHOLDS,
        }).fire || fired
    }
    expect(fired).toBe(true)
  })
})
