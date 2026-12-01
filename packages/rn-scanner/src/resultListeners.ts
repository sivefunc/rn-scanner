// `DocumentDetector.setOnResult` keeps one function, so two hooks on the same detector would
// replace each other's. Hooks subscribe here instead, and one function fans the results out.

/** The part of a `DocumentDetector` this needs. */
interface ResultSource<R> {
  setOnResult(onResult: (result: R) => void): void
}

const listeners = new WeakMap<object, Set<(result: never) => void>>()

/**
 * Calls `listener` with every result of `detector`'s camera frames, on the JS thread. Returns the
 * function that stops it. Do not call `detector.setOnResult` yourself on a detector that hooks
 * use: it would replace this fan-out.
 */
export function subscribeToResults<R>(
  detector: ResultSource<R>,
  listener: (result: R) => void,
): () => void {
  let set = listeners.get(detector) as Set<(result: R) => void> | undefined
  if (set === undefined) {
    const all = new Set<(result: R) => void>()
    set = all
    listeners.set(detector, all as Set<(result: never) => void>)
    detector.setOnResult((result) => {
      for (const l of all) l(result)
    })
  }
  set.add(listener)
  return () => {
    set.delete(listener)
  }
}

/**
 * Hands `result` to the listeners of `detector`, as if its camera had produced it. This is how a
 * replay source feeds the hooks (`useReplaySource`). Does nothing when nobody subscribed.
 */
export function publishResult<R>(detector: object, result: R): void {
  const set = listeners.get(detector) as Set<(result: R) => void> | undefined
  if (set) for (const l of set) l(result)
}
