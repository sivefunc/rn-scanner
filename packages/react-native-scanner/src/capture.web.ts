// Capture on the web: take a photo, find the page again on it, straighten it, and encode both as
// JPEG object URLs. Without a photo of its own the browser's camera frame on show is the photo.

import type { WebDocumentDetector, WebImage } from './detector.web'
import { coded, ScannerError } from './errors'
import type { Size } from './logic'
import {
  type CaptureOptions,
  type CaptureSettings,
  findPage,
  observeCapture,
  type Page,
} from './page'
import { keepsFrame, photoBeyond } from './web/photo.web'

export type { CaptureOptions, CaptureSettings, CaptureTimings, Page } from './page'

/** The photo size `photoSize` stands for (see `CaptureSettings.photoSize`), as on iOS and Android. */
export function photoResolution(photoSize: CaptureSettings['photoSize'] = 'document'): Size {
  // VisionCamera's CommonResolutions.QHD_4_3 and HIGHEST_4_3.
  if (photoSize === 'document') return { width: 1944, height: 2592 }
  if (photoSize === 'max') return { width: 30000, height: 40000 }
  return photoSize
}

/** Size in pixels of a loaded image; an `<img>` has another one on the page. */
export const sizeOf = (image: WebImage): Size =>
  image instanceof ImageBitmap
    ? { width: image.width, height: image.height }
    : { width: image.naturalWidth, height: image.naturalHeight }

/** JPEG quality, 0..1, of both encoded images. */
const JPEG_QUALITY = 0.9

/** `source` encoded as JPEG. */
async function jpeg(source: WebImage | ImageData, width: number, height: number): Promise<Blob> {
  const canvas = new OffscreenCanvas(width, height)
  const context = canvas.getContext('2d')
  if (!context) throw new Error('react-native-scanner: this browser gives no 2D canvas')
  if (source instanceof ImageData) context.putImageData(source, 0, 0)
  else context.drawImage(source, 0, 0)
  return canvas.convertToBlob({ type: 'image/jpeg', quality: JPEG_QUALITY })
}

/**
 * Finds the page on `image` with `detector` (by `options.redetect`, falling back to
 * `options.live`, then to the whole image), straightens it, applies the filter, and encodes the
 * image and the page as JPEG object URLs (`blob:`; free them with `URL.revokeObjectURL`).
 * Detection and warping run in the detector's worker.
 *
 * @param image A decoded, upright image.
 * @throws (rejects) when the image cannot be read or encoded, or when the detector fails on it and
 *   there is no live quad.
 */
export function pageFromImage(
  image: WebImage,
  detector: WebDocumentDetector,
  options: CaptureOptions,
): Promise<Page> {
  return observeCapture(() => makePage(image, detector, options))
}

/** `pageFromImage` without its report: `capturePage` has its own. */
async function makePage(
  image: WebImage,
  detector: WebDocumentDetector,
  options: CaptureOptions,
): Promise<Page> {
  const started = performance.now()
  const size = sizeOf(image)
  // The search and the straightening look at the same pixels.
  const held = detector.hold(image)
  try {
    const { find, ...found } = await findPage(size, options, (crop) =>
      detector.detectImage(held, crop),
    )
    // Both encoded before any object URL exists: if one fails, there is no URL left to free. Both waited
    // for, also when one fails: `drop` below comes after the last request that sends the image.
    const saving = performance.now()
    const [original, cropped] = await Promise.allSettled([
      coded('capture-save', () => jpeg(image, size.width, size.height)).then((blob) => ({
        blob,
        ms: performance.now() - saving,
      })),
      coded('capture-warp', () => detector.warpImage(held, found.quad, options.filter)).then(
        async (warped) => {
          const { buffer, width, height, timings } = warped
          const start = performance.now()
          const page = new ImageData(new Uint8ClampedArray(buffer), width, height)
          const blob = await coded('capture-save', () => jpeg(page, width, height))
          return { blob, ms: performance.now() - start, warp: timings }
        },
      ),
    ])
    if (original.status === 'rejected') throw original.reason
    if (cropped.status === 'rejected') throw cropped.reason
    return {
      originalUri: URL.createObjectURL(original.value.blob),
      croppedUri: URL.createObjectURL(cropped.value.blob),
      originalSize: size,
      ...found,
      filter: options.filter,
      timings: {
        photoMs: 0,
        decodeMs: 0,
        find,
        warp: cropped.value.warp,
        saveOriginalMs: original.value.ms,
        savePageMs: cropped.value.ms,
        totalMs: performance.now() - started,
      },
    }
  } finally {
    detector.drop(held)
  }
}

/**
 * Takes a photo of about `options.photoSize` with the camera `video` plays (`srcObject`) and turns it
 * into a page (see `pageFromImage`). When the browser or the camera gives no photo, or one no larger
 * than the video, the frame `video` showed at the call is the photo.
 *
 * @throws (rejects) when the video has no frame yet, or the photo cannot be read or encoded.
 */
export function capturePage(
  video: HTMLVideoElement,
  detector: WebDocumentDetector,
  options: CaptureOptions,
): Promise<Page> {
  return observeCapture(() => takePage(video, detector, options))
}

async function takePage(
  video: HTMLVideoElement,
  detector: WebDocumentDetector,
  options: CaptureOptions,
): Promise<Page> {
  if (video.videoWidth === 0) {
    throw new ScannerError('capture-photo', 'react-native-scanner: the camera shows no frame yet')
  }
  const started = performance.now()
  // Before the photo: the video stops while some browsers take it.
  const frame = await coded('capture-photo', () => createImageBitmap(video))
  let image = frame
  try {
    const stream = video.srcObject
    const track = stream instanceof MediaStream ? stream.getVideoTracks()[0] : undefined
    const size = photoResolution(options.photoSize)
    const photo =
      track && !keepsFrame(frame, size, options) ? await photoBeyond(frame, track, size) : null
    // Without one, whatever it took to find out counts as the photo's time.
    const { photoMs, decodeMs } = photo ?? { photoMs: performance.now() - started, decodeMs: 0 }
    if (photo) image = photo.image
    const page = await makePage(image, detector, options)
    const totalMs = performance.now() - started
    return { ...page, timings: { ...page.timings, photoMs, decodeMs, totalMs } }
  } finally {
    frame.close()
    image.close()
  }
}
