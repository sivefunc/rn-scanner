// Loading a model into a detector, as diagnostics: the part every platform shares.

import type { FallbackModel } from './detectorModel'
import { type Backend, type LoadedFile, report } from './diagnostics'
import { type ScannerError, scannerError } from './errors'
import { ManifestError, type ModelManifest } from './manifest'

/** What a detector tells once its model is loaded. */
export interface LoadDetails {
  readonly backend: Backend
  readonly version: string
  readonly build?: 'jspi' | 'jsep' | 'cpu'
  readonly gpu?: string
  readonly slowerBecause?: string
  readonly files?: readonly LoadedFile[]
}

/** The texts of a load that did not fail: the app asked for another model, or closed the detector. */
const CANCELLED = /superseded by a later configure|the detector was released/

const nameOf = ({ id, version }: ModelManifest) => `${id}@${version}`

/** The names of a load's models in its events. */
export const loadNames = (manifest: ModelManifest, fallback: FallbackModel | undefined) => ({
  detector: nameOf(manifest),
  ...(fallback ? { fallback: nameOf(fallback.manifest) } : {}),
})

/**
 * Runs `load` and reports when it starts and how it ends. One that is cancelled ends without an event.
 *
 * @throws (rejects) ScannerError when it fails; a ManifestError stays one.
 */
export async function observeLoad(
  names: { readonly detector: string; readonly fallback?: string },
  load: () => Promise<LoadDetails>,
): Promise<void> {
  const start = performance.now()
  const ms = () => Math.round(performance.now() - start)
  report({ type: 'load-started', ...names })
  let details: LoadDetails
  try {
    details = await load()
  } catch (e) {
    const error = loadError(e)
    if (!CANCELLED.test(error.message)) {
      const { code, message } = error
      report({ type: 'load-failed', detector: names.detector, ms: ms(), code, message })
    }
    throw e instanceof ManifestError ? e : error
  }
  report({ type: 'load-finished', detector: names.detector, ms: ms(), ...details })
}

/** Why a load failed, with its code. */
export function loadError(e: unknown): ScannerError {
  if (e instanceof ManifestError) return scannerError(e, 'manifest-invalid')
  return scannerError(e, e instanceof RangeError ? 'options-invalid' : 'model-open')
}
