// What happens inside the library, as events an app can log or send to its own error tracking. The library itself
// sends nothing anywhere. No event has an image, a corner's position or what a page says: they are about the
// device and the software.

import type { ScannerErrorCode } from './errors'
import type { ScanSummary } from './logic/summary'
import type { CaptureTimings, Page } from './page'
import type { DetectionTimings, FrameInfo } from './types'

/** A file the web detector downloaded to load a model. */
export interface LoadedFile {
  readonly file: 'model' | 'fallback' | 'core' | 'onnxruntime' | 'worker'
  /** From asking for it until the last byte, milliseconds. */
  readonly ms: number
  /**
   * Bytes that came over the network: 0 when the browser had it, null when it does not tell (another origin without
   * `Timing-Allow-Origin`).
   */
  readonly networkBytes: number | null
}

/** What a model runs on. */
export type Backend = 'cpu' | 'coreml' | 'vision' | 'webgpu' | 'wasm'

/** Something that happened in the library; see `addDiagnosticsListener`. */
export type DiagnosticEvent =
  | {
      readonly type: 'load-started'
      /** `id@version` of the model's manifest, or `apple-vision`. */
      readonly detector: string
      readonly fallback?: string
    }
  | {
      readonly type: 'load-finished'
      readonly detector: string
      readonly ms: number
      readonly backend: Backend
      /** Version of the library (its C++ core); of iOS with Apple Vision. */
      readonly version: string
      /** Web: the build of ONNX Runtime the browser took. */
      readonly build?: 'jspi' | 'jsep' | 'cpu'
      /** Web: the GPU's maker and family as the browser gives them, such as `arm valhall`. */
      readonly gpu?: string
      /** Why the model does not run on the GPU (or CoreML) although it was tried: it then runs slower. */
      readonly slowerBecause?: string
      readonly files?: readonly LoadedFile[]
    }
  | {
      readonly type: 'load-failed'
      readonly detector: string
      readonly ms: number
      readonly code: ScannerErrorCode
      readonly message: string
    }
  | {
      /** The first camera frame a detector has looked at since something listens to its results. */
      readonly type: 'first-result'
      readonly ms: number
      readonly timings: DetectionTimings
      readonly frame: FrameInfo
    }
  | {
      /** A camera frame that could not be looked at. Once for each error in a row, not for each frame. */
      readonly type: 'detection-failed'
      readonly code: ScannerErrorCode
      readonly message: string
    }
  | {
      /** Frames can be looked at again. */
      readonly type: 'detection-recovered'
      /** How many could not. */
      readonly failures: number
      readonly ms: number
    }
  | ({
      /** A scanner was closed (`useDocumentScanner`, `DocumentScannerView`): how it went, also without a capture. */
      readonly type: 'scan-ended'
    } & ScanSummary)
  | {
      readonly type: 'capture-finished'
      readonly detector: string
      readonly quadSource: Page['quadSource']
      /** Size of the photo, pixels. */
      readonly width: number
      readonly height: number
      readonly timings: CaptureTimings
    }
  | {
      readonly type: 'capture-failed'
      readonly ms: number
      readonly code: ScannerErrorCode
      readonly message: string
    }
  | {
      /** Web: a capture kept the video frame although a photo was wanted. */
      readonly type: 'photo-skipped'
      readonly message: string
    }
  | {
      /** The camera was asked to focus on the page (`useRefocus`). */
      readonly type: 'refocus'
      /** Why not, when it did not take the request. */
      readonly message?: string
    }
  | {
      /** An error of the camera `DocumentScannerView` opens. */
      readonly type: 'camera-failed'
      readonly code: ScannerErrorCode
      readonly message: string
    }

type Listener = (event: DiagnosticEvent) => void
const listeners = new Set<Listener>()

/**
 * Calls `listener` with everything that happens in the library from now on, on the JS thread: what loads, how fast and
 * on what, what fails and why, and how each scan went. Add it once, when the app starts:
 *
 * ```ts
 * addDiagnosticsListener((event) => {
 *   if ('code' in event) reportError(event.code, event)
 * })
 * ```
 *
 * An error of the listener is not the library's: it goes to the console and the library goes on. Returns the function
 * that removes the listener.
 */
export function addDiagnosticsListener(listener: (event: DiagnosticEvent) => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Hands `event` to the app's listeners. */
export function report(event: DiagnosticEvent): void {
  for (const listener of listeners) {
    try {
      listener(event)
    } catch (e) {
      console.error('react-native-scanner: a diagnostics listener failed', e)
    }
  }
}
