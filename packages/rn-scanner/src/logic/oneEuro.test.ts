import { describe, expect, test } from 'bun:test'
import { createOneEuro } from './oneEuro'

describe('createOneEuro', () => {
  test('the first sample passes through and a constant signal stays put', () => {
    const f = createOneEuro()
    expect(f(0.4, 0)).toBe(0.4)
    for (let t = 33; t < 1000; t += 33) expect(f(0.4, t)).toBeCloseTo(0.4, 12)
  })

  test('smooths a still signal harder than a fast one lags', () => {
    const still = createOneEuro()
    const fast = createOneEuro()
    still(0, 0)
    fast(0, 0)
    // A small step is damped; a big step still gets most of the way within a frame or two.
    expect(still(0.01, 33)).toBeLessThan(0.005)
    fast(0, 33)
    let v = 0
    for (let t = 66; t <= 200; t += 33) v = fast(1, t)
    expect(v).toBeGreaterThan(0.8)
  })

  test('a repeated timestamp does not divide by zero', () => {
    const f = createOneEuro()
    f(0.2, 100)
    expect(Number.isFinite(f(0.9, 100))).toBe(true)
  })
})
