// The decision layer of the headless scanner: turns the detector's results into one state to
// render (the quad in view pixels, how well the page is held, what to tell the user, the
// auto-capture countdown). Pure TypeScript, no React and no native types, so it is tested with
// Bun; `useDocumentScanner` wraps it.

import {
  type AutoCapture,
  type CaptureState,
  checkQuality,
  createAutoCapture,
  createStabilizer,
  type FitMode,
  frameToView,
  type Guidance,
  guide,
  QUALITY_PRESETS,
  type QualityChecks,
  type QualityPreset,
  type QualityThresholds,
  type Size,
  type Stabilizer,
} from './logic'
import { holdMsFor } from './logic/autoCapture'
import type { Detection, Photometrics, Quad, QuadMetrics } from './types'

/**
 * What the scanner reads of a `FrameResult` (which satisfies it): the detection, its quality
 * measurements, and the frame it was computed on.
 */
export interface ScannerInput {
  readonly found: boolean
  readonly quad: Quad | null
  readonly confidence: number
  readonly peaks: readonly number[]
  readonly photo: Photometrics
  readonly metrics: QuadMetrics | null
  readonly frame: {
    readonly width: number
    readonly height: number
    /** Milliseconds on the camera's clock. */
    readonly timestampMs: number
    readonly mirrored: boolean
  }
}

/** What the app draws and shows. Updated with every detection result. */
export interface ScannerState {
  /** The latest detected corners, normalized in the upright camera frame; null without one. */
  readonly quad: Quad | null
  /** `quad` smoothed for drawing (see `StableState.displayQuad`); null with `quad`. */
  readonly displayQuad: Quad | null
  /**
   * `displayQuad` in pixels of the view given in the options, corner for corner (mirrored
   * previews flip x, so the corners then go counter-clockwise); null without a quad or without
   * `view`.
   */
  readonly viewQuad: Quad | null
  /** The weakest corner peak of the latest detection, 0..1. */
  readonly confidence: number
  /** 0..1, how steady the document has been over the last 600 ms or less. */
  readonly stability: number
  /** The one thing to tell the user now. */
  readonly guidance: Guidance
  /** Every problem found, in priority order; empty when `guidance` is `ready`. */
  readonly failing: readonly Guidance[]
  /** Scores of the quality measurements, for progress indicators; null without a quad. */
  readonly checks: QualityChecks | null
  /** Auto-capture: its state and the countdown's progress, 0..1. */
  readonly autoCapture: { readonly state: CaptureState; readonly progress: number }
}

/** Options of `useDocumentScanner`. */
export interface ScannerOptions {
  /** A preset or the limits themselves. Default `'balanced'`. */
  readonly quality?: QualityPreset | QualityThresholds
  readonly autoCapture?: {
    /** Default true. When false, `autoCapture` stays `searching` and `onCapture` is never called. */
    readonly enabled?: boolean
    /** 0..1; higher captures sooner (hold 2000 ms at 0, 600 ms at 1). Default 0.7. */
    readonly sensitivity?: number
  }
  /**
   * Called once when the page has been held `ready` long enough, on the JS thread. Take the
   * picture, then call `reset` (or unmount): until then `autoCapture.state` stays `capturing`.
   */
  readonly onCapture?: () => void
  /**
   * The view that shows the camera, for `viewQuad`: its size in pixels, how the camera image fills
   * it, and the size of the preview stream it shows when known (VisionCamera's
   * `previewOutput.currentResolution`, either orientation). Give `preview` whenever the preview is
   * a separate stream: its aspect ratio often differs from the frames' (see `frameToView`).
   */
  readonly view?: {
    readonly width: number
    readonly height: number
    readonly mode: FitMode
    readonly preview?: Size
  }
}

/** Milliseconds of detections that stability is measured over, before the clamp to the hold. */
const STABILITY_WINDOW_MS = 600

/**
 * The stability window for `sensitivity`: 600 ms, and never longer than the hold. Stability is
 * judged over the window, so it covers a whole window by the time the hold has passed, and the
 * hold never rests on a stability that has seen less of the document.
 */
export function stabilityWindowMs(sensitivity: number): number {
  return Math.min(STABILITY_WINDOW_MS, holdMsFor(sensitivity))
}

/** The state before the first result, and after `reset`. */
export const INITIAL_SCANNER_STATE: ScannerState = {
  quad: null,
  displayQuad: null,
  viewQuad: null,
  confidence: 0,
  stability: 0,
  guidance: 'no-document',
  failing: ['no-document'],
  checks: null,
  autoCapture: { state: 'searching', progress: 0 },
}

