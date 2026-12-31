// The decision layer: from detections to a stable quad, quality checks, one guidance and the
// auto-capture state machine. Pure TypeScript, shared by every platform.

export {
  type AutoCapture,
  type CaptureState,
  createAutoCapture,
  DEFAULT_SENSITIVITY,
} from './autoCapture'
export {
  type FitMode,
  frameQuadToPhoto,
  frameToView,
  type Size,
  visibleRegion,
} from './coordinates'
export { measureQuadIn } from './measure'
export { type Guidance, guide, HOLD_STILL_BELOW } from './guidance'
export {
  checkQuality,
  QUALITY_PRESETS,
  type QualityChecks,
  type QualityPreset,
  type QualityThresholds,
} from './quality'
export { createStabilizer, type Stabilizer } from './stabilizer'
export { createRefocus } from './refocus'
export { createSharpest } from './sharpest'
export {
  DEFAULT_REDETECT_MARGIN,
  findPageQuad,
  type QuadSource,
  type RedetectMode,
} from './redetect'
