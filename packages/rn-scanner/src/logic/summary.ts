// How a scan went, in numbers: what an app needs to tell why somebody could not get a page.

import type { DetectionTimings } from '../types'
import type { CaptureState } from './autoCapture'
import type { Guidance } from './guidance'

/** A scan from opening to closing it. Times in milliseconds; null for what did not happen. */
export interface ScanSummary {
  readonly durationMs: number
  /** Camera frames looked at, those with a page, and those that could not be looked at. */
  readonly results: number
  readonly found: number
  readonly failures: number
  /** From opening it to the first frame looked at, the first page, and the first page with nothing to fix. */
  readonly firstResultMs: number | null
  readonly firstFoundMs: number | null
  readonly firstReadyMs: number | null
  /** How long the user was told each thing. */
  readonly guidanceMs: Partial<Record<Guidance, number>>
  /** Countdowns to an automatic capture that started, and how many ended without one. */
  readonly countdowns: number
  readonly countdownsLost: number
  /** Automatic captures taken, and those that failed. */
  readonly captures: number
  readonly capturesFailed: number
  /** `DetectionTimings.totalMs`: the median, and the one 95 % were faster than. */
  readonly detectionMs: { readonly p50: number; readonly p95: number } | null
}

/** Collects a `ScanSummary`. */
export interface ScanLog {
  /** Notes a result and what the scanner made of it. */
  update(
    result: {
      readonly found: boolean
      readonly error?: string
      readonly timings?: Pick<DetectionTimings, 'totalMs'>
    },
    state: { readonly guidance: Guidance; readonly capture: CaptureState },
    nowMs: number,
  ): void
  /** Notes how an automatic capture ended. */
  captured(taken: boolean): void
  summary(nowMs: number): ScanSummary
}

/** The detection times kept for the two percentiles; later ones replace the oldest. */
const TIMES = 512

/** Starts a log at `startMs`. */
export function createScanLog(startMs: number): ScanLog {
  const times: number[] = []
  let timed = 0
  const guidanceMs: Partial<Record<Guidance, number>> = {}
  let results = 0
  let found = 0
  let failures = 0
  let first: number | null = null
  let firstFound: number | null = null
  let firstReady: number | null = null
  let countdowns = 0
  let lost = 0
  let captures = 0
  let capturesFailed = 0
  /** What is being told, and since when. */
  let told: { guidance: Guidance; sinceMs: number } | null = null
  let capture: CaptureState = 'searching'

  const settle = (nowMs: number) => {
    if (!told) return
    guidanceMs[told.guidance] = Math.round((guidanceMs[told.guidance] ?? 0) + nowMs - told.sinceMs)
  }
  return {
    update(result, state, nowMs) {
      const at = Math.round(nowMs - startMs)
      first ??= at
      if (result.error !== undefined) failures++
      else if (result.timings) times[timed++ % TIMES] = result.timings.totalMs
      results++
      if (result.found) {
        found++
        firstFound ??= at
      }
      if (state.guidance === 'ready') firstReady ??= at
      if (told?.guidance !== state.guidance) {
        settle(nowMs)
        told = { guidance: state.guidance, sinceMs: nowMs }
      }
      if (state.capture !== capture) {
        if (state.capture === 'countdown') countdowns++
        else if (capture === 'countdown' && state.capture !== 'capturing') lost++
        capture = state.capture
      }
    },
    captured(taken) {
      if (taken) captures++
      else capturesFailed++
    },
    summary(nowMs) {
      const sorted = [...times].sort((a, b) => a - b)
      const at = (share: number) => sorted[Math.floor(share * (sorted.length - 1))] ?? 0
      const ended = { ...guidanceMs }
      if (told) {
        ended[told.guidance] = Math.round((ended[told.guidance] ?? 0) + nowMs - told.sinceMs)
      }
      return {
        durationMs: Math.round(nowMs - startMs),
        results,
        found,
        failures,
        firstResultMs: first,
        firstFoundMs: firstFound,
        firstReadyMs: firstReady,
        guidanceMs: ended,
        countdowns,
        countdownsLost: lost + (capture === 'countdown' ? 1 : 0),
        captures,
        capturesFailed,
        detectionMs: sorted.length > 0 ? { p50: at(0.5), p95: at(0.95) } : null,
      }
    },
  }
}
