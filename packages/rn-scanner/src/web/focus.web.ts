// Asking the browser's camera to focus again.

/** How long the lens is held before it is let go, milliseconds: enough for the camera to take the change. */
const HOLD_MS = 100

/**
 * Makes the camera of `track` focus again: holds the lens for a moment and gives it back to the camera's
 * continuous autofocus, which then searches from the start. The picture is blurred meanwhile, sharp again
 * within about a second. The torch and the size of the video stay as they are.
 *
 * Not `focusMode: 'single-shot'`: Chrome on Android accepts it and starts no search
 * (`VideoCaptureCamera2.java` sets no AF trigger), so the lens stays where it is.
 *
 * @throws (rejects) when the browser or the camera refuses the focus modes (Firefox; Safari ignores them):
 *         nothing has changed then.
 */
export async function focusAgain(track: MediaStreamTrack, holdMs = HOLD_MS): Promise<void> {
  const ask = (focusMode: string) =>
    track.applyConstraints({ advanced: [{ focusMode } as MediaTrackConstraintSet] })
  try {
    await ask('manual')
    await new Promise((resolve) => setTimeout(resolve, holdMs))
  } finally {
    // Whatever happened, the lens must not stay held.
    await ask('continuous')
  }
}
