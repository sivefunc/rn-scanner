import { describe, expect, test } from 'bun:test'
import { holdMsFor } from './logic/autoCapture'
import type { Quad } from './types'
import {
  createScanner,
  INITIAL_SCANNER_STATE,
  type ScannerInput,
  type ScannerOptions,
  stabilityWindowMs,
} from './scanner'

const PAGE: Quad = [
  { x: 0.2, y: 0.2 },
  { x: 0.8, y: 0.2 },
  { x: 0.8, y: 0.8 },
  { x: 0.2, y: 0.8 },
]

/** A detection result of a 720x1280 portrait frame; every quality measurement passes. */
function result(tMs: number, found = true, over: Partial<ScannerInput> = {}): ScannerInput {
  return {
    found,
    quad: found ? PAGE : null,
    confidence: found ? 0.9 : 0.01,
    peaks: [0.9, 0.9, 0.9, 0.9],
    photo: { brightness: 0.6, glare: 0, sharpness: 500 },
    metrics: found ? { coverage: 0.5, maxAngleDevDeg: 2, touchesEdge: false } : null,
    frame: { width: 720, height: 1280, timestampMs: tMs, mirrored: false },
    ...over,
  }
}

/** Fires of a still page, one result every `dt` ms until `untilMs`; `miss(t)` drops a detection. */
function run(dt: number, untilMs: number, options?: ScannerOptions, miss?: (t: number) => boolean) {
  const scanner = createScanner()
  const fires: number[] = []
  let last = INITIAL_SCANNER_STATE
  for (let t = 0; t <= untilMs; t += dt) {
    const u = scanner.push(result(t, !miss?.(t)), options)
    last = u.state
    if (u.fire) fires.push(t)
  }
  return { fires, last }
}

