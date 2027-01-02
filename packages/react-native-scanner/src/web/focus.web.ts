// Asking the browser's camera to focus again.

/** How long the lens is held before it is let go, milliseconds: enough for the camera to take the change. */
const HOLD_MS = 100

/**
 * Makes the camera of `track` focus again: holds the lens for a moment and gives it back to the camera's
 * continuous autofocus, which then searches from the start. The picture is blurred meanwhile, sharp again
 * within about a second. The torch and the size of the video stay as they are. Does nothing where the camera
 * cannot do both: Safari and Firefox tell no focus modes, and a lens that is held must be let go.
 *
 * Not `focusMode: 'single-shot'`: Chrome on Android accepts it and starts no search
 * (`VideoCaptureCamera2.java` sets no AF trigger), so the lens stays where it is.
 *
 * @returns Whether the camera was asked.
 * @throws (rejects) when the camera refuses one of the two, or the track has ended.
 */
export async function focusAgain(track: MediaStreamTrack, holdMs = HOLD_MS): Promise<boolean> {
  const { focusMode = [] } = (track.getCapabilities?.() ?? {}) as { focusMode?: readonly string[] }
  if (!focusMode.includes('manual') || !focusMode.includes('continuous')) return false
  const ask = (mode: string) =>
    track.applyConstraints({ advanced: [{ focusMode: mode } as MediaTrackConstraintSet] })
  try {
    await ask('manual')
    await new Promise((resolve) => setTimeout(resolve, holdMs))
  } finally {
    // Whatever happened, the lens must not stay held.
    await ask('continuous')
  }
  return true
}
