// The scheduling of the replay source, apart from React and from the native module: which image
// is next, and when a tick is skipped.

/** What `createReplayLoop` needs. `I` is the image type, `R` the detection result. */
export interface ReplayLoopOptions<I, R> {
  /** The images, in the order they are replayed. Must not be empty to do anything. */
  readonly images: readonly I[]
  /** Start again after the last image. When false, the loop stops after it. */
  readonly loop: boolean
  /** Detects one image. */
  detect(image: I): Promise<R>
  /** Receives a result, in the order of the images, never while another detection is running. */
  deliver(result: R, image: I): void
  /** Receives a failed detection. The loop goes on with the next image. */
  fail?(error: unknown): void
}

/** Drives a replay: call `tick` at a fixed rate. */
export interface ReplayLoop {
  /**
   * Starts the detection of the next image, unless one is still running (the tick is skipped, so
   * a slow detector lowers the rate instead of building a queue) or the replay ended.
   */
  tick(): void
  /** Drops the result of a detection in flight and ignores later ticks. */
  stop(): void
}

/** Replays `options.images` one detection at a time. */
export function createReplayLoop<I, R>(options: ReplayLoopOptions<I, R>): ReplayLoop {
  const { images, loop, detect, deliver, fail } = options
  let next = 0
  let busy = false
  let stopped = false
  return {
    tick() {
      const image = images[next]
      if (stopped || busy || image === undefined) return
      next = next + 1 < images.length ? next + 1 : loop ? 0 : images.length
      busy = true
      detect(image).then(
        (result) => {
          busy = false
          if (!stopped) deliver(result, image)
        },
        (error: unknown) => {
          busy = false
          if (!stopped) fail?.(error)
        },
      )
    },
    stop() {
      stopped = true
    },
  }
}
