// Reduces the quality measurements to one instruction for the user, the most important thing to
// fix first.

import type { Photometrics, QuadMetrics } from '../types'
import type { QualityThresholds } from './quality'

/**
 * What the user should do, or `ready`. The order of this union is the priority: when several
 * things are wrong, the earliest one is shown first.
 */
export type Guidance =
  | 'no-document'
  | 'partial'
  | 'too-close'
  | 'too-far'
  | 'bad-angle'
  | 'too-dark'
  | 'glare'
  | 'blurred'
  | 'moving'
  | 'hold-still'
  | 'ready'

/** Stability (0..1) below which the document counts as `moving`. */
const MOVING_BELOW = 0.5
/** Stability (0..1) below which, from `MOVING_BELOW` up, the user is asked to `hold-still`. */
const HOLD_STILL_BELOW = 0.75

/** What {@link guide} looks at. */
export interface GuideInput {
  /** True when a document is detected. */
  readonly found: boolean
  /** Metrics of the detected quad; null when none. */
  readonly metrics: QuadMetrics | null
  /** Exposure and focus inside the quad. */
  readonly photo: Photometrics
  /** Stability, 0..1, from the stabilizer. */
  readonly stability: number
  /** Limits to check against. */
  readonly thresholds: QualityThresholds
}

/**
 * Picks the one instruction to show. `primary` is the highest-priority problem (or `ready`) and
 * `failing` lists every problem found, in priority order and without `ready`; it is empty exactly
 * when `primary` is `ready`. Without a document, `no-document` is the only problem, since the
 * photometrics of nothing mean nothing.
 *
 * `partial` is a quad touching the edge while its coverage is at most `maxCoverage`; `too-close`
 * is coverage above `maxCoverage`; `too-far` is coverage below `minCoverage`. A measurement that
 * is NaN fails its check.
 */
export function guide(input: GuideInput): { primary: Guidance; failing: Guidance[] } {
  const { metrics: m, photo: p, thresholds: t, stability } = input
  if (!input.found || m === null) return { primary: 'no-document', failing: ['no-document'] }

  // Every test is written so that it fails on NaN: a measurement that is not a number is a
  // problem, never a pass (detectors other than the built-in one can produce one).
  const failing: Guidance[] = []
  if (m.touchesEdge && m.coverage <= t.maxCoverage) failing.push('partial')
  if (!(m.coverage <= t.maxCoverage)) failing.push('too-close')
  if (!(m.coverage >= t.minCoverage)) failing.push('too-far')
  if (!(m.maxAngleDevDeg <= t.maxAngleDevDeg)) failing.push('bad-angle')
  if (!(p.brightness >= t.minBrightness)) failing.push('too-dark')
  if (!(p.glare <= t.maxGlare)) failing.push('glare')
  if (!(p.sharpness >= t.minSharpness)) failing.push('blurred')
  if (!(stability >= MOVING_BELOW)) failing.push('moving')
  else if (!(stability >= HOLD_STILL_BELOW)) failing.push('hold-still')

  return { primary: failing[0] ?? 'ready', failing }
}
