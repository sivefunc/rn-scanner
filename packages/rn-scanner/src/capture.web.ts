// Capture on the web: the camera frame on show is the photo; find the page again on it,
// straighten it, and encode both as JPEG object URLs.

import type { WebDocumentDetector, WebImage } from './detector.web'
import { DEFAULT_REDETECT_MARGIN, findPageQuad, frameQuadToPhoto, type Size } from './logic'
import {
  addTimings,
  type CaptureOptions,
  type CaptureSettings,
  NO_DETECTION,
  type Page,
  pageDetectorId,
} from './page'

export type { CaptureOptions, CaptureSettings, CaptureTimings, Page } from './page'

/**
 * The photo size `photoSize` stands for (see `CaptureSettings.photoSize`), as on iOS and Android.
 * The web takes the camera frame on show as the photo, so its scanner view does not use it.
 */
export function photoResolution(photoSize: CaptureSettings['photoSize'] = 'document'): Size {
  // VisionCamera's CommonResolutions.QHD_4_3 and HIGHEST_4_3.
  if (photoSize === 'document') return { width: 1944, height: 2592 }
  if (photoSize === 'max') return { width: 30000, height: 40000 }
  return photoSize
}

/** JPEG quality, 0..1, of both encoded images. */
const JPEG_QUALITY = 0.9

/** `source` encoded as JPEG. */
async function jpeg(source: WebImage | ImageData, width: number, height: number): Promise<Blob> {
  const canvas = new OffscreenCanvas(width, height)
  const context = canvas.getContext('2d')
  if (!context) throw new Error('rn-scanner: this browser gives no 2D canvas')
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
export async function pageFromImage(
  image: WebImage,
  detector: WebDocumentDetector,
  options: CaptureOptions,
): Promise<Page> {
  const started = performance.now()
  const size =
    image instanceof ImageBitmap
      ? { width: image.width, height: image.height }
      : { width: image.naturalWidth, height: image.naturalHeight }
  const live = options.live ? frameQuadToPhoto(options.live.quad, options.live.frame, size) : null
  // Whether the detection that gave the quad came from the fallback model.
  let byFallback = false
  let find = NO_DETECTION
  const { quad, source } = await findPageQuad(
    options.redetect ?? 'around-live',
    options.margin ?? DEFAULT_REDETECT_MARGIN,
    live,
    async (crop) => {
      const r = await detector.detectImage(image, crop)
      find = addTimings(find, r.timings)
      if (r.error) throw new Error(r.error)
      if (r.found) byFallback = r.fallback
      return r.found ? r.quad : null
    },
  )
  // Both encoded before any object URL exists: if one fails, there is no URL left to free.
  const saving = performance.now()
  const [original, cropped] = await Promise.all([
    jpeg(image, size.width, size.height).then((blob) => ({ blob, ms: performance.now() - saving })),
    detector.warpImage(image, quad, options.filter).then(async (warped) => {
      const { buffer, width, height, timings } = warped
      const start = performance.now()
      const page = new ImageData(new Uint8ClampedArray(buffer), width, height)
      const blob = await jpeg(page, width, height)
      return { blob, ms: performance.now() - start, warp: timings }
    }),
  ])
  return {
    originalUri: URL.createObjectURL(original.blob),
    croppedUri: URL.createObjectURL(cropped.blob),
    quad,
    filter: options.filter,
    detectorId: pageDetectorId(options, source, byFallback),
    quadSource: source,
    timings: {
      photoMs: 0,
      decodeMs: 0,
      find,
      warp: cropped.warp,
      saveOriginalMs: original.ms,
      savePageMs: cropped.ms,
      totalMs: performance.now() - started,
    },
  }
}

/**
 * Takes the frame `video` shows now as the photo and turns it into a page (see
 * `pageFromImage`).
 *
 * @throws (rejects) when the video has no frame yet, or the frame cannot be read or encoded.
 */
export async function capturePage(
  video: HTMLVideoElement,
  detector: WebDocumentDetector,
  options: CaptureOptions,
): Promise<Page> {
  if (video.videoWidth === 0) throw new Error('rn-scanner: the camera shows no frame yet')
  const started = performance.now()
  const photo = await createImageBitmap(video)
  const photoMs = performance.now() - started
  try {
    const page = await pageFromImage(photo, detector, options)
    const timings = { ...page.timings, photoMs, totalMs: performance.now() - started }
    return { ...page, timings }
  } finally {
    photo.close()
  }
}
