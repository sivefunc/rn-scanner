// Capture: take the photo, find the page again on it, straighten it, and save both as files.

import { Platform } from 'react-native'
import { type Image, Images } from 'react-native-nitro-image'
import { type CameraPhotoOutput, CommonResolutions, type Photo } from 'react-native-vision-camera'
import { coded } from './errors'
import type { Size } from './logic'
import {
  type CaptureOptions,
  type CaptureSettings,
  findPage,
  observeCapture,
  type Page,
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
export function pageFromImage(
  image: Image,
  detector: StillDetector,
  options: CaptureOptions,
): Promise<Page> {
  return observeCapture(() => makePage(image, detector, options))
}

/** `pageFromImage` without its report: `capturePage` has its own. */
async function makePage(
  image: Image,
  detector: StillDetector,
  options: CaptureOptions,
): Promise<Page> {
  const started = performance.now()
  const size = { width: image.width, height: image.height }
  const { find, ...found } = await findPage(size, options, (crop) =>
    detector.detectImage(image, crop),
  )
  // Both awaited even when one fails: the caller may dispose `image` once this settles, and the
  // other still reads its pixels.
  const saving = performance.now()
  const [original, cropped] = await Promise.allSettled([
    coded('capture-save', () => image.saveToTemporaryFileAsync('jpg', JPEG_QUALITY)).then(
      (path) => ({ path, ms: performance.now() - saving }),
    ),
    coded('capture-warp', () => detector.warpImage(image, found.quad, options.filter)).then(
      async (warped) => {
        const { buffer, width, height, timings } = warped
        const start = performance.now()
        const page = await coded('capture-save', () =>
          Images.loadFromRawPixelDataAsync({ buffer, width, height, pixelFormat: 'RGBA' }),
        )
        try {
          const path = await coded('capture-save', () =>
            page.saveToTemporaryFileAsync('jpg', JPEG_QUALITY),
          )
          return { path, ms: performance.now() - start, warp: timings }
        } finally {
          page.dispose()
        }
      },
    ),
  ])
  if (original.status === 'rejected') throw original.reason
  if (cropped.status === 'rejected') throw cropped.reason
  return {
    originalUri: `file://${original.value.path}`,
    croppedUri: `file://${cropped.value.path}`,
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
}

/**
 * Takes a photo with `photoOutput` and turns it into a page (see `pageFromImage`). The photo and
 * the bitmaps made from it are disposed before returning, so their memory does not wait for the JS
 * garbage collector.
 *
 * @throws (rejects) ScannerError when the photo cannot be taken, read or saved, or when `pageFromImage` does.
 */
export function capturePage(
  photoOutput: CameraPhotoOutput,
  detector: StillDetector,
  options: CaptureOptions,
): Promise<Page> {
  return observeCapture(() => takePage(photoOutput, detector, options))
}

async function takePage(
  photoOutput: CameraPhotoOutput,
  detector: StillDetector,
  options: CaptureOptions,
): Promise<Page> {
  const started = performance.now()
  const photo = await coded('capture-photo', () => photoOutput.capturePhoto({}, {}))
  const taken = performance.now()
  try {
    const image = await coded('capture-photo', () => uprightImage(photo))
    const decoded = performance.now()
    try {
      const page = await makePage(image, detector, options)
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
