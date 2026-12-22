// The decision layer: from detections to a stable quad, quality checks, one guidance and the
// auto-capture state machine. Pure TypeScript, shared by every platform.

export {
  type AutoCapture,
  type AutoCaptureOptions,
  type AutoCaptureResult,
  type CaptureState,
  createAutoCapture,
} from './autoCapture'
export {
  type FitMode,
  frameQuadToPhoto,
  frameToView,
  type Size,
  viewToFrame,
  visibleRegion,
} from './coordinates'
export { EDGE_MARGIN, measureQuadIn } from './measure'
export { type Guidance, type GuideInput, guide } from './guidance'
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
export { createRefocus } from './refocus'
export {
  cropAround,
  DEFAULT_REDETECT_MARGIN,
  findPageQuad,
  type QuadSource,
  type RedetectMode,
} from './redetect'
