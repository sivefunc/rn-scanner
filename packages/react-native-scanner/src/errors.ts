// The library's errors, each with a code an app can group its reports by. Pure TypeScript: the web worker uses it too.

/** What failed. The names stay: a new version may add codes, and does not reuse one for something else. */
export type ScannerErrorCode =
  /** The manifest of the model is not valid (`ManifestError` says which field). */
  | 'manifest-invalid'
  /** An option has a value it cannot have, or the web detector got no `web`. */
  | 'options-invalid'
  /** iOS, Android: there is no file at the model's path, or the app cannot read it. */
  | 'model-missing'
  /** ONNX Runtime cannot load the model: a damaged file, an operator it lacks, no memory. */
  | 'model-open'
  /** The model is not the one of its manifest: a tensor has another name or shape. */
  | 'model-unusable'
  /** Web: no answer to the request for a file (offline, a wrong address, blocked). */
  | 'download-failed'
  /** Web: the server refused a file; the message has the HTTP status. */
  | 'download-refused'
  /** Web: the server answered with a web page in place of a file. */
  | 'download-not-a-file'
  /** Web: the worker did not start or stopped by itself (a Content Security Policy, no memory). */
  | 'worker-failed'
  /** Web: ONNX Runtime's or the core's WebAssembly cannot be compiled or started. */
  | 'wasm-failed'
  /** The detector could not look at a frame or an image. */
  | 'detection-failed'
  /** There was no photo: the camera gave none, or it cannot be read. */
  | 'capture-photo'
  /** The page could not be searched on the photo. */
  | 'capture-search'
  /** The page could not be straightened. */
  | 'capture-warp'
  /** The photo or the page could not be saved as JPEG. */
  | 'capture-save'
  /** The user or the system does not let the app use the camera. */
  | 'camera-denied'
  /** The device has no such camera. */
  | 'camera-missing'
  /** Another app or page has the camera. */
  | 'camera-busy'
  /** Web: the page is not served over HTTPS, so the browser has no camera for it. */
  | 'camera-insecure'
  /** The camera stopped while it was in use. */
  | 'camera-stopped'
  /** Any other error of the camera. */
  | 'camera-failed'

/** The codes, to recognize one in a text. */
const CODES: ReadonlySet<string> = new Set<ScannerErrorCode>([
  'manifest-invalid',
  'options-invalid',
  'model-missing',
  'model-open',
  'model-unusable',
  'download-failed',
  'download-refused',
  'download-not-a-file',
  'worker-failed',
  'wasm-failed',
  'detection-failed',
  'capture-photo',
  'capture-search',
  'capture-warp',
  'capture-save',
  'camera-denied',
  'camera-missing',
  'camera-busy',
  'camera-insecure',
  'camera-stopped',
  'camera-failed',
])

/** An error of the library. Its `cause` is the error it comes from, when there is one. */
export class ScannerError extends Error {
  readonly code: ScannerErrorCode
  constructor(code: ScannerErrorCode, message: string, cause?: unknown) {
    super(message, cause === undefined ? undefined : { cause })
    this.name = 'ScannerError'
    this.code = code
  }
}

/** The text of anything thrown. */
export const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e))

/**
 * `e` as text with its code, `[code] message`, to cross what only carries text: a worker's messages. The native
 * detector writes its exceptions the same way (cpp/HybridDocumentDetector.cpp). `scannerError` reads it.
 */
export const withCode = (e: unknown, code: ScannerErrorCode): string => {
  const error = scannerError(e, code)
  return `[${error.code}] ${error.message}`
}

/** `e` as a `ScannerError`: itself, or with the code written in its text, or with `code`. */
export function scannerError(e: unknown, code: ScannerErrorCode): ScannerError {
  if (e instanceof ScannerError) return e
  const text = messageOf(e)
  // Nitro puts the name of the method before the exception's text.
  const written = /\[([a-z-]+)\] ([\s\S]*)/.exec(text)
  if (written?.[1] && CODES.has(written[1])) {
    return new ScannerError(written[1] as ScannerErrorCode, written[2] ?? '', e)
  }
  return new ScannerError(code, text, e)
}

/** Runs `f`; what it throws or rejects with becomes a `ScannerError` with `code`, unless it is one already. */
export async function coded<T>(code: ScannerErrorCode, f: () => T | Promise<T>): Promise<T> {
  try {
    return await f()
  } catch (e) {
    throw scannerError(e, code)
  }
}
