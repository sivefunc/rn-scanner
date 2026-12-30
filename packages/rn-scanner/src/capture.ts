// Capture: take the photo, find the page again on it, straighten it, and save both as files.

import { Platform } from 'react-native'
import { type Image, Images } from 'react-native-nitro-image'
import { type CameraPhotoOutput, CommonResolutions, type Photo } from 'react-native-vision-camera'
import { DEFAULT_REDETECT_MARGIN, findPageQuad, frameQuadToPhoto, type Size } from './logic'
import {
  addTimings,
  type CaptureOptions,
  type CaptureSettings,
  NO_DETECTION,
  type Page,
  pageDetectorId,
} from './page'
import type { DocumentDetector } from './specs/DocumentDetector.nitro'

/** What capture needs of a detector: still images and the warp (`DocumentDetector`, `AppleVisionDetector`). */
export type StillDetector = Pick<DocumentDetector, 'detectImage' | 'warpImage'>

export type { CaptureOptions, CaptureSettings, CaptureTimings, Page } from './page'

/**
 * The `targetResolution` of VisionCamera's photo output for `photoSize` (see
 * `CaptureSettings.photoSize`).
 */
export function photoResolution(photoSize: CaptureSettings['photoSize'] = 'document'): Size {
  if (photoSize === 'document') return CommonResolutions.QHD_4_3
  if (photoSize === 'max') return CommonResolutions.HIGHEST_4_3
  return photoSize
}

/** JPEG quality, 0..100, of both saved files. */
const JPEG_QUALITY = 90

/**
 * The photo as an image whose pixels are upright, which `detectImage` and `warpImage` expect.
 * Android's `toImage` already turns (and mirrors) the bitmap by the photo's orientation
 * (VisionCamera `HybridPhoto.kt`). iOS only sets the `UIImage` orientation flag, which
 * `toRawPixelData` ignores (it reads the `CGImage`, nitro-image `UIImage+toRawPixelData.swift`);
 * `rotate(0)` without the fast flag path redraws the image with `UIGraphicsImageRenderer`, which
 * applies the flag (nitro-image `NativeImage.swift`).
 */
async function uprightImage(photo: Photo): Promise<Image> {
  const image = await photo.toImageAsync()
  if (Platform.OS === 'ios' && (photo.orientation !== 'up' || photo.isMirrored)) {
    try {
      return await image.rotateAsync(0, false)
    } finally {
      image.dispose()
    }
  }
  return image
}

/**
 * Finds the page on `image` with `detector` (by `options.redetect`, falling back to
 * `options.live`, then to the whole image), straightens it, applies the filter, and saves the upright image and the page as
 * temporary JPEG files. Detection, warping and encoding run off the JS thread. Does not dispose
 * `image`. This is `capturePage` for an image that did not come from the camera, such as a
 * replay source's.
 *
 * @param image An upright image (RGBA or BGRA pixels).
 * @throws (rejects) when the image cannot be read or saved, or when the detector fails on it and
 *   there is no live quad.
 */
export async function pageFromImage(
  image: Image,
  detector: StillDetector,
  options: CaptureOptions,
): Promise<Page> {
  const started = performance.now()
  const size = { width: image.width, height: image.height }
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
  // Both awaited even when one fails: the caller may dispose `image` once this settles, and the
  // other still reads its pixels.
  const saving = performance.now()
  const [original, cropped] = await Promise.allSettled([
    image
      .saveToTemporaryFileAsync('jpg', JPEG_QUALITY)
      .then((path) => ({ path, ms: performance.now() - saving })),
    detector.warpImage(image, quad, options.filter).then(async (warped) => {
      const { buffer, width, height, timings } = warped
      const start = performance.now()
      const page = await Images.loadFromRawPixelDataAsync({
        buffer,
        width,
        height,
        pixelFormat: 'RGBA',
      })
      try {
        const path = await page.saveToTemporaryFileAsync('jpg', JPEG_QUALITY)
        return { path, ms: performance.now() - start, warp: timings }
      } finally {
        page.dispose()
      }
    }),
  ])
  if (original.status === 'rejected') throw original.reason
  if (cropped.status === 'rejected') throw cropped.reason
  return {
    originalUri: `file://${original.value.path}`,
    croppedUri: `file://${cropped.value.path}`,
    quad,
    filter: options.filter,
    detectorId: pageDetectorId(options, source, byFallback),
    quadSource: source,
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
}

/**
 * Takes a photo with `photoOutput` and turns it into a page (see `pageFromImage`). The photo and
 * the bitmaps made from it are disposed before returning, so their memory does not wait for the JS
 * garbage collector.
 *
 * @throws (rejects) when the photo cannot be taken, read or saved, or when `pageFromImage` does.
 */
export async function capturePage(
  photoOutput: CameraPhotoOutput,
  detector: StillDetector,
  options: CaptureOptions,
): Promise<Page> {
  const started = performance.now()
  const photo = await photoOutput.capturePhoto({}, {})
  const taken = performance.now()
  try {
    const image = await uprightImage(photo)
    const decoded = performance.now()
    try {
      const page = await pageFromImage(image, detector, options)
      const timings = {
        ...page.timings,
        photoMs: taken - started,
        decodeMs: decoded - taken,
        totalMs: performance.now() - started,
      }
      return { ...page, timings }
    } finally {
      image.dispose()
    }
  } finally {
    photo.dispose()
  }
}