/** The outcome of one result: the new state, and whether this update completed a countdown. */
export interface ScannerUpdate {
  readonly state: ScannerState
  /** True on exactly one update per auto-capture. */
  readonly fire: boolean
}

/** The decision layer for one stream of results. No React, no clock: times come from the frames. */
export interface Scanner {
  /**
   * Feeds the result of a camera frame. Times (`result.frame.timestampMs`) must not go back; if
   * they do (a new camera session), the scanner starts afresh. `options` are read on each call,
   * so they may change between calls.
   */
  push(result: ScannerInput, options?: ScannerOptions): ScannerUpdate
  /** Back to {@link INITIAL_SCANNER_STATE}, keeping what was learned of the detection rate. */
  reset(): void
}

const ZERO_QUAD: Quad = [
  { x: 0, y: 0 },
  { x: 0, y: 0 },
  { x: 0, y: 0 },
  { x: 0, y: 0 },
]

/**
 * Creates the scanner: stabilizer, quality checks, guidance and auto-capture, in that order,
 * for results at any rate. The stabilizer is rebuilt when the frame's aspect ratio changes
 * (the device turned) and the auto-capture when the sensitivity does.
 */
export function createScanner(): Scanner {
  let state = INITIAL_SCANNER_STATE
  let lastMs = Number.NEGATIVE_INFINITY
  let aspect = 0
  let stabilizer: Stabilizer | null = null
  let sensitivity = Number.NaN
  let capture: AutoCapture | null = null

  function reset() {
    state = INITIAL_SCANNER_STATE
    lastMs = Number.NEGATIVE_INFINITY
    stabilizer?.reset()
    capture?.reset()
  }

  return {
    reset,
    push(result, options = {}) {
      const tMs = result.frame.timestampMs
      if (tMs < lastMs) reset()
      lastMs = tMs

      const frameAspect = result.frame.width / result.frame.height
      const wanted = options.autoCapture?.sensitivity ?? 0.7
      if (stabilizer === null || Math.abs(frameAspect - aspect) > 1e-3 || wanted !== sensitivity) {
        aspect = frameAspect
        stabilizer = createStabilizer({ aspect, windowMs: stabilityWindowMs(wanted) })
      }
      if (capture === null || wanted !== sensitivity) {
        capture = createAutoCapture({ sensitivity: wanted })
      }
      sensitivity = wanted

      const detection: Detection = {
        found: result.found,
        quad: result.quad ?? ZERO_QUAD,
        confidence: result.confidence,
        peaks: result.peaks as unknown as Detection['peaks'],
      }
      const stable = stabilizer.push(detection, tMs)
      const enabled = options.autoCapture?.enabled ?? true

      let next: ScannerState
      let fresh = true
      if (stable.quad === null) {
        next = { ...INITIAL_SCANNER_STATE, confidence: result.confidence }
      } else if (stable.stale) {
        // The detector found nothing and the stabilizer repeats the last detection: so does the
        // guidance (the metrics of nothing mean nothing), but it may not fire a capture.
        fresh = false
        next = { ...state, confidence: result.confidence }
      } else {
        const q = options.quality ?? 'balanced'
        const thresholds = typeof q === 'string' ? QUALITY_PRESETS[q] : q
        const { primary, failing } = guide({
          found: true,
          metrics: result.metrics,
          photo: result.photo,
          stability: stable.stability,
          thresholds,
        })
        const { view } = options
        const display = stable.displayQuad as Quad
        next = {
          quad: stable.quad,
          displayQuad: display,
          viewQuad: view
            ? (display.map((p) =>
                frameToView(p, result.frame, view, view.mode, result.frame.mirrored, view.preview),
              ) as unknown as Quad)
            : null,
          confidence: result.confidence,
          stability: stable.stability,
          guidance: primary,
          failing,
          checks: result.metrics ? checkQuality(result.metrics, result.photo, thresholds) : null,
          autoCapture: INITIAL_SCANNER_STATE.autoCapture,
        }
      }

      let fire = false
      let autoCapture = INITIAL_SCANNER_STATE.autoCapture
      if (enabled) {
        const r = capture.update(next.guidance, tMs, fresh)
        autoCapture = { state: r.state, progress: r.progress }
        fire = r.fire
      }
      state = { ...next, autoCapture }
      return { state, fire }
    },
  }
}
