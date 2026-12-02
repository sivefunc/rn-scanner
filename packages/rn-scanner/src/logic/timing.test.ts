// The decision layer on synthetic detection sequences: stabilizer -> guide -> auto-capture, at
// the detection rates of a budget phone (5 Hz) up to a fast one (30 Hz). The same motion must
// give the same decision at every rate.

import { describe, expect, test } from 'bun:test'
import type { Quad } from '../types'
import { createAutoCapture } from './autoCapture'
import { guide } from './guidance'
import type { QualityThresholds } from './quality'
import { createStabilizer } from './stabilizer'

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

const ASPECT = 3 / 4
const PAGE: Quad = [
  { x: 0.2, y: 0.2 },
  { x: 0.8, y: 0.2 },
  { x: 0.8, y: 0.8 },
  { x: 0.2, y: 0.8 },
]

interface Scenario {
  /** Detections per second. */
  rate: number
  /** Horizontal drift of the page, as a fraction of the image diagonal per second. */
  drift?: number
  /** One detection is missed at the start of every period of this many ms. */
  missEveryMs?: number
}

/** Time of the first capture within 20 s, or null. Every measurement but stability passes. */
function firstFire({ rate, drift = 0, missEveryMs }: Scenario): number | null {
  const stabilizer = createStabilizer({ aspect: ASPECT })
  const capture = createAutoCapture()
  // x units per diagonal: distances are measured with x scaled by the aspect.
  const xPerDiagonal = Math.hypot(ASPECT, 1) / ASPECT
  const dt = 1000 / rate
  for (let i = 0; i * dt <= 20_000; i++) {
    const t = i * dt
    const dx = ((drift * t) / 1000) * xPerDiagonal
    const quad = PAGE.map((p) => ({ x: p.x + dx, y: p.y })) as unknown as Quad
    const missed = missEveryMs !== undefined && i > 0 && t % missEveryMs < dt
    const state = stabilizer.push(
      { found: !missed, quad, confidence: 0.9, peaks: [0.9, 0.9, 0.9, 0.9] },
      t,
    )
    const { primary } = guide({
      found: state.quad !== null,
      metrics: { coverage: 0.5, maxAngleDevDeg: 2, touchesEdge: false },
      photo: { brightness: 0.6, glare: 0, sharpness: 500 },
      stability: state.stability,
      thresholds: THRESHOLDS,
    })
    if (capture.update(primary, t).fire) return t
  }
  return null
}

const RATES = [5, 10, 30]

describe('decision layer below 2 detections per second', () => {
  // A throttled budget phone: the plan 1 re-review found that nothing was ever captured.
  for (const rate of [1.5, 1.9]) {
    test(`${rate} Hz: a still page is captured within 3 s`, () => {
      expect(firstFire({ rate })).toBeLessThan(3000)
    })

    test(`${rate} Hz: a page drifting 10% of the diagonal per second never is`, () => {
      expect(firstFire({ rate, drift: 0.1 })).toBeNull()
    })
  }
})

describe('decision layer in time', () => {
  for (const rate of RATES) {
    test(`${rate} Hz: a still page is captured within 1.5 s`, () => {
      const t = firstFire({ rate })
      expect(t).not.toBeNull()
      expect(t ?? Number.POSITIVE_INFINITY).toBeLessThan(1500)
    })

    test(`${rate} Hz: a page drifting 3% of the diagonal per second is captured`, () => {
      expect(firstFire({ rate, drift: 0.03 })).not.toBeNull()
    })

    test(`${rate} Hz: a page drifting 10% of the diagonal per second never is`, () => {
      expect(firstFire({ rate, drift: 0.1 })).toBeNull()
    })

    // Near the 0.75 stability cutoff of `ready`: the page stays within the 0.02 tolerance of its
    // latest position for 80% (480 ms) or 70% (420 ms) of the 600 ms window.
    test(`${rate} Hz: a drift steady for 80% of the window is captured, 70% never is`, () => {
      expect(firstFire({ rate, drift: 0.02 / 0.48 })).not.toBeNull()
      expect(firstFire({ rate, drift: 0.02 / 0.42 })).toBeNull()
    })

    test(`${rate} Hz: one missed detection every 700 ms does not prevent the capture`, () => {
      const t = firstFire({ rate, missEveryMs: 700 })
      expect(t).not.toBeNull()
      expect(t ?? Number.POSITIVE_INFINITY).toBeLessThan(2000)
    })
  }
})
