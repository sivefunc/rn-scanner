// The auto-capture state machine: fires once when the guidance has stayed `ready` long enough.

import type { Guidance } from './guidance'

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
  /** Milliseconds after `done` during which nothing can fire. Default 1500. */
  readonly cooldownMs?: number
}

/** One tick's answer from {@link AutoCapture.update}. */
export interface AutoCaptureResult {
  /** The state after this update. */
  readonly state: CaptureState
  /** 0..1: how far the countdown is (elapsed / holdMs); 1 while `capturing`, 0 otherwise. */
  readonly progress: number
  /** True on exactly one update per capture: the one that completes the countdown. */
  readonly fire: boolean
}

/** The auto-capture state machine. Times are milliseconds, non-decreasing, any origin. */
export interface AutoCapture {
  /**
   * Feeds the current guidance at `tMs`. The countdown starts on the first `ready` and any other
   * guidance cancels it (back to `locking`, or `searching` for `no-document`). It fires, once,
   * when `ready` has held for `holdMs`; the state then stays `capturing` until `done`.
   */
  update(primary: Guidance, tMs: number): AutoCaptureResult
  /** The capture finished (or was taken by hand) at `tMs`: starts the cooldown. */
  done(tMs: number): void
  /** Back to `searching`, forgetting any countdown or cooldown. */
  reset(): void
}

/** Creates the state machine. Defaults: `sensitivity` 0.7 (hold 1020 ms), `cooldownMs` 1500. */
export function createAutoCapture(o: AutoCaptureOptions = {}): AutoCapture {
  const sensitivity = Math.min(1, Math.max(0, o.sensitivity ?? 0.7))
  // Rounded to a microsecond so 0.7 gives 1020, not 1020.0000000000001.
  const holdMs = Math.round((2000 - 1400 * sensitivity) * 1000) / 1000
  const cooldownMs = o.cooldownMs ?? 1500

  let state: CaptureState = 'searching'
  let readySince = 0
  let cooldownSince = 0

  const result = (progress: number, fire = false): AutoCaptureResult => ({
    state,
    progress,
    fire,
  })

  return {
    update(primary, tMs) {
      if (state === 'capturing') return result(1)
      if (state === 'cooldown') {
        if (tMs - cooldownSince < cooldownMs) return result(0)
        state = 'searching'
      }
      if (primary !== 'ready') {
        state = primary === 'no-document' ? 'searching' : 'locking'
        return result(0)
      }
      if (state !== 'countdown') {
        state = 'countdown'
        readySince = tMs
      }
      const elapsed = tMs - readySince
      if (elapsed >= holdMs) {
        state = 'capturing'
        return result(1, true)
      }
      return result(elapsed / holdMs)
    },
    done(tMs) {
      state = 'cooldown'
      cooldownSince = tMs
    },
    reset() {
      state = 'searching'
    },
  }
}
