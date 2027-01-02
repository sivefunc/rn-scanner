import { describe, expect, test } from 'bun:test'
import { createFallbackPolicy } from './fallback'

/**
 * Runs the policy over frames as a detector does. Each frame says what each model would find:
 * `.` neither, `m` only the main model, `f` only the fallback, `b` both. Returns, per frame, what
 * ran: `M` the main model, `F` the fallback, `B` the main model then the fallback (whose result
 * is the frame's). cpp/tests/fallbackPolicy_test.cpp has the same cases, so the native and the
 * web detectors switch alike.
 */
function run(afterMisses: number, frames: string): string {
  const policy = createFallbackPolicy(afterMisses)
  let out = ''
  for (const page of frames) {
    const mainFinds = page === 'm' || page === 'b'
    const fallbackFinds = page === 'f' || page === 'b'
    if (policy.onFallback) {
      policy.fallback(fallbackFinds)
      out += 'F'
    } else if (policy.main(mainFinds)) {
      policy.fallback(fallbackFinds)
      out += 'B'
    } else {
      out += 'M'
    }
  }
  return out
}

describe('fallback policy', () => {
  test('without a page, the fallback runs on every n-th frame, after the main model', () => {
    expect(run(3, '......')).toBe('MMBMMB')
  })

  test('a frame where the main model finds the page restarts the count', () => {
    expect(run(3, '..m..')).toBe('MMMMM')
  })

  test('after n misses the fallback takes over, and the main model gets a frame every n + 1', () => {
    expect(run(2, 'ffffffff')).toBe('MBFFBFFB')
  })

  test('the main model keeps the frames once it finds the page again', () => {
    expect(run(2, 'ffffbbb')).toBe('MBFFMMM')
  })

  test('the main model gets the next frame when the fallback loses the page', () => {
    expect(run(2, 'ff.ff')).toBe('MBFMB')
  })

  test('with n = 1 every miss of the main model tries the fallback on the same frame', () => {
    expect(run(1, 'f.f')).toBe('BFB')
  })

  test('afterMisses must be a whole number of at least 1', () => {
    expect(() => createFallbackPolicy(0)).toThrow(RangeError)
    expect(() => createFallbackPolicy(1.5)).toThrow(RangeError)
    expect(() => createFallbackPolicy(Number.NaN)).toThrow(RangeError)
  })
})
