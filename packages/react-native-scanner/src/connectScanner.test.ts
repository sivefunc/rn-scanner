import { describe, expect, test } from 'bun:test'
import {
  createScanner,
  INITIAL_SCANNER_STATE,
  type ScannerInput,
  type ScannerOptions,
  type ScannerState,
} from './scanner'
import type { Quad, Rect } from './types'
import { connectScanner, type ResultSource } from './connectScanner'
import { addDiagnosticsListener, type DiagnosticEvent } from './diagnostics'
import { NOT_LOADED } from './resultError'

const PAGE: Quad = [
  { x: 0.2, y: 0.2 },
  { x: 0.8, y: 0.2 },
  { x: 0.8, y: 0.8 },
  { x: 0.2, y: 0.8 },
]

/** A detection of a still page in a 720x1280 frame; every quality measurement passes. */
const result = (tMs: number): ScannerInput => ({
  found: true,
  quad: PAGE,
  confidence: 0.9,
  peaks: [0.9, 0.9, 0.9, 0.9],
  photo: { brightness: 0.6, glare: 0, sharpness: 500 },
  metrics: { coverage: 0.5, maxAngleDevDeg: 2, touchesEdge: false },
  frame: { width: 720, height: 1280, timestampMs: tMs, mirrored: false },
})

/** A detector whose results the test emits. */
function fakeDetector() {
  let onResult: (r: ScannerInput) => void = () => {}
  const regions: Rect[] = []
  const detector = {
    setOnResult(f: (r: ScannerInput) => void) {
      onResult = f
    },
    setVisibleRegion(r: Rect) {
      regions.push(r)
    },
  } satisfies ResultSource
  return { detector, regions, emit: (r: ScannerInput) => onResult(r) }
}

const settle = () => new Promise((r) => setTimeout(r, 0))

/** Emits a still page every 33 ms from `from` until `onCapture` has been called; the last time. */
function untilFired(emit: (r: ScannerInput) => void, calls: () => number, from = 0) {
  let t = from
  while (calls() === 0 && t < 10_000) {
    emit(result(t))
    t += 33
  }
  expect(calls()).toBe(1)
  return t
}

describe('connectScanner', () => {
  test('a capture still running when the detector changes still ends: paused, not stuck', async () => {
    const scanner = createScanner()
    let finish = () => {}
    let calls = 0
    const options: ScannerOptions = {
      onCapture: () => {
        calls++
        return new Promise<void>((r) => {
          finish = r
        })
      },
    }
    let state: ScannerState = INITIAL_SCANNER_STATE
    const a = fakeDetector()
    const stopA = connectScanner(
      scanner,
      a.detector,
      () => options,
      (s) => {
        state = s
      },
    )
    const t = untilFired(a.emit, () => calls)
    expect(state.autoCapture.state).toBe('capturing')
    // The detector changes (for example the provider), then the capture ends.
    stopA()
    const b = fakeDetector()
    connectScanner(
      scanner,
      b.detector,
      () => options,
      (s) => {
        state = s
      },
    )
    b.emit(result(t))
    finish()
    await settle()
    expect(state.autoCapture.state).toBe('paused')
    b.emit(result(t + 33))
    expect(state.autoCapture.state).toBe('paused')
  })

  test('onCapture that throws counts as a failed capture: armed again, fires once more', async () => {
    const scanner = createScanner()
    let calls = 0
    const options: ScannerOptions = {
      onCapture: () => {
        calls++
        throw new Error('app bug')
      },
    }
    let state: ScannerState = INITIAL_SCANNER_STATE
    const d = fakeDetector()
    connectScanner(
      scanner,
      d.detector,
      () => options,
      (s) => {
        state = s
      },
    )
    const t = untilFired(d.emit, () => calls)
    await settle()
    expect(state.autoCapture.state).toBe('searching')
    for (let u = t; calls < 2 && u < t + 5000; u += 33) d.emit(result(u))
    expect(calls).toBe(2)
  })

  test('onCapture whose promise rejects re-arms; one that resolves pauses', async () => {
    for (const [fails, expected] of [
      [true, 'searching'],
      [false, 'paused'],
    ] as const) {
      const scanner = createScanner()
      let calls = 0
      const options: ScannerOptions = {
        onCapture: () => {
          calls++
          return fails ? Promise.reject(new Error('no photo')) : Promise.resolve()
        },
      }
      let state: ScannerState = INITIAL_SCANNER_STATE
      const d = fakeDetector()
      connectScanner(
        scanner,
        d.detector,
        () => options,
        (s) => {
          state = s
        },
      )
      untilFired(d.emit, () => calls)
      await settle()
      expect(state.autoCapture.state).toBe(expected)
    }
  })

  test('the report waits for the capture that is running, and does not count the wait for the model', async () => {
    const reports: DiagnosticEvent[] = []
    const remove = addDiagnosticsListener((event) => {
      if (event.type === 'scan-ended') reports.push(event)
    })
    let finish = () => {}
    let calls = 0
    const options: ScannerOptions = {
      onCapture: () => {
        calls++
        return new Promise<void>((r) => {
          finish = r
        })
      },
    }
    const d = fakeDetector()
    const stop = connectScanner(
      createScanner(),
      d.detector,
      () => options,
      () => {},
    )
    d.emit({ ...result(0), found: false, quad: null, error: NOT_LOADED })
    untilFired(d.emit, () => calls, 33)
    stop()
    expect(reports).toEqual([])
    finish()
    await settle()
    remove()
    expect(reports).toMatchObject([{ captures: 1, failures: 0 }])
  })

  // A view that shows the middle 52 % of the frame's width, so PAGE (x 0.2 to 0.8) does not fit in it.
  const NARROW = { width: 300, height: 1024, mode: 'cover' } as const
  const WHOLE: Rect = { x: 0, y: 0, w: 1, h: 1 }

  test('a scanner without a view gives a shared detector its whole frame back', () => {
    const { detector, regions, emit } = fakeDetector()
    const stop = connectScanner(
      createScanner(),
      detector,
      () => ({ view: NARROW }),
      () => {},
    )
    emit(result(0))
    expect(regions).toHaveLength(1)
    stop()
    connectScanner(
      createScanner(),
      detector,
      () => ({}),
      () => {},
    )
    emit(result(33))
    emit(result(66))
    expect(regions.slice(1)).toEqual([WHOLE])
  })

  test('two scanners on one detector each judge the page against their own view', () => {
    for (const narrowFirst of [true, false]) {
      const { detector, emit } = fakeDetector()
      const seen = { narrow: '', whole: '' }
      const narrow = () =>
        connectScanner(
          createScanner(),
          detector,
          () => ({ view: NARROW }),
          (s) => {
            seen.narrow = s.guidance
          },
        )
      const whole = () =>
        connectScanner(
          createScanner(),
          detector,
          () => ({}),
          (s) => {
            seen.whole = s.guidance
          },
        )
      for (const connect of narrowFirst ? [narrow, whole] : [whole, narrow]) connect()
      // Whatever region the frames were measured against: here, one that calls the page cut off.
      for (let t = 0; t < 2000; t += 33) {
        emit({ ...result(t), metrics: { coverage: 0.9, maxAngleDevDeg: 2, touchesEdge: true } })
      }
      expect(seen).toEqual({ narrow: 'too-close', whole: 'ready' })
    }
  })
})
