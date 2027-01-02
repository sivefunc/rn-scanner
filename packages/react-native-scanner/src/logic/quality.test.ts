import { describe, expect, test } from 'bun:test'
import { checkQuality, QUALITY_PRESETS } from './quality'

const t = QUALITY_PRESETS.balanced
const good = { coverage: 0.6, maxAngleDevDeg: 5, touchesEdge: false }
const clean = { brightness: 0.5, glare: 0, sharpness: 500 }

describe('checkQuality', () => {
  test('all passing scores exactly 1', () => {
    expect(checkQuality(good, clean, t)).toEqual({
      coverage: 1,
      angle: 1,
      brightness: 1,
      glare: 1,
      sharpness: 1,
    })
  })

  test('each failure lowers only its own score, within 0..1', () => {
    // Measurement and score: v / min below a minimum, max / v above a maximum.
    const cases = [
      ['coverage', { ...good, coverage: 0.05 }, clean, 0.05 / 0.1],
      ['angle', { ...good, maxAngleDevDeg: 50 }, clean, 25 / 50],
      ['brightness', good, { ...clean, brightness: 0.1 }, 0.1 / 0.25],
      ['glare', good, { ...clean, glare: 0.1 }, 0.02 / 0.1],
      ['sharpness', good, { ...clean, sharpness: 10 }, 10 / 80],
    ] as const
    for (const [name, m, p, score] of cases) {
      const c = checkQuality(m, p, t)
      expect(c[name]).toBeCloseTo(score, 9)
      expect({ ...c, [name]: 1 }).toEqual(checkQuality(good, clean, t))
    }
    // Above the maximum the score falls to 0 at full coverage.
    expect(checkQuality({ ...good, coverage: 0.95 }, clean, t).coverage).toBeCloseTo(0.05 / 0.4, 9)
    expect(checkQuality({ ...good, coverage: 1.2 }, clean, t).coverage).toBe(0)
    expect(checkQuality({ ...good, coverage: 0.6 }, clean, t).coverage).toBe(1)
  })

  test('every preset asks to move back above 60 % coverage', () => {
    for (const preset of Object.values(QUALITY_PRESETS)) {
      expect(preset.maxCoverage).toBe(0.6)
      expect(checkQuality({ ...good, coverage: 0.6 }, clean, preset).coverage).toBe(1)
      expect(checkQuality({ ...good, coverage: 0.61 }, clean, preset).coverage).toBeLessThan(1)
    }
  })

  test('a NaN measurement scores 0', () => {
    const c = checkQuality(
      { coverage: Number.NaN, maxAngleDevDeg: Number.NaN, touchesEdge: false },
      { brightness: Number.NaN, glare: Number.NaN, sharpness: Number.NaN },
      t,
    )
    expect(c).toEqual({ coverage: 0, angle: 0, brightness: 0, glare: 0, sharpness: 0 })
  })
})
