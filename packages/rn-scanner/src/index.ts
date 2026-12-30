export { createDocumentDetector, loadDetector } from './detector'
export type { WebDocumentDetector, WebImage } from './detector.web'
export type { DetectorOptions, FallbackModel, WebFiles } from './detectorModel'
export { ManifestError, type ModelManifest, parseManifest } from './manifest'
export type { CaptureOptions, CaptureSettings, CaptureTimings, Page } from './capture'
export { capturePage, pageFromImage, photoResolution } from './capture'
export type { QuadSource, RedetectMode } from './logic'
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
export type {
  DetectionResult,
  DetectionTimings,
  DocumentDetector,
  FrameInfo,
  FrameResult,
  PageFilter,
  WarpedImage,
  WarpTimings,
} from './specs/DocumentDetector.nitro'
export type { Photometrics, Point, Quad, QuadMetrics, Rect } from './types'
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
export { type ReplayOptions, useReplaySource } from './useReplaySource'
