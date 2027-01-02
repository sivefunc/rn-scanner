// The auto-capture state machine: fires once when the guidance has stayed `ready` long enough.

import type { Guidance } from './guidance'
import { createPace } from './pace'

/**
 * Where the machine is. `searching`: no document. `locking`: a document is found but something
 * still needs fixing. `countdown`: `ready` and holding. `capturing`: fired, the capture is being
 * taken (until `done`). `paused`: a capture produced a page; nothing fires until `reset` (the
 * app re-arms). `cooldown`: a capture finished; nothing fires until `rearmAfterMs` (see `done`)
 * have passed, then the machine re-arms by itself. A capture that failed re-arms at once without
 * `rearmAfterMs`.
 */
export type CaptureState =
  'searching' | 'locking' | 'countdown' | 'capturing' | 'paused' | 'cooldown'

/** The sensitivity unless the app sets one: a hold of 1020 ms. */
export const DEFAULT_SENSITIVITY = 0.7

/**
 * Milliseconds, at least, that a countdown survives guidance other than `ready` (one jittery
 * detection), paused. The grace period is this or, if more, 2.5 times the median interval between
 * the latest updates, so a slow detector (1 or 2 per second) still completes a countdown.
 */
const MIN_GRACE_MS = 500

/**
 * How long after the last blurred detection a page is captured, at the earliest, milliseconds. The page
 * stops counting as blurred before the lens is there: on a budget phone the sharpness came to 95 % of its
 * last value about 375 ms after the last blurred detection.
 */
const SHARP_AGAIN_MS = 400

/** One tick's answer from {@link AutoCapture.update}. */
export interface AutoCaptureResult {
  /** The state after this update. */
  readonly state: CaptureState
  /**
   * 0..1: how far the countdown is (time the page was held / holdMs); 1 while `capturing`, 0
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
   * Feeds the current guidance at `tMs`. A countdown counts only the time between consecutive updates
   * in which the page is `held`; it fires, once, on a `ready` when that time has reached `holdMs`, and the
   * state then stays `capturing` until {@link done}. Any other update pauses the countdown (nothing is
   * counted, nothing is lost) until it reaches the grace period (500 ms, longer with a slow detector)
   * since the page was last held, which cancels it (back to `locking`, or `searching` for `no-document`).
   * A page held again the grace period or more after the last time, after a pause in the updates for
   * instance, starts a new countdown.
   *
   * `fresh` is false when the detector found nothing in this update and `primary` is the one of
   * the previous detection, repeated. The time still counts, but such an update never fires: the
   * capture waits for the next `ready` that comes from a detection (its progress is 1 until
   * then).
   *
   * `failing` is all that is wrong, `primary` first; by default only `primary`. The page is held when that
   * is nothing, or only `blurred`, which is for the lens to put right: the time counts then, so nobody
   * holds still twice. But a capture waits until 400 ms after the last of the blur, whatever else was
   * wrong with it.
   */
  update(
    primary: Guidance,
    tMs: number,
    fresh?: boolean,
    failing?: readonly Guidance[],
  ): AutoCaptureResult
  /** The current state, as the last update or call left it. */
  readonly state: CaptureState
  /**
   * The capture that fired has finished. `taken` (default true): it produced a page. Without
   * `rearmAfterMs` the machine is then `paused` until {@link reset} if the capture was taken, so a
   * page left in view is not taken twice, and `searching` (armed again) if it failed. With
   * `rearmAfterMs` it is in `cooldown` for that many milliseconds either way (counted from the
   * first update after this call, on the update clock), then searches again. Does nothing unless
   * `capturing`, so a `reset` while the capture runs wins.
   */
  done(rearmAfterMs?: number, taken?: boolean): void
  /**
   * A page was taken outside the countdown (a manual capture): the machine pauses as after a
   * taken automatic capture (`paused`, or `cooldown` for `rearmAfterMs`; see {@link done}), so the
   * page left in view is not taken again by itself. Does nothing while `capturing`: that capture's
   * own `done` decides.
   */
  pause(rearmAfterMs?: number): void
  /**
   * Drops a countdown in progress (back to `searching`); `capturing`, `paused` and `cooldown` are
   * kept. For updates that are not fed, while auto-capture is off: their time must not count.
   */
  cancel(): void
  /** Changes the hold (see `holdMsFor`); a countdown in progress keeps the time it counted. */
  setSensitivity(sensitivity: number): void
  /** Back to `searching`, forgetting any countdown, pause or cooldown: armed again. */
  reset(): void
}

