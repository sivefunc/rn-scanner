// The browser's camera errors, with the library's codes.

import { messageOf, ScannerError, type ScannerErrorCode } from '../errors'

/** By the name of the exception `getUserMedia` rejects with (https://www.w3.org/TR/mediacapture-streams/). */
const CODES: Record<string, ScannerErrorCode> = {
  NotAllowedError: 'camera-denied',
  SecurityError: 'camera-denied',
  NotFoundError: 'camera-missing',
  OverconstrainedError: 'camera-missing',
  NotReadableError: 'camera-busy',
  AbortError: 'camera-busy',
}

/** `e`, from `getUserMedia` or the camera's track, as a `ScannerError`. */
export function cameraError(e: unknown): ScannerError {
  if (e instanceof ScannerError) return e
  const name = e instanceof Error ? e.name : ''
  // Some of these exceptions have no text at all.
  return new ScannerError(CODES[name] ?? 'camera-failed', messageOf(e) || name || 'no reason', e)
}
