// The still photo of a camera stream on the web, as `usePhotoOutput` gives it on iOS and Android.

import type { Size } from '../logic'

/** Longest wait for a photo, milliseconds; the frame on show is used after it. */
const PHOTO_TIMEOUT_MS = 10_000

/** Whether the browser takes photos of its own: Chrome, and Safari since 18.4; not Firefox. */
export const takesPhotos = () =>
  typeof ImageCapture !== 'undefined' && typeof ImageCapture.prototype.takePhoto === 'function'

/**
 * What to ask the camera for a photo of about `size` (pixels, upright). Always asked: without a size
 * browsers gave photos of another shape than the frames, or smaller. The numbers are the sensor's, which
 * lies on its side in a phone, so the long side is the width; Chrome refuses one outside its range.
 */
export function photoSettings(
  size: Size,
  { imageWidth, imageHeight }: PhotoCapabilities,
): PhotoSettings {
  const within = (value: number, range: MediaSettingsRange | undefined) =>
    range?.max ? Math.min(Math.max(value, range.min ?? 0), range.max) : value
  return {
    imageWidth: within(Math.max(size.width, size.height), imageWidth),
    imageHeight: within(Math.min(size.width, size.height), imageHeight),
  }
}

/**
 * Takes a photo with the camera of `track`, as an encoded file. Chrome on Android stops the video
 * meanwhile: it opens a capture session for the photo and then starts the preview again
 * (`VideoCaptureCamera2.java`).
 *
 * @param size About how large, upright (`photoResolution`); the camera picks the nearest it has.
 * @throws (rejects) when the camera takes none, or not within `timeoutMs`.
 */
export async function takePhoto(
  track: MediaStreamTrack,
  size: Size,
  timeoutMs = PHOTO_TIMEOUT_MS,
): Promise<Blob> {
  const camera = new ImageCapture(track)
  let timer: ReturnType<typeof setTimeout> | undefined
  let expired = false
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      expired = true
      reject(new Error(`no photo in ${timeoutMs} ms`))
    }, timeoutMs)
  })
  const photo = camera
    .getPhotoCapabilities()
    // They only keep the size within range: a camera that does not tell them may still take a photo.
    .catch((): PhotoCapabilities => ({}))
    .then((capabilities) => {
      // Nobody waits for it any more, and taking it would stop the video.
      if (expired) throw new Error('too late for a photo')
      return camera.takePhoto(photoSettings(size, capabilities))
    })
  try {
    return await Promise.race([photo, late])
  } finally {
    clearTimeout(timer)
  }
}

/**
 * A photo of about `size` with the camera of `track`, upright, and how long taking and decoding it took;
 * null when there is none better than `frame`: the browser takes none, `size` is no larger than the
 * frame, the camera failed (the console says why), or its photo is no larger. The caller closes `image`.
 */
export async function photoBeyond(
  frame: Size,
  track: MediaStreamTrack,
  size: Size,
): Promise<{ image: ImageBitmap; photoMs: number; decodeMs: number } | null> {
  if (!takesPhotos()) return null
  // The frame is already as large as what was asked: a photo would only stop the video.
  if (size.width * size.height <= frame.width * frame.height) return null
  try {
    const started = performance.now()
    const file = await takePhoto(track, size)
    const taken = performance.now()
    // Upright: `createImageBitmap` follows the file's EXIF orientation, in Chrome 92 too.
    const image = await createImageBitmap(file)
    if (image.width * image.height > frame.width * frame.height) {
      return { image, photoMs: taken - started, decodeMs: performance.now() - taken }
    }
    image.close()
    console.warn('rn-scanner: the photo is no larger than the video frame, which is used instead')
  } catch (e) {
    console.warn('rn-scanner: no photo, the video frame is used instead:', e)
  }
  return null
}
