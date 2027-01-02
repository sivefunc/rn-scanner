// Quality checks of a detected quad and of the pixels inside it, against thresholds that depend on
// how demanding the app wants to be.

import type { Photometrics, QuadMetrics } from '../types'

/** How demanding the quality checks are. */
export type QualityPreset = 'balanced' | 'strict' | 'permissive'

/** The limits a capture has to respect. Coverage and angle use the units of `QuadMetrics`. */
export interface QualityThresholds {
  /** Smallest `coverage` (fraction of the image area covered by the quad) that is not too far. */
  readonly minCoverage: number
  /** Largest `coverage` that is not too close. Below 1. */
  readonly maxCoverage: number
  /** Largest `maxAngleDevDeg`, in degrees, before the page counts as viewed at a bad angle. */
  readonly maxAngleDevDeg: number
  /** Smallest `brightness`, 0..1 (mean luma / 255). */
  readonly minBrightness: number
  /** Largest `glare`, 0..1 (fraction of near-white pixels). */
  readonly maxGlare: number
  /** Smallest `sharpness` (variance of the Laplacian of the luma, in squared luma levels). */
  readonly minSharpness: number
  /**
   * Smallest `sharpness` of a page held still, as a share (0..1) of the sharpest view of it in the last
   * seconds. It finds the blur `minSharpness` misses, which has to let pages with little on them pass. 0, or
   * unset, compares nothing.
   */
  readonly minSharpnessShare?: number
}

/**
 * Largest `coverage` before guidance says `too-close` ("move back"), the same in every preset
 * and for every model (maintainer decision, 2026-12-02): on synthetic pages of growing size,
 * every built-in model except MakeACopy DocQuad finds fewer pages as the page grows. That sweep
 * is the benchmark's `sizes` dataset: tools/benchmark/results/<model>-sizes.json, shown in
 * docs/PROVIDERS.md ("Large pages").
 */
const MAX_COVERAGE = 0.6

/**
 * Thresholds per preset. Starting points, not yet calibrated on device data, except `minCoverage`
 * of `balanced` and `permissive`. The other values in tools/benchmark/results/calibration.json
 * (`maxCoverage`, `maxAngleDevDeg`, `minBrightness`, `minSharpness`) are not adopted: its synthetic
 * set has too few close or tilted pages for them. Glare is in neither of its datasets.
 *
 * `minSharpnessShare`: 30 photos of printed pages were blurred by steps and read again. With 26 % of their
 * sharpness left they had 1.8 % of the letters wrong instead of 0.5 %, and with 10 %, 26 %. On a budget
 * phone, a lens focused at 1.5 m instead of on the page left 29 %. In videos of pages filmed by hand, 116 of
 * 123 frames held still kept over 35 %. How it was measured: https://github.com/sivefunc/react-native-scanner/pull/54
 */
export const QUALITY_PRESETS: Record<QualityPreset, QualityThresholds> = {
  balanced: {
    // tools/benchmark/results/calibration.json, presets.balanced.minCoverage (median JI >= 0.95).
    minCoverage: 0.1,
    maxCoverage: MAX_COVERAGE,
    maxAngleDevDeg: 25,
    minBrightness: 0.25,
    maxGlare: 0.02,
    minSharpness: 80,
    minSharpnessShare: 0.35,
  },
  strict: {
    minCoverage: 0.4,
    maxCoverage: MAX_COVERAGE,
    maxAngleDevDeg: 15,
    minBrightness: 0.3,
    maxGlare: 0.01,
    minSharpness: 120,
    minSharpnessShare: 0.5,
  },
  permissive: {
    // tools/benchmark/results/calibration.json, presets.permissive.minCoverage (median JI >= 0.90).
    minCoverage: 0.1,
    maxCoverage: MAX_COVERAGE,
    maxAngleDevDeg: 35,
    minBrightness: 0.18,
    maxGlare: 0.05,
    minSharpness: 50,
    minSharpnessShare: 0.2,
  },
}

/**
 * One score per measurement, each 0..1 and unitless. Exactly 1 means the measurement is within
 * its threshold; below 1 it falls toward 0 the further it is out, so the scores can drive a
 * progress indicator.
 */
export interface QualityChecks {
  /** Quad area against `minCoverage`..`maxCoverage`. */
  readonly coverage: number
  /** Angle deviation against `maxAngleDevDeg`. */
  readonly angle: number
  /** Brightness against `minBrightness`. */
  readonly brightness: number
  /** Glare against `maxGlare`. */
  readonly glare: number
  /** Sharpness against `minSharpness`. */
  readonly sharpness: number
}

/** `v` limited to 0..1; NaN gives 0, so a measurement that is not a number scores as failed. */
const clamp01 = (v: number): number => (v > 0 ? Math.min(1, v) : 0)

/** 1 when `v >= min`, else `v / min`. */
function atLeast(v: number, min: number): number {
  return v >= min ? 1 : clamp01(v / min)
}

/** 1 when `v <= max`, else `max / v`. */
function atMost(v: number, max: number): number {
  return v <= max ? 1 : clamp01(max / v)
}

/**
 * Scores the measurements of a quad (`m`) and of the luma inside it (`p`) against `t`. Each score
 * is 1 when the measurement passes and lower when it does not; a NaN measurement scores 0.
 */
export function checkQuality(m: QuadMetrics, p: Photometrics, t: QualityThresholds): QualityChecks {
  const coverage =
    m.coverage <= t.maxCoverage
      ? atLeast(m.coverage, t.minCoverage)
      : clamp01((1 - m.coverage) / (1 - t.maxCoverage))
  return {
    coverage,
    angle: atMost(m.maxAngleDevDeg, t.maxAngleDevDeg),
    brightness: atLeast(p.brightness, t.minBrightness),
    glare: atMost(p.glare, t.maxGlare),
    sharpness: atLeast(p.sharpness, t.minSharpness),
  }
}
