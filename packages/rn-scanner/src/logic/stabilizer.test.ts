import { describe, expect, test } from 'bun:test'
import type { Detection, Quad } from '../types'
import { createStabilizer } from './stabilizer'

const A: Quad = [
  { x: 0.1, y: 0.1 },
  { x: 0.9, y: 0.1 },
  { x: 0.9, y: 0.9 },
  { x: 0.1, y: 0.9 },
]
const B: Quad = [
  { x: 0.3, y: 0.2 },
  { x: 0.7, y: 0.3 },
  { x: 0.8, y: 0.7 },
  { x: 0.2, y: 0.8 },
]

const det = (quad: Quad, found = true): Detection => ({
  found,
  quad,
  confidence: 0.9,
  peaks: [0.9, 0.9, 0.9, 0.9],
})

/** Deterministic noise in [-1, 1). */
function rng(seed: number): () => number {
  let s = seed
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296
    return (s / 4294967296) * 2 - 1
  }
}

const variance = (xs: number[]): number => {
  const mean = xs.reduce((a, b) => a + b, 0) / xs.length
  return xs.reduce((a, b) => a + (b - mean) ** 2, 0) / xs.length
}

describe('createStabilizer', () => {
  test('identical detections reach stability 1 from the second one', () => {
    const s = createStabilizer()
    expect(s.push(det(A), 0).stability).toBe(0.5)
    let last = s.push(det(A), 33)
    expect(last.stability).toBe(1)
    for (let i = 2; i < 30; i++) last = s.push(det(A), i * 33)
    expect(last.stability).toBe(1)
    expect(last.quad).toEqual(A)
  })

  test('alternating far-apart quads never look steady', () => {
    const s = createStabilizer()
    for (let i = 0; i < 40; i++) {
      const state = s.push(det(i % 2 === 0 ? A : B), i * 33)
      expect(state.stability).toBeLessThan(0.75)
      // Once the 600 ms window holds 19 detections, at most 10 match the latest.
      if (i >= 18) expect(state.stability).toBeLessThanOrEqual(10 / 19)
    }
  })

  test('a miss within graceMs keeps the state, a longer one clears it', () => {
    const s = createStabilizer()
    let state = s.push(det(A), 0)
    for (let i = 1; i < 8; i++) state = s.push(det(A), i * 33)
    // One missed detection: the overlay and the stability do not blink.
    expect(s.push(det(A, false), 264)).toEqual({ ...state, stale: true })
    expect(s.push(det(A), 297).stability).toBe(1)
    // Misses for more than 500 ms since the last detection: the document is gone.
    expect(s.push(det(A, false), 700)).toEqual({ ...state, stale: true })
    expect(s.push(det(A, false), 800)).toEqual({
      quad: null,
      displayQuad: null,
      stability: 0,
      stale: false,
    })
    expect(s.push(det(A), 833).stability).toBe(0.5)
  })

  test('a pause longer than graceMs starts afresh', () => {
    const s = createStabilizer()
    s.push(det(A), 0)
    expect(s.push(det(A), 33).stability).toBe(1)
    expect(s.push(det(A), 60_000).stability).toBe(0.5)
  })

  test('push works without its object', () => {
    const { push } = createStabilizer()
    push(det(A), 0)
    expect(() => push(det(A, false), 10_000)).not.toThrow()
  })

  test('the displayed quad jitters less than the input', () => {
    const s = createStabilizer()
    const noise = rng(7)
    const input: number[] = []
    const shown: number[] = []
    for (let i = 0; i < 120; i++) {
      const j = (): number => 0.005 * noise()
      const quad = A.map((p) => ({ x: p.x + j(), y: p.y + j() })) as unknown as Quad
      const state = s.push(det(quad), i * 33)
      if (i >= 30) {
        input.push(quad[0].x)
        shown.push(state.displayQuad?.[0].x ?? Number.NaN)
      }
    }
    expect(variance(shown)).toBeLessThan(variance(input))
  })

  test('a change of which corner is named TL is still the same quad', () => {
    // A blank page with no clear top: the detector may start the corner list anywhere.
    const s = createStabilizer()
    let last = s.push(det(A), 0)
    for (let i = 1; i < 8; i++) {
      const k = i % 4
      const relabeled = [0, 1, 2, 3].map((j) => A[(j + k) % 4]) as unknown as Quad
      last = s.push(det(relabeled), i * 33)
      // The drawn quad keeps its corners where they were instead of spinning.
      expect(last.displayQuad).toEqual(A)
    }
    expect(last.stability).toBe(1)
  })

  test('tolerance is measured in pixel-proportional space', () => {
    // A horizontal move of 0.03 is 0.0225 of a 3:4 diagonal-unit in x only when aspect is applied:
    // sqrt((0.03*0.75)^2)/1.25 = 0.018 < 0.02 matches at aspect 3/4, not at aspect 1 (0.0212).
    const shifted = A.map((p) => ({ x: p.x + 0.03, y: p.y })) as unknown as Quad
    const portrait = createStabilizer({ windowMs: 100, aspect: 3 / 4 })
    portrait.push(det(A), 0)
    expect(portrait.push(det(shifted), 33).stability).toBe(1)
    // At aspect 1 the start of the 33 ms between the two is out of tolerance.
    const square = createStabilizer({ windowMs: 100, aspect: 1 })
    square.push(det(A), 0)
    expect(square.push(det(shifted), 33).stability).toBeLessThan(1)
  })

  test('a steady drift gives the same stability at any detection rate', () => {
    // 4.5% of the diagonal per second: within the 0.02 tolerance of the latest position for the
    // last 444 ms of the 600 ms window, 0.74 of it. Counting detections instead gave 0.75 at
    // 5 Hz, 0.71 at 10 Hz and 0.74 at 30 Hz.
    const aspect = 3 / 4
    const xPerDiagonal = Math.hypot(aspect, 1) / aspect
    const at2s = (rate: number): number => {
      const s = createStabilizer({ aspect })
      let stability = 0
      for (let i = 0; i <= 2 * rate; i++) {
        const t = (i * 1000) / rate
        const dx = ((0.045 * t) / 1000) * xPerDiagonal
        stability = s.push(
          det(A.map((p) => ({ x: p.x + dx, y: p.y })) as unknown as Quad),
          t,
        ).stability
      }
      return stability
    }
    for (const rate of [5, 10, 30]) expect(at2s(rate)).toBeCloseTo(0.02 / 0.045 / 0.6, 6)
  })

  // N3 of the plan 1 re-review: a bridged miss looked the same as a detection.
  test('a bridged miss is marked stale, a detection is not', () => {
    const s = createStabilizer()
    expect(s.push(det(A), 0).stale).toBe(false)
    const miss = s.push(det(A, false), 33)
    expect(miss.stale).toBe(true)
    expect(miss.quad).toEqual(A)
    expect(s.push(det(A), 66).stale).toBe(false)
  })

  // N2 of the plan 1 re-review: below 2 detections per second a still page stayed at 0.5.
  test('a still page reaches stability 1 at 1.5 and 1.9 detections per second', () => {
    for (const interval of [667, 526]) {
      const s = createStabilizer()
      let state = s.push(det(A), 0)
      for (let i = 1; i < 6; i++) state = s.push(det(A), i * interval)
      expect(state.stability).toBe(1)
    }
  })

  test('at 1.5 per second one miss is bridged, a long gap still clears', () => {
    const s = createStabilizer()
    for (let i = 0; i < 6; i++) s.push(det(A), i * 667)
    expect(s.push(det(A, false), 6 * 667).stale).toBe(true)
    // 30 s of nothing: not a slow detector, a gone document (the median ignores one long gap).
    expect(s.push(det(A), 6 * 667 + 30_000).stability).toBe(0.5)
  })
})
