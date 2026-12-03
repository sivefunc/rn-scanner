// The 120 s performance run of the live screen: percentiles of the per-step timings and the
// detection rate, and the one log line the host script (tools/benchmark/src/device.ts) reads.
// Plain TypeScript, no React Native: tested with `bun test`.

/** The timings of one detection, milliseconds. */
export interface PerfSample {
  /** When the result arrived (`performance.now()`), milliseconds. */
  readonly tMs: number
  readonly preprocessMs: number
  readonly inferMs: number
  readonly decodeMs: number
}

/** Two percentiles of one timing, milliseconds. */
export interface P {
  readonly p50: number
  readonly p95: number
}

/** A run summarized. Percentiles are NaN when there were no samples. */
export interface PerfSummary {
  /** Results per second over the whole run. */
  readonly detectionsPerS: number
  readonly preprocessMs: P
  readonly inferMs: P
  readonly decodeMs: P
  /** Preprocess + infer + decode of each sample. */
  readonly totalMs: P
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

/** Summarizes the samples of a run that lasted `durationMs` milliseconds. */
export function summarize(samples: readonly PerfSample[], durationMs: number): PerfSummary {
  return {
    detectionsPerS: durationMs > 0 ? (samples.length * 1000) / durationMs : 0,
    preprocessMs: percentiles(samples.map((s) => s.preprocessMs)),
    inferMs: percentiles(samples.map((s) => s.inferMs)),
    decodeMs: percentiles(samples.map((s) => s.decodeMs)),
    totalMs: percentiles(samples.map((s) => s.preprocessMs + s.inferMs + s.decodeMs)),
  }
}

/** Marks the log line; `device.ts` matches it in logcat. */
export const BENCH_TAG = 'RNSCANNER_BENCH'

/**
 * `RNSCANNER_BENCH ` followed by the summary as JSON with the provider (the manifest's `id`) and the
 * platform (`Platform.OS`). Under 1,000 characters, so logcat does not split it (its limit is about
 * 4 KB per entry). Times are rounded to 0.01 ms.
 */
export function benchLine(s: PerfSummary, provider: string, platform: string): string {
  const round = (n: number) => Math.round(n * 100) / 100
  const p = ({ p50, p95 }: P) => ({ p50: round(p50), p95: round(p95) })
  return `${BENCH_TAG} ${JSON.stringify({
    provider,
    platform,
    detectionsPerS: round(s.detectionsPerS),
    preprocessMs: p(s.preprocessMs),
    inferMs: p(s.inferMs),
    decodeMs: p(s.decodeMs),
    totalMs: p(s.totalMs),
  })}`
}
