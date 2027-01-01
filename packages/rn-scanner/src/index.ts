export { createDocumentDetector, loadDetector } from './detector'
export type { WebDocumentDetector, WebImage } from './detector.web'
export type { DetectorOptions, FallbackModel, WebFiles } from './detectorModel'
export {
  addDiagnosticsListener,
  type Backend,
  type DiagnosticEvent,
  type LoadedFile,
} from './diagnostics'
export { ScannerError, type ScannerErrorCode } from './errors'
export { ManifestError, type ModelManifest, parseManifest } from './manifest'
export type { CaptureOptions, CaptureSettings, CaptureTimings, Page } from './capture'
export { capturePage, pageFromImage, photoResolution } from './capture'
export {
  type Guidance,
  QUALITY_PRESETS,
  type QualityPreset,
  type QualityThresholds,
  type QuadSource,
  type RedetectMode,
} from './logic'
export {
  DocumentScannerView,
  type DocumentScannerViewProps,
  type DocumentScannerViewRef,
} from './DocumentScannerView'
export type { OverlayStyle } from './Overlay'
export {
  type AppleVisionDetectorState,
  createAppleVisionDetector,
  DEFAULT_MIN_CONFIDENCE,
  type UseAppleVisionDetectorOptions,
  useAppleVisionDetector,
} from './providers/appleVision'
export type {
  AppleVisionDetectorProps,
  ModelDetectorProps,
  ScannerViewBaseProps,
} from './scannerView'
export type { AppleVisionDetector } from './specs/AppleVisionDetector.nitro'
export type { DocumentDetector } from './specs/DocumentDetector.nitro'
export type {
  DetectionResult,
  DetectionTimings,
  FrameInfo,
  FrameResult,
  PageFilter,
  Photometrics,
  Point,
  Quad,
  QuadMetrics,
  Rect,
  WarpedImage,
  WarpTimings,
} from './types'
export {
  type DocumentDetectorState,
  type UseDocumentDetectorOptions,
  useDocumentDetector,
} from './useDocumentDetector'
export type { ScannerOptions, ScannerState } from './scanner'
export {
  type DocumentScanner,
  type ScannerDetector,
  useDocumentScanner,
} from './useDocumentScanner'
export { type RefocusOptions, useRefocus } from './useRefocus'
export { type ReplayOptions, useReplaySource } from './useReplaySource'
