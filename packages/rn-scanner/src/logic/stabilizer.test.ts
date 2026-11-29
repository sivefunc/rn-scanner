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
  test('identical detections reach stability 1', () => {
    const s = createStabilizer()
    let last = s.push(det(A), 0)
    for (let i = 1; i < 8; i++) last = s.push(det(A), i * 33)
    expect(last.stability).toBe(1)
    expect(last.quad).toEqual(A)
  })

  test('alternating far-apart quads stay at or below 0.5', () => {
    const s = createStabilizer()
    for (let i = 0; i < 40; i++) {
      const state = s.push(det(i % 2 === 0 ? A : B), i * 33)
      if (i >= 8) expect(state.stability).toBeLessThanOrEqual(0.5)
    }
  })

  test('a not-found detection clears the state', () => {
    const s = createStabilizer()
    for (let i = 0; i < 8; i++) s.push(det(A), i * 33)
    expect(s.push(det(A, false), 300)).toEqual({ quad: null, displayQuad: null, stability: 0 })
    expect(s.push(det(A), 333).stability).toBe(1 / 8)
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
    const portrait = createStabilizer({ window: 2, aspect: 3 / 4 })
    portrait.push(det(A), 0)
    expect(portrait.push(det(shifted), 33).stability).toBe(1)
    const square = createStabilizer({ window: 2, aspect: 1 })
    square.push(det(A), 0)
    expect(square.push(det(shifted), 33).stability).toBe(0.5)
  })
})
