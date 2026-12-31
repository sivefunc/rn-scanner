import { describe, expect, test } from 'bun:test'
import { benchLine, type PerfSample, STEPS, stepsOf, summarize } from './perf'

const sample = (ms: number): PerfSample =>
  Object.fromEntries(STEPS.map((k) => [k, ms])) as PerfSample

describe('summarize', () => {
  test('nearest-rank p50 and p95 of 1..100 are 50 and 95', () => {
    // Shuffled: the order of arrival must not matter.
    const values = Array.from({ length: 100 }, (_, i) => ((i * 37) % 100) + 1)
    const s = summarize(values.map(sample), 1000, 25)
    expect(s.inferMs).toEqual({ p50: 50, p95: 95 })
    expect(s.foundShare).toBe(0.25)
  })

  test('one sample is both percentiles', () => {
    expect(summarize([sample(7)], 1000, 0).copyMs).toEqual({ p50: 7, p95: 7 })
  })

  test('600 samples over 120 s are 5 detections per second', () => {
    expect(summarize(Array(600).fill(sample(1)), 120_000, 0).detectionsPerS).toBe(5)
  })
})

describe('stepsOf', () => {
  const timings = {
    startMs: 1000,
    copyMs: 1,
    preprocessMs: 4,
    inferMs: 100,
    decodeMs: 0.5,
    measureMs: 2,
    totalMs: 110,
  }

  test('what the steps leave of the total is waiting, and the rest is delivery', () => {
    const s = stepsOf(timings, 960, 1113)
    expect(s.cameraMs).toBe(40)
    expect(s.waitMs).toBeCloseTo(2.5)
    expect(s.deliverMs).toBe(3)
  })
})

test('benchLine stays under 1,000 characters', () => {
  const line = benchLine(
    summarize([sample(123456.789)], 120_000, 1),
    'a-provider-name-of-some-length',
    'android',
  )
  expect(line.startsWith('RNSCANNER_BENCH {')).toBe(true)
  expect(line.length).toBeLessThan(1000)
})

test('benchLine gives the host script its fields, to 0.01, and null without samples', () => {
  const read = (line: string) => JSON.parse(line.slice('RNSCANNER_BENCH '.length))
  // Three results in 7 s are 0.4285... a second, one with a page is 0.333... Nearest rank of three:
  // p50 is the second value, p95 the third.
  const samples = [sample(1.236), sample(1.236), sample(2.344)]
  const told = read(benchLine(summarize(samples, 7000, 1), 'a-model', 'android'))
  expect(told).toMatchObject({
    provider: 'a-model',
    platform: 'android',
    detectionsPerS: 0.43,
    foundShare: 0.33,
    cameraMs: { p50: 1.24, p95: 2.34 },
    drawMs: { p50: 1.24, p95: 2.34 },
  })
  expect(read(benchLine(summarize([], 7000, 0), 'a-model', 'web')).cameraMs).toBeNull()
})
