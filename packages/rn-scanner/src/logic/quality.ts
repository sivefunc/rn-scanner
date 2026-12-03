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
}

/**
 * Largest `coverage` before guidance says `too-close` ("move back"), the same in every preset.
 * On a sweep of synthetic pages of growing size, every built-in model except MakeACopy DocQuad
 * starts losing the page above about 60 % coverage, so a page is asked to stay below that whatever
 * the model (maintainer decision, 2026-12-02). That sweep is to be committed as a benchmark
 * dataset (plan 3, Task 8); until then this value has no committed result behind it.
 */
export const MAX_COVERAGE = 0.6

/**
 * Thresholds per preset. Starting points, not yet calibrated on device data, except `minCoverage`
 * of `balanced` and `permissive`. The other values in tools/benchmark/results/calibration.json
 * (`maxCoverage`, `maxAngleDevDeg`, `minBrightness`, `minSharpness`) are not adopted: its synthetic
 * set has too few close or tilted pages for them. Glare is in neither of its datasets.
 *
 * `maxCoverage` is one limit for every preset and every model, `MAX_COVERAGE` (maintainer
 * decision, 2026-12-02).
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
  },
  strict: {
    minCoverage: 0.4,
    maxCoverage: MAX_COVERAGE,
    maxAngleDevDeg: 15,
    minBrightness: 0.3,
    maxGlare: 0.01,
    minSharpness: 120,
  },
  permissive: {
    // tools/benchmark/results/calibration.json, presets.permissive.minCoverage (median JI >= 0.90).
    minCoverage: 0.1,
    maxCoverage: MAX_COVERAGE,
    maxAngleDevDeg: 35,
    minBrightness: 0.18,
    maxGlare: 0.05,
    minSharpness: 50,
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
    m.coverage >= t.minCoverage && m.coverage <= t.maxCoverage
      ? 1
      : m.coverage < t.minCoverage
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
