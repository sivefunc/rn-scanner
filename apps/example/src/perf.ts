// The 120 s performance run of the live screen: percentiles of the time every step takes and the
// detection rate, and the one log line the host script (tools/benchmark/src/device.ts) reads.
// Plain TypeScript, no React Native: tested with `bun test`.

// By path: the package's index would bring React Native into the root type check, which covers this file.
import type { DetectionTimings } from '@sivefunc/react-native-scanner/src/types'

/**
 * The steps of a camera frame, in the order they happen; `totalMs` covers `copyMs` to `waitMs`.
 * - `cameraMs`: from the sensor to the detector's hands (the camera's own pipeline). Below zero, by
 *   the time the phone has slept since it started, on phones whose camera stamps frames with a clock
 *   that counts sleep: only the host can tell both clocks apart, and device.ts puts it right.
 * - `copyMs` to `measureMs`: the detector's (`DetectionTimings`).
 * - `waitMs`: what `totalMs` has over the sum of the detector's steps.
 * - `deliverMs`: from the finished result to its listener on the JavaScript thread.
 * - `decideMs`: the scanner's decisions about it (stabilizer, quality, guidance, auto-capture).
 * - `drawMs`: React, from the listener to the committed screen (this screen's, not the view's).
 */
export const STEPS = [
  'cameraMs',
  'copyMs',
  'preprocessMs',
  'inferMs',
  'decodeMs',
  'measureMs',
  'waitMs',
  'totalMs',
  'deliverMs',
  'decideMs',
  'drawMs',
] as const

/** The time of every step of one detection, milliseconds. */
export type PerfSample = Readonly<Record<(typeof STEPS)[number], number>>

/** Two percentiles of one step, milliseconds; NaN when there were no samples. */
export interface P {
  readonly p50: number
  readonly p95: number
}

/** A run summarized. */
export type PerfSummary = Readonly<Record<(typeof STEPS)[number], P>> & {
  /** Results per second over the whole run. */
  readonly detectionsPerS: number
  /** Share of the results in which a page was found, 0..1. */
  readonly foundShare: number
}

/**
 * The steps a result and its arrival tell, on the clock of `performance.now()`.
 *
 * @param timestampMs The frame's capture time (see `cameraMs` in `STEPS`).
 * @param arrivedMs   When the listener got the result.
 */
export function stepsOf(t: DetectionTimings, timestampMs: number, arrivedMs: number) {
  const steps = t.copyMs + t.preprocessMs + t.inferMs + t.decodeMs + t.measureMs
  return {
    cameraMs: t.startMs - timestampMs,
    copyMs: t.copyMs,
    preprocessMs: t.preprocessMs,
    inferMs: t.inferMs,
    decodeMs: t.decodeMs,
    measureMs: t.measureMs,
    waitMs: t.totalMs - steps,
    totalMs: t.totalMs,
    deliverMs: arrivedMs - (t.startMs + t.totalMs),
  }
}

/** Nearest-rank percentile of sorted values: the value at rank ceil(p/100 * n), 1-based. */
function nearestRank(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return Number.NaN
  const rank = Math.max(1, Math.ceil((p / 100) * sorted.length))
  return sorted[rank - 1] as number
}

function percentiles(values: number[]): P {
  const sorted = values.sort((a, b) => a - b)
  return { p50: nearestRank(sorted, 50), p95: nearestRank(sorted, 95) }
}

/** Summarizes the samples of a run that lasted `durationMs` milliseconds and found `found` pages. */
export function summarize(
  samples: readonly PerfSample[],
  durationMs: number,
  found: number,
): PerfSummary {
  const steps = Object.fromEntries(
    STEPS.map((k) => [k, percentiles(samples.map((s) => s[k]))]),
  ) as Record<(typeof STEPS)[number], P>
  return {
    detectionsPerS: durationMs > 0 ? (samples.length * 1000) / durationMs : 0,
    foundShare: samples.length > 0 ? found / samples.length : 0,
    ...steps,
  }
}

/** Marks the log line; `device.ts` matches it in logcat. */
export const BENCH_TAG = 'RNSCANNER_BENCH'

/**
 * `RNSCANNER_BENCH ` followed by the summary as JSON with the provider (the manifest's `id`) and the
 * platform (`Platform.OS`). Under 1,000 characters, so logcat does not split it (its limit is about
 * 4 KB per entry). Times are rounded to 0.01 ms; a step that was not told is null.
 */
export function benchLine(s: PerfSummary, provider: string, platform: string): string {
  const round = (n: number) => Math.round(n * 100) / 100
  const steps = STEPS.map((k) => {
    const { p50, p95 } = s[k]
    return [k, Number.isNaN(p50) ? null : { p50: round(p50), p95: round(p95) }]
  })
  return `${BENCH_TAG} ${JSON.stringify({
    provider,
    platform,
    detectionsPerS: round(s.detectionsPerS),
    foundShare: round(s.foundShare),
    ...Object.fromEntries(steps),
  })}`
}
