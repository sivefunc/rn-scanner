import { describe, expect, test } from 'bun:test'
import {
  BIN_MIN_FRAMES,
  type Bin,
  binByValue,
  marginSetup,
  pickBin,
  pickMargin,
  pickMinConfidence,
  ruleOver,
} from './calibrate'

const bin = (lo: number, frames: number, medianJI: number): Bin => ({
  lo,
  hi: Number((lo + 0.05).toFixed(6)),
  frames,
  medianJI,
})

describe('the bin rule', () => {
  // A hand-made 3-bin table: the first bin fails, the second meets 0.95, the third meets 0.98.
  const table = [bin(0.1, 150, 0.9), bin(0.15, 120, 0.96), bin(0.2, 300, 0.985)]

  test('a minimum is the lower edge of the smallest bin that meets the JI', () => {
    expect(pickBin(table, 0.95, 'min')).toEqual({ bin: table[1] as Bin, limitedBy: 'ji' })
    expect(pickBin(table, 0.98, 'min')?.bin).toEqual(table[2] as Bin)
    expect(pickBin(table, 0.99, 'min')).toBeNull()
  })

  test('a maximum is the upper edge of the largest bin that meets the JI', () => {
    const r = ruleOver({ synthetic: table }, 0.95, 'max', 'r')
    expect(r.value).toBe(0.25)
    // Nothing above the third bin: the value is where the data stops.
    expect(r.limitedBy).toBe('data')
  })

  test(`a bin under ${BIN_MIN_FRAMES} frames is skipped, however good its median`, () => {
    const sparse = [bin(0.1, BIN_MIN_FRAMES - 1, 1), bin(0.15, BIN_MIN_FRAMES, 0.95)]
    expect(pickBin(sparse, 0.95, 'min')).toEqual({ bin: sparse[1] as Bin, limitedBy: 'data' })
    expect(pickBin([bin(0.1, 99, 1)], 0.9, 'min')).toBeNull()
  })

  test('over two datasets the most demanding value wins, and a dataset with no bin gives none', () => {
    const other = [bin(0.05, 200, 0.97), bin(0.1, 200, 0.97)]
    expect(ruleOver({ a: table, b: other }, 0.95, 'min', 'r').value).toBe(0.15)
    const none = ruleOver({ a: table, b: [bin(0.1, 200, 0.5)] }, 0.95, 'min', 'r')
    expect(none.value).toBeNull()
    expect(none.status).toBe('no bin met the rule')
  })

  test('binByValue puts a value on a boundary in the bin above and takes the median JI', () => {
    const bins = binByValue(
      [
        { x: 0.1, ji: 0.9 },
        { x: 0.12, ji: 0.5 },
        { x: 0.14, ji: 1 },
        { x: 0.15, ji: 0.2 },
        { x: 0.09, ji: 0 },
      ],
      0.05,
    )
    expect(bins).toEqual([
      { lo: 0.05, hi: 0.1, frames: 1, medianJI: 0 },
      { lo: 0.1, hi: 0.15, frames: 3, medianJI: 0.9 },
      { lo: 0.15, hi: 0.2, frames: 1, medianJI: 0.2 },
    ])
  })
})

test('redetectMargin is the smallest margin within 0.002 of the best mean JI', () => {
  const means = new Map([
    [0.05, 0.95],
    [0.1, 0.9785],
    [0.15, 0.98],
    [0.3, 0.979],
  ])
  expect(pickMargin(means)).toEqual({ value: 0.1, best: 0.98 })
})

test('redetectMargin is not picked from margin files with no rows', () => {
  expect(() => pickMargin(new Map())).toThrow('no margin to pick')
})

test('appleVisionMinConfidence keeps false positives at or below 1 %', () => {
  // 200 empty scenes: 3 reported at 0.6 or more, 1 of them at 0.9.
  const empty = [
    ...Array.from({ length: 197 }, () => ({ found: false, confidence: 0 })),
    { found: true, confidence: 0.6 },
    { found: true, confidence: 0.6 },
    { found: true, confidence: 0.9 },
  ]
  // 3 of 200 is 1.5 %, up to 0.6; 1 of 200 from 0.65.
  expect(pickMinConfidence(empty)).toBe(0.65)
  // A quad that is not valid is never reported, whatever its confidence.
  expect(pickMinConfidence([{ found: false, confidence: 0.99 }])).toBe(0)
})

test('appleVisionMinConfidence is not picked without a scene with no document', () => {
  expect(() => pickMinConfidence([])).toThrow('no confidence to pick')
})

test("the margin run's setup names the lag and the step of its rows, and only one of each", () => {
  const row = { every: '20', lag: '3' }
  expect(marginSetup([row, row])).toContain('frame t - 3 is the live frame')
  expect(marginSetup([row, row])).toContain('one photo in every 20 frames')
  expect(() => marginSetup([row, { every: '10', lag: '3' }])).toThrow('20,3 and 10,3')
  // Rows of a file without the two columns.
  expect(() => marginSetup([{}])).toThrow('run src/margins.ts again')
})

// Only these calibrated values are in the library; the others in calibration.json are not adopted
// (see QUALITY_PRESETS).
test('the library uses the adopted values of calibration.json', async () => {
  const { QUALITY_PRESETS } = await import('@sivefunc/react-native-scanner/src/logic/quality')
  const { DEFAULT_REDETECT_MARGIN } =
    await import('@sivefunc/react-native-scanner/src/logic/redetect')
  const c = await Bun.file(new URL('../results/calibration.json', import.meta.url)).json()
  expect(QUALITY_PRESETS.balanced.minCoverage).toBe(c.presets.balanced.thresholds.minCoverage.value)
  expect(QUALITY_PRESETS.permissive.minCoverage).toBe(
    c.presets.permissive.thresholds.minCoverage.value,
  )
  expect(DEFAULT_REDETECT_MARGIN).toBe(c.redetectMargin.value)
  // Read as text: importing the providers would bring React Native's types into this package.
  for (const file of ['appleVision.ts', 'appleVision.web.ts']) {
    const src = await Bun.file(
      new URL(`../../../packages/react-native-scanner/src/providers/${file}`, import.meta.url),
    ).text()
    expect(src).toContain(
      `export const DEFAULT_MIN_CONFIDENCE = ${c.appleVisionMinConfidence.value}\n`,
    )
  }
  const hpp = await Bun.file(
    new URL(
      '../../../packages/react-native-scanner/ios/HybridAppleVisionDetector.hpp',
      import.meta.url,
    ),
  ).text()
  expect(hpp).toContain(`minConfidence_{${c.appleVisionMinConfidence.value}f}`)
})
