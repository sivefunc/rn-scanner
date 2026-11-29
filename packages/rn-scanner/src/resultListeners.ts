// `DocumentDetector.setOnResult` keeps one function, so two hooks on the same detector would
// replace each other's. Hooks subscribe here instead, and one function fans the results out.

import type { DocumentDetector, FrameResult } from './specs/DocumentDetector.nitro'

type Listener = (result: FrameResult) => void

const listeners = new WeakMap<DocumentDetector, Set<Listener>>()

/**
 * Calls `listener` with every result of `detector`'s camera frames, on the JS thread. Returns the
 * function that stops it. Do not call `detector.setOnResult` yourself on a detector that hooks
 * use: it would replace this fan-out.
 */
export function subscribeToResults(detector: DocumentDetector, listener: Listener): () => void {
  let set = listeners.get(detector)
  if (set === undefined) {
    const all = new Set<Listener>()
    set = all
    listeners.set(detector, all)
    detector.setOnResult((result) => {
      for (const l of all) l(result)
    })
  }
  set.add(listener)
  return () => {
    set.delete(listener)
  }
}
