// One capture at a time for `DocumentScannerView`: the ref's `capture()` and auto-capture share
// it. Pure TypeScript, no React, so it is tested with Bun; scannerView.tsx wires it.

/** The view's captures; `P` is a page. */
export interface CaptureRunner<P> {
  /**
   * A page the app asked for: takes one now, or returns the capture in flight. `onTaken` runs when
   * the page is ready, unless the app re-armed meanwhile (`abandon`): it then waits for the next page.
   */
  capture(onTaken: () => void): Promise<P>
  /**
   * The scanner's `onCapture`: queues an automatic capture, which `flush` starts once the state
   * that fired it has rendered. Resolves when it produced a page; rejects when it failed or was
   * abandoned (see `flush` and `abandon`), so auto-capture is armed again instead of paused.
   */
  request(): Promise<void>
  /**
   * Starts the queued automatic capture, if any: its page goes to `onPage`, its error to
   * `onError`. If a capture is already in flight (a manual one, or an automatic one from before a
   * re-arm), the queued one is abandoned instead: it would only get that capture's page again.
   */
  flush(onPage: (page: P) => void, onError: (error: unknown) => void): void
  /** Abandons the queued automatic capture, if any (the app re-armed). A capture in flight goes on. */
  abandon(): void
}

/** A runner that takes pages with `take`. */
export function createCaptureRunner<P>(take: () => Promise<P>): CaptureRunner<P> {
  let running: Promise<P> | null = null
  let queued: { resolve: () => void; reject: (error: Error) => void } | null = null
  /** How many times the app re-armed. */
  let rearms = 0

  const start = (): Promise<P> => {
    if (running) return running
    const promise = take().finally(() => {
      if (running === promise) running = null
    })
    running = promise
    return promise
  }

  const abandon = () => {
    queued?.reject(new Error('react-native-scanner: automatic capture abandoned'))
    queued = null
  }

  return {
    async capture(onTaken) {
      const before = rearms
      const page = await start()
      if (rearms === before) onTaken()
      return page
    },
    abandon() {
      rearms++
      abandon()
    },
    request() {
      abandon()
      return new Promise<void>((resolve, reject) => {
        queued = { resolve, reject }
      })
    },
    flush(onPage, onError) {
      if (!queued) return
      if (running) {
        abandon()
        return
      }
      const { resolve, reject } = queued
      queued = null
      start().then(
        (page) => {
          resolve()
          onPage(page)
        },
        (e: unknown) => {
          reject(e instanceof Error ? e : new Error(String(e)))
          onError(e)
        },
      )
    },
  }
}
