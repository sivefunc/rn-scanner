import { describe, expect, test } from 'bun:test'
import { benchLine, type PerfSample, summarize } from './perf'

const sample = (ms: number, tMs = 0): PerfSample => ({
  tMs,
  preprocessMs: ms,
  inferMs: ms,
  decodeMs: ms,
})

describe('summarize', () => {
  test('nearest-rank p50 and p95 of 1..100 are 50 and 95', () => {
    // Shuffled: the order of arrival must not matter.
    const values = Array.from({ length: 100 }, (_, i) => ((i * 37) % 100) + 1)
    const s = summarize(
      values.map((v) => sample(v)),
      1000,
    )
    expect(s.inferMs).toEqual({ p50: 50, p95: 95 })
    expect(s.totalMs).toEqual({ p50: 150, p95: 285 })
  })

  test('one sample is both percentiles', () => {
    const s = summarize([sample(7)], 1000)
    expect(s.preprocessMs).toEqual({ p50: 7, p95: 7 })
  })

  test('600 samples over 120 s are 5 detections per second', () => {
    const samples = Array.from({ length: 600 }, (_, i) => sample(1, i * 200))
    expect(summarize(samples, 120_000).detectionsPerS).toBe(5)
  })
})

test('benchLine stays under 1,000 characters', () => {
  const s = summarize([sample(123456.789)], 120_000)
  const line = benchLine(s, 'a-provider-name-of-some-length', 'android')
  expect(line.startsWith('RNSCANNER_BENCH {')).toBe(true)
  expect(line.length).toBeLessThan(1000)
})
