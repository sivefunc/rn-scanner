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
    /**
     * Default true. When false, `autoCapture` reads `searching`, `onCapture` is never called and
     * a countdown in progress is dropped; a pause after a capture is kept.
     */
    readonly enabled?: boolean
    /** 0..1; higher captures sooner (hold 2000 ms at 0, 600 ms at 1). Default 0.7. */
    readonly sensitivity?: number
    /**
     * What happens once an automatic capture has finished. Unset (default): auto-capture is
     * `paused` until the app re-arms it (`reset` of `useDocumentScanner`, `rearm` of the view's
     * ref), so a page left in view is not taken again; a capture that failed re-arms at once. A
     * number of milliseconds: `cooldown` for that long after any capture, counted on the frames'
     * clock from the first result after it, then it re-arms by itself; a page still in view is
     * then taken again after a new countdown. Read when the capture finishes.
     */
    readonly rearmAfterMs?: number
  }
  /**
   * Called once when the page has been held `ready` long enough, on the JS thread: take the
   * picture. Return the capture's promise: `autoCapture.state` stays `capturing` until it
   * settles, then follows `autoCapture.rearmAfterMs`. Any other return value (none, usually)
   * counts as a capture taken when `onCapture` returned. A promise that rejects, or a throw,
   * counts as a failed capture: auto-capture is armed again at once (or cools down, with
   * `rearmAfterMs`) instead of pausing.
   */
  readonly onCapture?: () => unknown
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
  /** With `fire`: the capture's ticket, for `done`. 0 otherwise. */
  readonly ticket: number
}

/** The decision layer for one stream of results. No React, no clock: times come from the frames. */
export interface Scanner {
  /**
   * Feeds the result of a camera frame. Times (`result.frame.timestampMs`) must not go back; if
   * they do (a new camera session), the scanner starts afresh. `options` are read on each call,
   * so they may change between calls.
   */
  push(result: ScannerInput, options?: ScannerOptions): ScannerUpdate
  /**
   * The capture of `ticket` (from the update that fired it) has finished. `taken`: it produced a
   * page, and auto-capture pauses; false: it failed or was abandoned, and auto-capture is armed
   * again. With `autoCapture.rearmAfterMs` (of the options last pushed) it cools down instead,
   * either way. Returns the state with `autoCapture` updated. Does nothing for a ticket that is
   * not the current capture's: one from before a `reset`, or a second `done`.
   */
  done(ticket: number, taken: boolean): ScannerState
  /**
   * A page was taken outside auto-capture (a manual capture): auto-capture pauses as after a taken
   * automatic capture, or cools down with `autoCapture.rearmAfterMs` (of the options last pushed).
   * Does nothing while an automatic capture runs: its `done` decides. Returns the state with
   * `autoCapture` updated.
   */
  pause(): ScannerState
  /**
   * Back to {@link INITIAL_SCANNER_STATE}, keeping what was learned of the detection rate.
   * Re-arms auto-capture after a pause.
   */
  reset(): void
}

const ZERO_QUAD: Quad = [
  { x: 0, y: 0 },
  { x: 0, y: 0 },
  { x: 0, y: 0 },
  { x: 0, y: 0 },
]

/** `quad` (normalized in `frame`) in pixels of `view`, or null without a view. */
function toView(
  quad: Quad,
  frame: ScannerInput['frame'],
  view: ScannerOptions['view'],
): Quad | null {
  if (!view) return null
  return quad.map((p) =>
    frameToView(p, frame, view, view.mode, frame.mirrored, view.preview),
  ) as unknown as Quad
}

/**
 * Creates the scanner: stabilizer, quality checks, guidance and auto-capture, in that order,
 * for results at any rate. The stabilizer is rebuilt when the frame's aspect ratio changes
 * (the device turned) or the sensitivity does. Results whose frame has no size (an error before
 * any pixel was read) count as finding nothing and leave the stabilizer alone.
 */
export function createScanner(): Scanner {
  let state = INITIAL_SCANNER_STATE
  let lastMs = Number.NEGATIVE_INFINITY
  let aspect = 0
  let stabilizer: Stabilizer | null = null
  let sensitivity = 0.7
  // One machine for the scanner's life, so a capture that fired stays latched whatever the
  // options do meanwhile.
  const capture: AutoCapture = createAutoCapture({ sensitivity })
  let options: ScannerOptions = {}
  // The ticket of the capture in progress, 0 when none. Each fire gets a new one, and `reset`
  // drops it: a capture that outlives a reset never ends the next one.
  let tickets = 0
  let current = 0

  function reset() {
    state = INITIAL_SCANNER_STATE
    lastMs = Number.NEGATIVE_INFINITY
    stabilizer?.reset()
    capture.reset()
    current = 0
  }

  return {
    reset,
    done(ticket, taken) {
      if (ticket === 0 || ticket !== current) return state
      current = 0
      capture.done(options.autoCapture?.rearmAfterMs, taken)
      if (state.autoCapture.state === 'capturing' && capture.state !== 'capturing') {
        state = { ...state, autoCapture: { state: capture.state, progress: 0 } }
      }
      return state
    },
    pause() {
      if (current !== 0) return state
      capture.pause(options.autoCapture?.rearmAfterMs)
      state = { ...state, autoCapture: { state: capture.state, progress: 0 } }
      return state
    },
    push(result, pushed = {}) {
      options = pushed
      const tMs = result.frame.timestampMs
      if (tMs < lastMs) reset()
      lastMs = tMs

      const { width, height } = result.frame
      // A 0x0 frame (an error result) would make the aspect NaN, and NaN never compares as a
      // change, so the stabilizer would be stuck with it: such a result is not pushed at all.
      const sized = width > 0 && height > 0
      const frameAspect = width / height
      const wanted = options.autoCapture?.sensitivity ?? 0.7
      if (
        sized &&
        (stabilizer === null || !(Math.abs(frameAspect - aspect) <= 1e-3) || wanted !== sensitivity)
      ) {
        aspect = frameAspect
        stabilizer = createStabilizer({ aspect, windowMs: stabilityWindowMs(wanted) })
      }
      if (wanted !== sensitivity) capture.setSensitivity(wanted)
      sensitivity = wanted

      const detection: Detection = {
        found: result.found,
        quad: result.quad ?? ZERO_QUAD,
        confidence: result.confidence,
        peaks: result.peaks as unknown as Detection['peaks'],
      }
      const stable = sized && stabilizer ? stabilizer.push(detection, tMs) : null
      const enabled = options.autoCapture?.enabled ?? true

      let next: ScannerState
      let fresh = true
      if (stable === null || stable.quad === null) {
        next = { ...INITIAL_SCANNER_STATE, confidence: result.confidence }
      } else if (stable.stale) {
        // The detector found nothing and the stabilizer repeats the last detection: so does the
        // guidance (the metrics of nothing mean nothing), but it may not fire a capture. The view
        // may have changed since: the retained quad is mapped to the current one.
        fresh = false
        next = {
          ...state,
          viewQuad: state.displayQuad && toView(state.displayQuad, result.frame, options.view),
          confidence: result.confidence,
        }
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
        const display = stable.displayQuad as Quad
        next = {
          quad: stable.quad,
          displayQuad: display,
          viewQuad: toView(display, result.frame, options.view),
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
      } else {
        // Time while off does not count toward a countdown.
        capture.cancel()
      }
      state = { ...next, autoCapture }
      if (fire) current = ++tickets
      return { state, fire, ticket: fire ? current : 0 }
    },
  }
}
