// `DocumentDetector.setOnResult` keeps one function, so two hooks on the same detector would
// replace each other's. Hooks subscribe here instead, and one function fans the results out.

import { report } from './diagnostics'
import { resultError, resultErrorCode } from './resultError'
import type { FrameResult } from './types'

/** The part of a `DocumentDetector` this needs. */
interface ResultSource<R> {
  setOnResult(onResult: (result: R) => void): void
}

/**
 * Reports the first result of a detector, when it starts to fail and when it works again. A camera gives the same
 * error many times a second: one report for each.
 */
function createWatch(): (result: FrameResult) => void {
  const start = performance.now()
  let first = true
  let failing: { error: string; count: number; since: number } | null = null
  return (result) => {
    const error = resultError(result)
    if (error !== null) {
      if (failing?.error !== error) {
        report({ type: 'detection-failed', code: resultErrorCode(error), message: error })
      }
      const { count = 0, since = performance.now() } = failing ?? {}
      failing = { error, count: count + 1, since }
      return
    }
    // Not looked at, because the model is still loading.
    if (result.error !== undefined) return
    if (failing) {
      const ms = Math.round(performance.now() - failing.since)
      report({ type: 'detection-recovered', failures: failing.count, ms })
      failing = null
    }
    if (first) {
      first = false
      const { timings, frame } = result
      report({ type: 'first-result', ms: Math.round(performance.now() - start), timings, frame })
    }
  }
}

const listeners = new WeakMap<object, Set<(result: never) => void>>()

/**
 * Calls `listener` with every result of `detector`'s camera frames, on the JS thread. Returns the
 * function that stops it. Do not call `detector.setOnResult` yourself on a detector that hooks
 * use: it would replace this fan-out.
 */
export function subscribeToResults<R>(
  detector: ResultSource<R>,
  listener: (result: R) => void,
): () => void {
  let set = listeners.get(detector) as Set<(result: R) => void> | undefined
  if (set === undefined) {
    const all = new Set<(result: R) => void>()
    set = all
    listeners.set(detector, all as Set<(result: never) => void>)
    const watch = createWatch()
    detector.setOnResult((result) => {
      watch(result as unknown as FrameResult)
      for (const l of all) l(result)
    })
  }
  set.add(listener)
  return () => {
    set.delete(listener)
  }
}

/**
 * Hands `result` to the listeners of `detector`, as if its camera had produced it. This is how a
 * replay source feeds the hooks (`useReplaySource`). Does nothing when nobody subscribed.
 */
export function publishResult<R>(detector: object, result: R): void {
  const set = listeners.get(detector) as Set<(result: R) => void> | undefined
  if (set) for (const l of set) l(result)
}
