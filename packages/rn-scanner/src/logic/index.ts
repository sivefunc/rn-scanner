// The decision layer: from detections to a stable quad, quality checks, one guidance and the
// auto-capture state machine. Pure TypeScript, shared by every platform.

export {
  type AutoCapture,
  type AutoCaptureOptions,
  type AutoCaptureResult,
  type CaptureState,
  createAutoCapture,
} from './autoCapture'
export { type FitMode, frameToView, type Size, viewToFrame } from './coordinates'
export { type Guidance, type GuideInput, guide } from './guidance'
export { createOneEuro, type OneEuroOptions } from './oneEuro'
export {
  checkQuality,
  QUALITY_PRESETS,
  type QualityChecks,
  type QualityPreset,
  type QualityThresholds,
} from './quality'
export {
  createStabilizer,
  type StableState,
  type Stabilizer,
  type StabilizerOptions,
} from './stabilizer'