/**
 * Milliseconds of `ready` that fire a capture at `sensitivity` (0..1, limited to that range; NaN
 * counts as the default): 2000 at 0, 600 at 1. 1020 at the default 0.7.
 */
export function holdMsFor(sensitivity: number): number {
  const s = Number.isNaN(sensitivity) ? DEFAULT_SENSITIVITY : Math.min(1, Math.max(0, sensitivity))
  // Rounded to a microsecond so 0.7 gives 1020, not 1020.0000000000001.
  return Math.round((2000 - 1400 * s) * 1000) / 1000
}

/** Creates the state machine, in `searching`, with the hold of `DEFAULT_SENSITIVITY`. */
export function createAutoCapture(): AutoCapture {
  let holdMs = holdMsFor(DEFAULT_SENSITIVITY)
  const pace = createPace(MIN_GRACE_MS)

  let state: CaptureState = 'searching'
  /** Milliseconds counted toward the hold: only time between consecutive updates with the page held. */
  let heldMs = 0
  let lastHeld = 0
  let lastWasHeld = false
  /** When the page was last blurred. */
  let blurredAt = Number.NEGATIVE_INFINITY
  /** Length of the cooldown, and its start: null until the first update after `done`. */
  let cooldownMs = 0
  let cooldownSince: number | null = null

  const result = (progress: number, fire = false): AutoCaptureResult => ({
    state,
    progress,
    fire,
  })

  return {
    get state() {
      return state
    },
    update(primary, tMs, fresh = true, failing = primary === 'ready' ? [] : [primary]) {
      const graceMs = pace.observe(tMs)
      if (failing.includes('blurred')) blurredAt = tMs
      if (state === 'capturing') return result(1)
      if (state === 'paused') return result(0)
      if (state === 'cooldown') {
        cooldownSince ??= tMs
        if (tMs - cooldownSince < cooldownMs) return result(0)
        state = 'searching'
      }
      const recent = state === 'countdown' && tMs - lastHeld < graceMs
      if (failing.some((problem) => problem !== 'blurred')) {
        lastWasHeld = false
        if (recent) return result(Math.min(1, heldMs / holdMs))
        state = primary === 'no-document' ? 'searching' : 'locking'
        return result(0)
      }
      if (!recent) {
        state = 'countdown'
        heldMs = 0
      } else if (lastWasHeld) {
        heldMs += tMs - lastHeld
      }
      lastHeld = tMs
      lastWasHeld = true
      if (heldMs >= holdMs && fresh && tMs - blurredAt >= SHARP_AGAIN_MS) {
        state = 'capturing'
        return result(1, true)
      }
      return result(Math.min(1, heldMs / holdMs))
    },
    done(rearmAfterMs, taken = true) {
      if (state !== 'capturing') return
      if (rearmAfterMs === undefined) {
        state = taken ? 'paused' : 'searching'
      } else {
        state = 'cooldown'
        cooldownMs = Math.max(0, rearmAfterMs)
        cooldownSince = null
      }
    },
    pause(rearmAfterMs) {
      if (state === 'capturing') return
      if (rearmAfterMs === undefined) {
        state = 'paused'
      } else {
        state = 'cooldown'
        cooldownMs = Math.max(0, rearmAfterMs)
        cooldownSince = null
      }
    },
    cancel() {
      if (state === 'countdown' || state === 'locking') state = 'searching'
    },
    setSensitivity(sensitivity) {
      holdMs = holdMsFor(sensitivity)
    },
    reset() {
      state = 'searching'
    },
  }
}
