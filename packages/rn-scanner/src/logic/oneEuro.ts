// The One Euro filter (Casiez, Roussel, Vogel 2012): a low-pass filter whose cutoff rises with the
// speed of the signal, so a still value is smoothed hard and a moving one follows with little lag.
// Used only to smooth what is drawn; decisions use the raw detections.

/** Tuning of a One Euro filter. Every field is optional. */
export interface OneEuroOptions {
  /** Cutoff in Hz when the signal is still; lower smooths more. Default 1.0. */
  readonly minCutoff?: number
  /** How much the cutoff grows per unit of speed (units of the signal per second). Default 0.5. */
  readonly beta?: number
  /** Cutoff in Hz of the filter that smooths the speed estimate. Default 1.0. */
  readonly dCutoff?: number
}

/** Smoothing factor of a first-order low-pass with the given cutoff (Hz) and step (seconds). */
function alpha(cutoffHz: number, dtSeconds: number): number {
  const tau = 1 / (2 * Math.PI * cutoffHz)
  return 1 / (1 + tau / dtSeconds)
}

/**
 * Creates a One Euro filter for one scalar signal. The returned function takes a sample and its
 * timestamp in milliseconds (any origin, non-decreasing) and returns the smoothed sample, in the
 * same unit as the input. The first sample, and any sample whose timestamp does not advance,
 * passes through unchanged. Defaults: `minCutoff` 1.0 Hz, `beta` 0.5, `dCutoff` 1.0 Hz (tunable;
 * display only).
 */
export function createOneEuro(o: OneEuroOptions = {}): (value: number, tMs: number) => number {
  const minCutoff = o.minCutoff ?? 1.0
  const beta = o.beta ?? 0.5
  const dCutoff = o.dCutoff ?? 1.0
  let started = false
  let prevRaw = 0
  let prevFiltered = 0
  let prevSpeed = 0
  let prevT = 0

  return (value, tMs) => {
    if (!started) {
      started = true
      prevRaw = value
      prevFiltered = value
      prevT = tMs
      return value
    }
    const dt = (tMs - prevT) / 1000
    if (!(dt > 0)) return prevFiltered
    const speed = (value - prevRaw) / dt
    const speedHat = prevSpeed + alpha(dCutoff, dt) * (speed - prevSpeed)
    const cutoff = minCutoff + beta * Math.abs(speedHat)
    const filtered = prevFiltered + alpha(cutoff, dt) * (value - prevFiltered)
    prevRaw = value
    prevFiltered = filtered
    prevSpeed = speedHat
    prevT = tMs
    return filtered
  }
}
