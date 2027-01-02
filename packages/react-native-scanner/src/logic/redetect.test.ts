import { describe, expect, test } from 'bun:test'
import type { Quad, Rect } from '../types'
import { cropAround, findPageQuad } from './redetect'

const close = (r: Rect, e: Rect) => {
  expect(r.x).toBeCloseTo(e.x, 9)
  expect(r.y).toBeCloseTo(e.y, 9)
  expect(r.w).toBeCloseTo(e.w, 9)
  expect(r.h).toBeCloseTo(e.h, 9)
}

const LIVE: Quad = [
  { x: 0.3, y: 0.3 },
  { x: 0.7, y: 0.3 },
  { x: 0.7, y: 0.7 },
  { x: 0.3, y: 0.7 },
]
const FOUND: Quad = [
  { x: 0.31, y: 0.3 },
  { x: 0.69, y: 0.31 },
  { x: 0.7, y: 0.69 },
  { x: 0.3, y: 0.7 },
]

describe('cropAround', () => {
  test('grows the box by the margin of its width and height per side', () => {
    // Box 0.4 x 0.4; 15 % is 0.06 per side.
    close(cropAround(LIVE, 0.15), { x: 0.24, y: 0.24, w: 0.52, h: 0.52 })
  })

  test('margin 0 is the bounding box; a negative margin counts as 0', () => {
    close(cropAround(LIVE, 0), { x: 0.3, y: 0.3, w: 0.4, h: 0.4 })
    close(cropAround(LIVE, -1), { x: 0.3, y: 0.3, w: 0.4, h: 0.4 })
  })

  test('clamps at the edges of the photo', () => {
    const corner: Quad = [
      { x: 0.02, y: 0.05 },
      { x: 0.5, y: 0.05 },
      { x: 0.5, y: 0.98 },
      { x: 0.02, y: 0.98 },
    ]
    // Box x 0.02..0.5 (w 0.48), y 0.05..0.98 (h 0.93); 15 %: x -0.052..0.572, y -0.0895..1.1195.
    close(cropAround(corner, 0.15), { x: 0, y: 0, w: 0.572, h: 1 })
  })

  test('a turned quad uses its bounding box', () => {
    // A diamond: corners on the box's sides; the box is 0.2..0.8 both ways.
    const diamond: Quad = [
      { x: 0.5, y: 0.2 },
      { x: 0.8, y: 0.5 },
      { x: 0.5, y: 0.8 },
      { x: 0.2, y: 0.5 },
    ]
    close(cropAround(diamond, 0.1), { x: 0.14, y: 0.14, w: 0.72, h: 0.72 })
  })
})

describe('findPageQuad', () => {
  /** A detector that finds FOUND only for the listed searches ('crop' or 'whole'). */
  function detector(finds: ('crop' | 'whole')[]) {
    const calls: (Rect | undefined)[] = []
    const detect = async (crop?: Rect) => {
      calls.push(crop)
      return finds.includes(crop ? 'crop' : 'whole') ? FOUND : null
    }
    return { calls, detect }
  }

  test('around-live: the crop first, and nothing else when it finds the page', async () => {
    const d = detector(['crop', 'whole'])
    const r = await findPageQuad('around-live', 0.15, LIVE, d.detect)
    expect(r).toEqual({ quad: FOUND, source: 'around-live' })
    expect(d.calls).toHaveLength(1)
    close(d.calls[0] as Rect, { x: 0.24, y: 0.24, w: 0.52, h: 0.52 })
  })

  test('around-live: then the whole photo', async () => {
    const d = detector(['whole'])
    const r = await findPageQuad('around-live', 0.15, LIVE, d.detect)
    expect(r).toEqual({ quad: FOUND, source: 'whole-photo' })
    expect(d.calls).toHaveLength(2)
    expect(d.calls[1]).toBeUndefined()
  })

  test('around-live: then the live quad', async () => {
    const d = detector([])
    expect(await findPageQuad('around-live', 0.15, LIVE, d.detect)).toEqual({
      quad: LIVE,
      source: 'live',
    })
    expect(d.calls).toHaveLength(2)
  })

  test('around-live without a live quad searches the whole photo only', async () => {
    const d = detector(['crop', 'whole'])
    expect(await findPageQuad('around-live', 0.15, null, d.detect)).toEqual({
      quad: FOUND,
      source: 'whole-photo',
    })
    expect(d.calls).toEqual([undefined])
  })

  test('whole-photo never crops, then falls back to the live quad', async () => {
    const d = detector(['crop'])
    expect(await findPageQuad('whole-photo', 0.15, LIVE, d.detect)).toEqual({
      quad: LIVE,
      source: 'live',
    })
    expect(d.calls).toEqual([undefined])
  })

  test('off takes the live quad without detecting', async () => {
    const d = detector(['crop', 'whole'])
    expect(await findPageQuad('off', 0.15, LIVE, d.detect)).toEqual({ quad: LIVE, source: 'live' })
    expect(d.calls).toHaveLength(0)
  })

  test('a live quad that sticks out of the photo is clamped to it, in every mode', async () => {
    // Mapped from a 960x1280 frame onto a 720x1280 photo: x 0.05 -> -0.1 and 0.95 -> 1.1.
    const outside: Quad = [
      { x: -0.1, y: 0.1 },
      { x: 1.1, y: 0.1 },
      { x: 1.1, y: 0.9 },
      { x: -0.1, y: 0.9 },
    ]
    const inside: Quad = [
      { x: 0, y: 0.1 },
      { x: 1, y: 0.1 },
      { x: 1, y: 0.9 },
      { x: 0, y: 0.9 },
    ]
    for (const mode of ['around-live', 'whole-photo', 'off'] as const) {
      const r = await findPageQuad(mode, 0.15, outside, detector([]).detect)
      expect(r).toEqual({ quad: inside, source: 'live' })
    }
  })

  test('nothing found and no live quad: the whole photo', async () => {
    const d = detector([])
    const r = await findPageQuad('off', 0.15, null, d.detect)
    expect(r.source).toBe('none')
    expect(r.quad).toEqual([
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 1, y: 1 },
      { x: 0, y: 1 },
    ])
  })

  test('a detected quad that sticks out of the photo is clamped to it', async () => {
    // A letterbox model's peak in the border left of a 3:4 photo.
    const [, tr, br, bl] = FOUND
    const r = await findPageQuad('whole-photo', 0.15, null, async () => [
      { x: -0.0104, y: 0.3 },
      tr,
      br,
      bl,
    ])
    expect(r).toEqual({ quad: [{ x: 0, y: 0.3 }, tr, br, bl], source: 'whole-photo' })
  })

  test('a detector that fails rejects, unless something else gives the quad', async () => {
    const failing = async (): Promise<Quad | null> => {
      throw new Error('ONNX Runtime: out of memory')
    }
    await expect(findPageQuad('around-live', 0.15, null, failing)).rejects.toThrow('out of memory')
    expect(await findPageQuad('around-live', 0.15, LIVE, failing)).toEqual({
      quad: LIVE,
      source: 'live',
    })
    const onCropOnly = async (crop?: Rect) => (crop ? failing() : FOUND)
    expect(await findPageQuad('around-live', 0.15, LIVE, onCropOnly)).toEqual({
      quad: FOUND,
      source: 'whole-photo',
    })
  })
})