describe('createScanner', () => {
  test('a found document gives its quad, guidance and checks', () => {
    const { state } = createScanner().push(result(0))
    expect(state.quad).toEqual(PAGE)
    expect(state.confidence).toBe(0.9)
    // One detection is not yet stable.
    expect(state.guidance).toBe('hold-still')
    expect(state.checks).toEqual({ coverage: 1, angle: 1, brightness: 1, glare: 1, sharpness: 1 })
    expect(state.viewQuad).toBeNull()
  })

  test('nothing found gives no-document', () => {
    const { state } = createScanner().push(result(0, false))
    expect(state).toEqual({ ...INITIAL_SCANNER_STATE, confidence: 0.01 })
  })

  test('a still page is ready and captured exactly once, then stays capturing', () => {
    const { fires, last } = run(33, 5000)
    expect(fires).toHaveLength(1)
    // 1020 ms of ready, counted from the second detection (stability 1).
    expect(fires[0]).toBeGreaterThan(1020)
    expect(fires[0]).toBeLessThan(1200)
    expect(last.guidance).toBe('ready')
    expect(last.failing).toEqual([])
    expect(last.autoCapture).toEqual({ state: 'capturing', progress: 1 })
  })

  test('disabled auto-capture never fires and stays searching', () => {
    const { fires, last } = run(33, 5000, { autoCapture: { enabled: false } })
    expect(fires).toEqual([])
    expect(last.guidance).toBe('ready')
    expect(last.autoCapture).toEqual({ state: 'searching', progress: 0 })
  })

  test('sensitivity sets the hold', () => {
    const fast = run(33, 5000, { autoCapture: { sensitivity: 1 } }).fires[0] ?? Infinity
    const slow = run(33, 5000, { autoCapture: { sensitivity: 0 } }).fires[0] ?? Infinity
    expect(fast).toBeLessThan(800)
    expect(slow).toBeGreaterThan(2000)
  })

  test('a failing measurement shows in guidance and failing, and blocks the capture', () => {
    const scanner = createScanner()
    let last = INITIAL_SCANNER_STATE
    for (let t = 0; t < 4000; t += 33) {
      const u = scanner.push(
        result(t, true, { photo: { brightness: 0.6, glare: 0.2, sharpness: 500 } }),
      )
      expect(u.fire).toBe(false)
      last = u.state
    }
    expect(last.guidance).toBe('glare')
    expect(last.failing).toEqual(['glare'])
    expect(last.checks?.glare).toBeLessThan(1)
    expect(last.autoCapture.state).toBe('locking')
  })

  test('quality takes a preset or thresholds', () => {
    const photo = { brightness: 0.22, glare: 0, sharpness: 500 }
    const second = (quality: NonNullable<ScannerOptions['quality']>) => {
      const s = createScanner()
      s.push(result(0, true, { photo }), { quality })
      return s.push(result(33, true, { photo }), { quality }).state.guidance
    }
    expect(second('balanced')).toBe('too-dark')
    expect(second('permissive')).toBe('ready')
    expect(
      second({
        minCoverage: 0.1,
        maxCoverage: 0.9,
        maxAngleDevDeg: 30,
        minBrightness: 0.2,
        maxGlare: 0.1,
        minSharpness: 10,
      }),
    ).toBe('ready')
  })

  test('viewQuad maps the displayed quad to the view, mirrored for a front camera', () => {
    // A 720x1280 frame in a 360x640 view: scale 0.5, no offset.
    const view = { width: 360, height: 640, mode: 'cover' } as const
    const { state } = createScanner().push(result(0), { view })
    expect(state.viewQuad?.[0].x).toBeCloseTo(0.2 * 360, 6)
    expect(state.viewQuad?.[0].y).toBeCloseTo(0.2 * 640, 6)
    expect(state.viewQuad?.[2].x).toBeCloseTo(0.8 * 360, 6)
    const front = createScanner().push(
      result(0, true, {
        frame: { width: 720, height: 1280, timestampMs: 0, mirrored: true },
      }),
      { view },
    ).state
    expect(front.viewQuad?.[0].x).toBeCloseTo(360 - 0.2 * 360, 6)
  })

  test('contain letterboxes the frame', () => {
    // 720x1280 frame in a 720x720 view: scale 0.5625, 405 px wide, centered.
    const view = { width: 720, height: 720, mode: 'contain' } as const
    const { state } = createScanner().push(result(0), { view })
    expect(state.viewQuad?.[0].x).toBeCloseTo(157.5 + 0.2 * 405, 6)
    expect(state.viewQuad?.[0].y).toBeCloseTo(0.2 * 720, 6)
  })

  test('viewQuad follows the preview stream when its aspect differs from the frame', () => {
    // 720x1280 frame, 1280x960 preview, 400x500 view (cover): the preview is 400x533.33 with
    // top -16.67, and the frame is its middle 720 of 960 columns: x = 50 + 300 fx.
    const view = {
      width: 400,
      height: 500,
      mode: 'cover',
      preview: { width: 1280, height: 960 },
    } as const
    const { state } = createScanner().push(result(0), { view })
    expect(state.viewQuad?.[0].x).toBeCloseTo(50 + 0.2 * 300, 6)
    expect(state.viewQuad?.[0].y).toBeCloseTo(-50 / 3 + 0.2 * (1600 / 3), 6)
  })

  // N3 of the plan 1 re-review: the capture could fire on an update where the detector found
  // nothing, with the previous quad.
  test('a missed detection never fires; the next found one does', () => {
    const dt = 30
    // Find the update that completes the countdown, then miss exactly that one.
    const fireAt = run(dt, 5000).fires[0] as number
    const { fires } = run(dt, 5000, undefined, (t) => t === fireAt)
    expect(fires).toEqual([fireAt + dt])
  })

  test('a miss keeps the state: quad, guidance and countdown do not blink', () => {
    const scanner = createScanner()
    let before = INITIAL_SCANNER_STATE
    for (let t = 0; t <= 300; t += 30) before = scanner.push(result(t)).state
    const miss = scanner.push(result(330, false)).state
    expect(miss.quad).toEqual(PAGE)
    expect(miss.guidance).toBe(before.guidance)
    expect(miss.autoCapture.state).toBe('countdown')
  })

  // N2: below 2 detections per second a still page was never captured.
  test('a detector at 1.5 per second still captures a still page', () => {
    const { fires } = run(667, 20_000)
    expect(fires).toHaveLength(1)
    expect(fires[0]).toBeLessThan(4000)
  })

  // N4: a stability window longer than the hold.
  test('the stability window is never longer than the hold', () => {
    for (let s = 0; s <= 1; s += 0.05) {
      expect(stabilityWindowMs(s)).toBeLessThanOrEqual(holdMsFor(s))
    }
    expect(stabilityWindowMs(0.7)).toBe(600)
    expect(stabilityWindowMs(1)).toBe(600)
  })

  test('reset starts afresh; so does a clock that goes back', () => {
    const scanner = createScanner()
    for (let t = 0; t <= 600; t += 30) scanner.push(result(t))
    scanner.reset()
    expect(scanner.push(result(630, false)).state.guidance).toBe('no-document')
    for (let t = 640; t <= 1200; t += 30) scanner.push(result(t))
    // A new camera session restarts its clock near 0.
    expect(scanner.push(result(10)).state.stability).toBe(0.5)
  })

  test('a different frame aspect rebuilds the stabilizer', () => {
    const scanner = createScanner()
    for (let t = 0; t <= 300; t += 30) scanner.push(result(t))
    const landscape = scanner.push(
      result(330, true, {
        frame: { width: 1280, height: 720, timestampMs: 330, mirrored: false },
      }),
    )
    expect(landscape.state.stability).toBe(0.5)
  })
})
