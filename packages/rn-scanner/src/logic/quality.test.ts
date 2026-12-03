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
    const c = checkQuality(
      { ...good, coverage: 0.05, maxAngleDevDeg: 50 },
      { brightness: 0.1, glare: 0.1, sharpness: 10 },
      t,
    )
    for (const v of Object.values(c)) {
      expect(v).toBeGreaterThanOrEqual(0)
      expect(v).toBeLessThan(1)
    }
    expect(checkQuality({ ...good, coverage: 0.95 }, clean, t).coverage).toBeLessThan(1)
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
