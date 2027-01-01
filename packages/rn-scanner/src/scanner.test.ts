import { describe, expect, test } from 'bun:test'
import type { Quad } from './types'
import {
  createScanner,
  INITIAL_SCANNER_STATE,
  type ScannerInput,
  type ScannerOptions,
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

  describe('a page is compared with the sharpest view of it', () => {
    /** The last state after views of these `[sharpness, seconds]`, five a second. */
    const after = (views: [number, number][], options?: ScannerOptions) => {
      const scanner = createScanner()
      let t = 0
      let last = INITIAL_SCANNER_STATE
      for (const [sharpness, seconds] of views) {
        for (const end = t + seconds * 1000; t < end; t += 200) {
          const photo = { brightness: 0.6, glare: 0, sharpness }
          last = scanner.push(result(t, sharpness > 0, { photo }), options).state
        }
      }
      return last
    }

    test('it is blurred with a third of its sharpness left, though above the fixed limit', () => {
      expect(
        after([
          [2000, 1],
          [200, 1],
        ]).failing,
      ).toEqual(['blurred'])
      expect(after([[200, 2]]).guidance).toBe('ready')
      // Also when the view asks the camera to focus, 1.5 s later.
      expect(
        after([
          [2000, 1],
          [600, 2.6],
        ]).failing,
      ).toEqual(['blurred'])
      // A view a little less sharp than the one before it takes over when that one fades.
      expect(
        after([
          [2000, 0.2],
          [1500, 2.6],
          [500, 2.2],
        ]).failing,
      ).toEqual(['blurred'])
      // A softer view of a hand that shakes is not.
      expect(
        after([
          [2000, 1],
          [900, 1],
        ]).guidance,
      ).toBe('ready')
    })

    test('the lens going off while the page is held does not start the hold again', () => {
      const scanner = createScanner()
      const fires: number[] = []
      for (let t = 0; t <= 3000; t += 200) {
        // Out of focus from 400 to 1400 ms, as a camera that focuses wrong, and is asked, just after it opens.
        const photo = { brightness: 0.6, glare: 0, sharpness: t >= 400 && t <= 1400 ? 20 : 500 }
        if (scanner.push(result(t, true, { photo })).fire) fires.push(t)
      }
      // 400 ms after the last blur: the 1020 ms of hold were over by then.
      expect(fires).toEqual([1800])
    })

    test('a page with less on it is only blurred for some seconds, or not after an empty view', () => {
      expect(
        after([
          [2000, 1],
          [200, 10],
        ]).guidance,
      ).toBe('ready')
      expect(
        after([
          [2000, 1],
          [0, 3],
          [200, 1],
        ]).guidance,
      ).toBe('ready')
    })

    test('the page after a capture starts anew', () => {
      const scanner = createScanner()
      const pages: number[] = []
      for (let t = 0; t < 3000; t += 200) {
        const photo = { brightness: 0.6, glare: 0, sharpness: pages.length > 0 ? 200 : 2000 }
        const u = scanner.push(result(t, true, { photo }))
        if (u.fire) {
          pages.push(t)
          scanner.done(u.ticket, true)
        }
        if (pages.length > 0 && t > (pages[0] ?? 0)) expect(u.state.failing).toEqual([])
      }
      expect(pages).toHaveLength(1)
    })

    test('limits of the app that do not name a share compare nothing', () => {
      const quality = {
        minCoverage: 0.1,
        maxCoverage: 0.9,
        maxAngleDevDeg: 30,
        minBrightness: 0.2,
        maxGlare: 0.1,
        minSharpness: 80,
      }
      expect(
        after(
          [
            [2000, 1],
            [200, 1],
          ],
          { quality },
        ).guidance,
      ).toBe('ready')
      const compared = { quality: { ...quality, minSharpnessShare: 0.2 } }
      expect(
        after(
          [
            [2000, 1],
            [200, 1],
          ],
          compared,
        ).failing,
      ).toEqual(['blurred'])
    })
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

  test('a detector at 1.5 per second still captures a still page', () => {
    const { fires } = run(667, 20_000)
    expect(fires).toHaveLength(1)
    expect(fires[0]).toBeLessThan(4000)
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

  test('a result with a 0x0 frame counts as nothing found and does not stick', () => {
    const scanner = createScanner()
    const empty = scanner.push(
      result(0, false, { frame: { width: 0, height: 0, timestampMs: 0, mirrored: false } }),
    )
    expect(empty.state).toEqual({ ...INITIAL_SCANNER_STATE, confidence: 0.01 })
    const fires: number[] = []
    let last = INITIAL_SCANNER_STATE
    for (let t = 33; t <= 5000; t += 33) {
      const u = scanner.push(result(t))
      last = u.state
      if (u.fire) fires.push(t)
    }
    expect(last.stability).toBe(1)
    expect(fires).toHaveLength(1)
  })

  /** A scanner that has just fired on a still page, the time, and the capture's ticket. */
  function firedScanner(options?: ScannerOptions, scanner = createScanner(), from = 0) {
    let t = from
    let u = scanner.push(result(t), options)
    while (!u.fire) {
      t += 33
      u = scanner.push(result(t), options)
    }
    return { scanner, t, ticket: u.ticket }
  }

  test('a manual page pauses auto-capture; not while an automatic capture runs', () => {
    const scanner = createScanner()
    for (let t = 0; t <= 300; t += 33) scanner.push(result(t))
    expect(scanner.pause().autoCapture).toEqual({ state: 'paused', progress: 0 })
    for (let t = 333; t <= 10_000; t += 33) expect(scanner.push(result(t)).fire).toBe(false)
    const { scanner: s2, ticket } = firedScanner()
    expect(s2.pause().autoCapture.state).toBe('capturing')
    expect(s2.done(ticket, false).autoCapture.state).toBe('searching')
  })

  test('after a capture finishes, auto-capture is paused until reset', () => {
    const { scanner, t, ticket } = firedScanner()
    expect(scanner.done(ticket, true).autoCapture).toEqual({ state: 'paused', progress: 0 })
    for (let u = t + 33; u <= t + 30_000; u += 33) {
      const r = scanner.push(result(u))
      expect(r.fire).toBe(false)
      expect(r.state.autoCapture.state).toBe('paused')
      // The page is still tracked and guided while paused.
      expect(r.state.guidance).toBe('ready')
    }
    scanner.reset()
    const fires: number[] = []
    for (let u = t + 30_033; u <= t + 35_000; u += 33)
      if (scanner.push(result(u)).fire) fires.push(u)
    expect(fires).toHaveLength(1)
  })

  test('rearmAfterMs re-arms by itself, and the page is taken again after a new countdown', () => {
    const options: ScannerOptions = { autoCapture: { rearmAfterMs: 2000 } }
    const { scanner, t, ticket } = firedScanner(options)
    expect(scanner.done(ticket, true).autoCapture.state).toBe('cooldown')
    let next = -1
    for (let u = t + 33; next < 0 && u <= t + 10_000; u += 33) {
      if (scanner.push(result(u), options).fire) next = u
    }
    // 2000 ms of cooldown from the first result after done, then a hold of 1020 ms.
    expect(next).toBeGreaterThanOrEqual(t + 33 + 2000 + 1020)
    expect(next).toBeLessThan(t + 33 + 2000 + 1020 + 100)
  })

  test('done before any fire, or after a reset, changes nothing', () => {
    const scanner = createScanner()
    const u = scanner.push(result(0))
    expect(u.ticket).toBe(0)
    expect(scanner.done(0, true)).toBe(u.state)
    const f = firedScanner()
    f.scanner.reset()
    expect(f.scanner.done(f.ticket, true)).toBe(INITIAL_SCANNER_STATE)
  })

  test('a failed capture arms auto-capture again; with rearmAfterMs it cools down', () => {
    const { scanner, t, ticket } = firedScanner()
    expect(scanner.done(ticket, false).autoCapture).toEqual({ state: 'searching', progress: 0 })
    // The page still in view is taken again after a full new hold.
    let next = -1
    for (let u = t + 33; next < 0 && u <= t + 5000; u += 33) {
      if (scanner.push(result(u)).fire) next = u
    }
    expect(next).toBeGreaterThanOrEqual(t + 33 + 1020)
    expect(next).toBeLessThan(t + 33 + 1020 + 100)
    const options: ScannerOptions = { autoCapture: { rearmAfterMs: 2000 } }
    const c = firedScanner(options)
    expect(c.scanner.done(c.ticket, false).autoCapture.state).toBe('cooldown')
  })

  test('a capture from before a reset never ends the next one', () => {
    const first = firedScanner()
    first.scanner.reset()
    const second = firedScanner(undefined, first.scanner, first.t + 33)
    expect(second.ticket).not.toBe(first.ticket)
    // The first capture ends late: the second is still capturing.
    expect(first.scanner.done(first.ticket, true).autoCapture.state).toBe('capturing')
    expect(first.scanner.push(result(second.t + 33)).state.autoCapture.state).toBe('capturing')
    expect(first.scanner.done(second.ticket, true).autoCapture.state).toBe('paused')
  })

  test('a sensitivity change keeps a capture that fired latched', () => {
    const { scanner, t } = firedScanner()
    for (let u = t + 33; u <= t + 5000; u += 33) {
      const r = scanner.push(result(u), { autoCapture: { sensitivity: 1 } })
      expect(r.fire).toBe(false)
      expect(r.state.autoCapture.state).toBe('capturing')
    }
  })

  test('time with auto-capture off does not count toward the hold', () => {
    const scanner = createScanner()
    let t = 0
    // 870 ms of countdown.
    for (; t <= 900; t += 30) expect(scanner.push(result(t)).fire).toBe(false)
    // Off for 300 ms, then on again: the countdown starts over.
    for (; t <= 1170; t += 30) scanner.push(result(t), { autoCapture: { enabled: false } })
    const back = scanner.push(result(1200))
    expect(back.fire).toBe(false)
    expect(back.state.autoCapture).toEqual({ state: 'countdown', progress: 0 })
  })

  test('a miss maps the retained quad to the current view', () => {
    const scanner = createScanner()
    expect(scanner.push(result(0)).state.viewQuad).toBeNull()
    const view = { width: 360, height: 640, mode: 'cover' } as const
    const miss = scanner.push(result(33, false), { view }).state
    expect(miss.quad).toEqual(PAGE)
    expect(miss.viewQuad?.[0].x).toBeCloseTo(0.2 * 360, 6)
    expect(miss.viewQuad?.[2].y).toBeCloseTo(0.8 * 640, 6)
  })
})
