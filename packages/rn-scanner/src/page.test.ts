import { describe, expect, test } from 'bun:test'
import { pageDetectorId } from './page'
import type { Quad } from './types'

const QUAD: Quad = [
  { x: 0.2, y: 0.2 },
  { x: 0.8, y: 0.2 },
  { x: 0.8, y: 0.8 },
  { x: 0.2, y: 0.8 },
]
const frame = { width: 768, height: 1024 }
const both = { detectorId: 'main@1.0.0', fallbackDetectorId: 'second@1.0.0' }

describe('pageDetectorId', () => {
  test('a quad found on the photo is labeled with the model that found it', () => {
    const options = { ...both, live: null }
    expect(pageDetectorId(options, 'whole-photo', false)).toBe('main@1.0.0')
    expect(pageDetectorId(options, 'whole-photo', true)).toBe('second@1.0.0')
    expect(pageDetectorId(options, 'around-live', true)).toBe('second@1.0.0')
  })

  test("the live quad is labeled with the model of the latest frame's result", () => {
    const live = (fallback: boolean) => ({ ...both, live: { quad: QUAD, frame, fallback } })
    expect(pageDetectorId(live(true), 'live', false)).toBe('second@1.0.0')
    expect(pageDetectorId(live(false), 'live', true)).toBe('main@1.0.0')
  })

  test('no quad found, or no fallback model: the main model', () => {
    expect(pageDetectorId({ ...both, live: null }, 'none', true)).toBe('main@1.0.0')
    expect(pageDetectorId({ detectorId: 'main@1.0.0', live: null }, 'whole-photo', true)).toBe(
      'main@1.0.0',
    )
  })
})
