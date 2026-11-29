export { createDocumentDetector, type DetectorOptions, loadDetector } from './detector'
export { ManifestError, type ModelManifest, parseManifest } from './manifest'
export type {
  DetectionResult,
  DetectionTimings,
  DocumentDetector,
  FrameInfo,
  FrameResult,
} from './specs/DocumentDetector.nitro'
export type { Photometrics, Point, Quad, QuadMetrics, Rect } from './types'
export {
  type DocumentDetectorState,
  type UseDocumentDetectorOptions,
  useDocumentDetector,
} from './useDocumentDetector'
export {
  type DocumentScanner,
  type ScannerOptions,
  type ScannerState,
  useDocumentScanner,
} from './useDocumentScanner'
