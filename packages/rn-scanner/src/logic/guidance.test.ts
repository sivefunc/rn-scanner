import { describe, expect, test } from 'bun:test'
import { type Guidance, type GuideInput, guide } from './guidance'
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
const thresholds = THRESHOLDS
const base: GuideInput = {
  found: true,
  metrics: { coverage: 0.6, maxAngleDevDeg: 5, touchesEdge: false },
  photo: { brightness: 0.5, glare: 0, sharpness: 500 },
  stability: 1,
  thresholds,
}
const metrics = (m: Partial<NonNullable<GuideInput['metrics']>>): GuideInput['metrics'] => ({
  ...(base.metrics as NonNullable<GuideInput['metrics']>),
  ...m,
})
const photo = (p: Partial<GuideInput['photo']>): GuideInput['photo'] => ({ ...base.photo, ...p })

const cases: [Guidance, GuideInput][] = [
  ['no-document', { ...base, found: false }],
  ['no-document', { ...base, metrics: null }],
  ['partial', { ...base, metrics: metrics({ touchesEdge: true, coverage: 0.5 }) }],
  ['too-close', { ...base, metrics: metrics({ coverage: 0.95 }) }],
  ['too-close', { ...base, metrics: metrics({ coverage: 0.95, touchesEdge: true }) }],
  [
    'partial',
    { ...base, metrics: metrics({ coverage: thresholds.maxCoverage, touchesEdge: true }) },
  ],
  ['too-far', { ...base, metrics: metrics({ coverage: 0.1 }) }],
  ['bad-angle', { ...base, metrics: metrics({ maxAngleDevDeg: 40 }) }],
  ['too-dark', { ...base, photo: photo({ brightness: 0.1 }) }],
  ['glare', { ...base, photo: photo({ glare: 0.2 }) }],
  ['blurred', { ...base, photo: photo({ sharpness: 10 }) }],
  ['moving', { ...base, stability: 0.25 }],
  ['hold-still', { ...base, stability: 0.5 }],
  ['hold-still', { ...base, stability: 0.74 }],
  ['ready', { ...base, stability: 0.75 }],
  ['ready', base],
]

describe('guide', () => {
  for (const [expected, input] of cases) {
    test(`${expected}: ${JSON.stringify({ found: input.found, m: input.metrics, p: input.photo, s: input.stability })}`, () => {
      const g = guide(input)
      expect(g.primary).toBe(expected)
      expect(g.failing).toEqual(expected === 'ready' ? [] : [expected])
    })
  }

  test('with two problems the higher priority wins and both are listed', () => {
    const g = guide({
      ...base,
      metrics: metrics({ maxAngleDevDeg: 40 }),
      photo: photo({ sharpness: 10 }),
      stability: 0.6,
    })
    expect(g.primary).toBe('bad-angle')
    expect(g.failing).toEqual(['bad-angle', 'blurred', 'hold-still'])
  })

  test('a NaN measurement is a problem, not a pass', () => {
    const g = guide({
      ...base,
      metrics: { coverage: Number.NaN, maxAngleDevDeg: Number.NaN, touchesEdge: false },
      photo: { brightness: Number.NaN, glare: Number.NaN, sharpness: Number.NaN },
      stability: Number.NaN,
    })
    expect(g.failing).toEqual([
      'too-close',
      'too-far',
      'bad-angle',
      'too-dark',
      'glare',
      'blurred',
      'moving',
    ])
  })

  test('without a document the photometrics are ignored', () => {
    const g = guide({ ...base, found: false, photo: photo({ sharpness: 0 }), stability: 0 })
    expect(g).toEqual({ primary: 'no-document', failing: ['no-document'] })
  })
})
