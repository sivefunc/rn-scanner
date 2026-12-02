import { describe, expect, test } from 'bun:test'
import {
  createScanner,
  INITIAL_SCANNER_STATE,
  type ScannerInput,
  type ScannerOptions,
  type ScannerState,
} from './scanner'
import type { Quad } from './types'
import { connectScanner, type ResultSource } from './connectScanner'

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
  metrics: { coverage: 0.3, maxAngleDevDeg: 2, touchesEdge: false },
  frame: { width: 720, height: 1280, timestampMs: tMs, mirrored: false },
})

/** A detector whose results the test emits. */
function fakeDetector() {
  let onResult: (r: ScannerInput) => void = () => {}
  const detector = {
    setOnResult(f: (r: ScannerInput) => void) {
      onResult = f
    },
    setVisibleRegion() {},
  } satisfies ResultSource
  return { detector, emit: (r: ScannerInput) => onResult(r) }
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
})
