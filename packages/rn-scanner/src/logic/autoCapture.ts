// The auto-capture state machine: fires once when the guidance has stayed `ready` long enough.

import type { Guidance } from './guidance'
import { createPace } from './pace'

/**
 * Where the machine is. `searching`: no document. `locking`: a document is found but something
 * still needs fixing. `countdown`: `ready` and holding. `capturing`: fired, waiting for `done`.
 * `cooldown`: a capture just ended, ignoring input.
 */
export type CaptureState = 'searching' | 'locking' | 'countdown' | 'capturing' | 'cooldown'

/** Options of {@link createAutoCapture}. Every field is optional. */
export interface AutoCaptureOptions {
  /** 0..1; higher fires sooner. `holdMs = 2000 - 1400 * sensitivity`. Default 0.7 (1020 ms). */
  readonly sensitivity?: number
  /** Milliseconds after a capture during which nothing can fire. Default 1500. */
  readonly cooldownMs?: number
  /**
   * Milliseconds, at least, that a countdown survives guidance other than `ready` (one jittery
   * detection), paused. Default 500. Guidance other than `ready` for the grace period, or a
   * `ready` that long after the previous one, starts over. The grace period is this or, if more,
   * 2.5 times the median interval between the latest updates, so a slow detector (1 or 2 per
   * second) still completes a countdown.
   */
  readonly graceMs?: number
}

/** One tick's answer from {@link AutoCapture.update}. */
export interface AutoCaptureResult {
  /** The state after this update. */
  readonly state: CaptureState
  /**
   * 0..1: how far the countdown is (time spent `ready` / holdMs); 1 while `capturing`, 0
   * otherwise.
   */
  readonly progress: number
  /** True on exactly one update per capture: the one that completes the countdown. */
  readonly fire: boolean
}

/**
 * The auto-capture state machine. Times are the milliseconds of the detections, non-decreasing,
 * any origin.
 */
export interface AutoCapture {
  /**
   * Feeds the current guidance at `tMs`. A countdown starts on a `ready` and counts only the time
   * between consecutive `ready` updates; it fires, once, on the `ready` that brings that time to
   * `holdMs`, and the state then stays `capturing` until {@link done}. Other guidance pauses the
   * countdown (nothing is counted, nothing is lost) until it reaches the grace period (`graceMs`
   * or longer, see there) since the last `ready`, which cancels it (back to `locking`, or
   * `searching` for `no-document`). A `ready` the grace period or more after the previous one,
   * after a pause in the updates for instance, starts a new countdown.
   *
   * `fresh` is false when the detector found nothing in this update and `primary` is the one of
   * the previous detection, repeated. The time still counts, but such an update never fires: the
   * capture waits for the next `ready` that comes from a detection (its progress is 1 until
   * then).
   */
  update(primary: Guidance, tMs: number, fresh?: boolean): AutoCaptureResult
  /**
   * The capture finished, or was taken by hand: the cooldown starts at the next update. After
   * it, a page still in view and still `ready` is captured again after a new countdown, so close
   * the scanner (or stop calling {@link update}) once the page is taken.
   */
  done(): void
  /** Back to `searching`, forgetting any countdown or cooldown. */
  reset(): void
}

/**
 * Milliseconds of `ready` that fire a capture at `sensitivity` (0..1, limited to that range):
 * 2000 at 0, 600 at 1. 1020 at the default 0.7.
 */
export function holdMsFor(sensitivity: number): number {
  const s = Math.min(1, Math.max(0, sensitivity))
  // Rounded to a microsecond so 0.7 gives 1020, not 1020.0000000000001.
  return Math.round((2000 - 1400 * s) * 1000) / 1000
}

/**
 * Creates the state machine. Defaults: `sensitivity` 0.7 (hold 1020 ms), `cooldownMs` 1500,
 * `graceMs` 500 (a floor).
 */
export function createAutoCapture(o: AutoCaptureOptions = {}): AutoCapture {
  const holdMs = holdMsFor(o.sensitivity ?? 0.7)
  const cooldownMs = o.cooldownMs ?? 1500
  const pace = createPace(o.graceMs ?? 500)

  let state: CaptureState = 'searching'
  /** Milliseconds counted toward the hold: only time between consecutive `ready` updates. */
  let readyMs = 0
  let lastReady = 0
  let lastWasReady = false
  /** Start of the cooldown; null until the first update after `done`. */
  let cooldownSince: number | null = null

  const result = (progress: number, fire = false): AutoCaptureResult => ({
    state,
    progress,
    fire,
  })

  return {
    update(primary, tMs, fresh = true) {
      const graceMs = pace.observe(tMs)
      if (state === 'capturing') return result(1)
      if (state === 'cooldown') {
        cooldownSince ??= tMs
        if (tMs - cooldownSince < cooldownMs) return result(0)
        state = 'searching'
      }
      const recent = state === 'countdown' && tMs - lastReady < graceMs
      if (primary !== 'ready') {
        lastWasReady = false
        if (recent) return result(Math.min(1, readyMs / holdMs))
        state = primary === 'no-document' ? 'searching' : 'locking'
        return result(0)
      }
      if (!recent) {
        state = 'countdown'
        readyMs = 0
      } else if (lastWasReady) {
        readyMs += tMs - lastReady
      }
      lastReady = tMs
      lastWasReady = true
      if (readyMs >= holdMs && fresh) {
        state = 'capturing'
        return result(1, true)
      }
      return result(Math.min(1, readyMs / holdMs))
    },
    done() {
      state = 'cooldown'
      cooldownSince = null
    },
    reset() {
      state = 'searching'
    },
  }
}
