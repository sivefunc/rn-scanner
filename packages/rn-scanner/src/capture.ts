// Capture: take the photo, find the page again on it, straighten it, and save both as files.

import { Platform } from 'react-native'
import { type Image, Images } from 'react-native-nitro-image'
import { type CameraPhotoOutput, CommonResolutions, type Photo } from 'react-native-vision-camera'
import {
  DEFAULT_REDETECT_MARGIN,
  findPageQuad,
  frameQuadToPhoto,
  type QuadSource,
  type RedetectMode,
  type Size,
} from './logic'
import type { DocumentDetector, PageFilter } from './specs/DocumentDetector.nitro'
import type { Quad } from './types'

/** A captured page. */
export interface Page {
  /** `file://` URI of the whole photo, upright, as JPEG. */
  readonly originalUri: string
  /** `file://` URI of the straightened page with `filter` applied, as JPEG. */
  readonly croppedUri: string
  /** Corners TL, TR, BR, BL of the page in the photo, normalized 0..1 in the upright photo. */
  readonly quad: Quad
  /** The look applied to `croppedUri`. */
  readonly filter: PageFilter
  /** The model that found the page: the manifest's `id@version`. */
  readonly detectorId: string
  /**
   * What produced `quad`: found around the live quad, found on the whole photo, the live quad
   * mapped to the photo, or `none` (the whole photo: nothing found and nothing seen live).
   */
  readonly quadSource: QuadSource
}

/**
 * How a capture finds the page on the photo and how large the photo is. Every field is optional.
 */
export interface CaptureSettings {
  /**
   * Where to look for the page on the photo; see `RedetectMode`. Default `'around-live'`: on a
   * large photo the page is often too small for the model when the whole photo is shrunk to its
   * input, and the live quad says where to look.
   */
  readonly redetect?: RedetectMode
  /**
   * For `'around-live'`: the margin added to the live quad's bounding box on each side, as a
   * fraction of the box's width (left, right) and height (top, bottom). Default 0.15.
   */
  readonly margin?: number
  /**
   * Photo resolution (used by `DocumentScannerView`; with your own photo output, pass
   * `photoResolution(photoSize)` to VisionCamera's `usePhotoOutput`). `'document'` (default):
   * about 5 MP, plenty for a page and quicker to process; `'max'`: the largest 4:3 the camera
   * offers; or a size in pixels (portrait). The camera picks the nearest it supports.
   */
  readonly photoSize?: 'document' | 'max' | Size
}

/**
 * The `targetResolution` of VisionCamera's photo output for `photoSize` (see
 * `CaptureSettings.photoSize`).
 */
export function photoResolution(photoSize: CaptureSettings['photoSize'] = 'document'): Size {
  if (photoSize === 'document') return CommonResolutions.QHD_4_3
  if (photoSize === 'max') return CommonResolutions.HIGHEST_4_3
  return photoSize
}

/** What `capturePage` needs besides the camera output and the detector. */
export interface CaptureOptions extends CaptureSettings {
  /** The look of the straightened page. */
  readonly filter: PageFilter
  /** Goes to `Page.detectorId`. */
  readonly detectorId: string
  /**
   * The last quad found in the camera frames and the upright size of the frame it was found in,
   * used when the photo yields none; null if there is none.
   */
  readonly live: { readonly quad: Quad; readonly frame: Size } | null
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
    return image.rotateAsync(0, false)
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
 * @throws (rejects) when the image cannot be read or saved.
 */
export async function pageFromImage(
  image: Image,
  detector: DocumentDetector,
  options: CaptureOptions,
): Promise<Page> {
  const size = { width: image.width, height: image.height }
  const live = options.live ? frameQuadToPhoto(options.live.quad, options.live.frame, size) : null
  const { quad, source } = await findPageQuad(
    options.redetect ?? 'around-live',
    options.margin ?? DEFAULT_REDETECT_MARGIN,
    live,
    async (crop) => {
      const r = await detector.detectImage(image, crop)
      return r.found ? r.quad : null
    },
  )
  const [originalPath, croppedPath] = await Promise.all([
    image.saveToTemporaryFileAsync('jpg', JPEG_QUALITY),
    detector.warpImage(image, quad, options.filter).then(async ({ buffer, width, height }) => {
      const page = await Images.loadFromRawPixelDataAsync({
        buffer,
        width,
        height,
        pixelFormat: 'RGBA',
      })
      return page.saveToTemporaryFileAsync('jpg', JPEG_QUALITY)
    }),
  ])
  return {
    originalUri: `file://${originalPath}`,
    croppedUri: `file://${croppedPath}`,
    quad,
    filter: options.filter,
    detectorId: options.detectorId,
    quadSource: source,
  }
}

/**
 * Takes a photo with `photoOutput` and turns it into a page (see `pageFromImage`). The photo is
 * disposed before returning.
 *
 * @throws (rejects) when the photo cannot be taken, read or saved.
 */
export async function capturePage(
  photoOutput: CameraPhotoOutput,
  detector: DocumentDetector,
  options: CaptureOptions,
): Promise<Page> {
  const photo = await photoOutput.capturePhoto({}, {})
  try {
    return await pageFromImage(await uprightImage(photo), detector, options)
  } finally {
    photo.dispose()
  }
}
